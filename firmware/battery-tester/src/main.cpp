// MINI4WD dry-cell ceiling-lock battery analyzer firmware (ESP32-S3 SuperMini).
// Hardware glue:
//   - ADS1220 (24-bit SPI Mode 1, internal 2.048V 5ppm/C ref, Gain=1 PGA_BYPASS=1) -> Kelvin cell voltage + ambient C
//   - INA226 (I2C 400kHz, R020 = 0.020 ohm, Shunt-Only Continuous 1.1ms)           -> real-time pulse discharge current
//   - HW-517 #1 (GPIO 5, 2.2 ohm) + HW-517 #2 (GPIO 6, 0.5 ohm)                    -> make-without-break dual-stage load
//   - SH1106 1.3" 128x64 I2C OLED (0x3C, col offset +2, paused during 1.2s pulse)  -> live readout & Top 1/2 pair ranking
//   - Active high-level buzzer (GPIO 7) + onboard BOOT button (GPIO 0) + WS2812 RGB (GPIO 48) + NimBLE v1 telemetry

#include <Arduino.h>
#include <NimBLEDevice.h>
#include <Preferences.h>
#include <SPI.h>
#include <Wire.h>
#include <driver/gpio.h>
#include <esp_timer.h>

#include <cmath>
#include <cstdio>
#include <cstring>

#include "batt_core.h"

namespace {

// --- Pinout (ESP32-S3 SuperMini: right side = buses, left side = control/IRQ, skipping Strapping GPIO 3) ---
constexpr int kButtonPin = 0;     // Onboard BOOT button (single=view toggle, double=undo, long=new box)
constexpr int kAdsDrdyPin = 4;    // ADS1220 DRDY (active-low falling edge)
constexpr int kMos1Pin = 5;       // HW-517 #1: 2.2 ohm preload (~0.68 A)
constexpr int kMos2Pin = 6;       // HW-517 #2: 0.5 ohm heavy load (parallel w/ #1 -> ~2.65 A)
constexpr int kBuzzerPin = 7;     // High-level active buzzer module
constexpr int kI2cSdaPin = 8;     // INA226 (0x40) + SH1106 1.3" OLED (0x3C)
constexpr int kI2cSclPin = 9;
constexpr int kAdsCsPin = 10;     // FSPI CS
constexpr int kAdsMosiPin = 11;   // FSPI MOSI
constexpr int kAdsSclkPin = 12;   // FSPI SCLK
constexpr int kAdsMisoPin = 13;   // FSPI MISO
constexpr int kRgbLedPin = 48;    // Onboard WS2812 status LED

constexpr uint8_t kIna226Addr = 0x40;
constexpr uint8_t kOledAddr = 0x3C;

constexpr const char* kServiceUuid = "8d53dc3d-1db7-4cd3-868b-8a527460aa84";
constexpr const char* kTxUuid = "8d53dc3e-1db7-4cd3-868b-8a527460aa84";
constexpr const char* kRxUuid = "8d53dc3f-1db7-4cd3-868b-8a527460aa84";

// --- Calibration factors stored in NVS (1.0000 default; optional 1-min calibration against DP100 / DMM) ---
Preferences gPrefs;
float gVGain = 1.0000f;
float gIGain = 1.0000f;

batt::BattEngine gEngine;
NimBLEServer* gBleServer = nullptr;
NimBLECharacteristic* gTxChar = nullptr;
uint8_t gFrameSeq = 0;
bool gShowPairBoard = false;

// --- Hardware watchdog ISR state (independent of main loop & BLE stack) ---
volatile uint32_t gHwLoadStartMs = 0;
volatile bool gHwLoadLatched = false;
esp_timer_handle_t gSafetyTimer = nullptr;

void IRAM_ATTR onSafetyTimer(void* /*arg*/) {
  const int m1 = gpio_get_level(static_cast<gpio_num_t>(kMos1Pin));
  const int m2 = gpio_get_level(static_cast<gpio_num_t>(kMos2Pin));
  if (m1 || m2) {
    const uint32_t now = static_cast<uint32_t>(esp_timer_get_time() / 1000ULL);
    if (!gHwLoadLatched) {
      gHwLoadLatched = true;
      gHwLoadStartMs = now;
    } else if (now - gHwLoadStartMs >= 1150u) {
      gpio_set_level(static_cast<gpio_num_t>(kMos1Pin), 0);
      gpio_set_level(static_cast<gpio_num_t>(kMos2Pin), 0);
    }
  } else {
    gHwLoadLatched = false;
  }
}

void applyMosOutputs(bool m1, bool m2) {
  digitalWrite(kMos1Pin, m1 ? HIGH : LOW);
  digitalWrite(kMos2Pin, m2 ? HIGH : LOW);
}

// --- Non-blocking Buzzer Sequencer ---
struct BeepStep { uint16_t onMs; uint16_t offMs; };
BeepStep gBeepQueue[6]{};
uint8_t gBeepHead = 0, gBeepTail = 0;
uint32_t gBeepPhaseMs = 0;
bool gBuzzerHigh = false;

void enqueueBeep(uint16_t onMs, uint16_t offMs = 45) {
  const uint8_t next = static_cast<uint8_t>((gBeepTail + 1) % 6);
  if (next == gBeepHead) return;
  gBeepQueue[gBeepTail] = BeepStep{onMs, offMs};
  gBeepTail = next;
}

void triggerBeepPattern(batt::BeepEvent ev) {
  switch (ev) {
    case batt::BeepEvent::LockedStart:
      enqueueBeep(25, 20);
      break;
    case batt::BeepEvent::DoneNormal:
      enqueueBeep(85, 30);
      break;
    case batt::BeepEvent::DoneNewRecord:
      enqueueBeep(65, 55);
      enqueueBeep(110, 30);
      break;
    case batt::BeepEvent::UndoOrReset:
      enqueueBeep(140, 40);
      break;
    case batt::BeepEvent::ErrorTriple:
      enqueueBeep(45, 45);
      enqueueBeep(45, 45);
      enqueueBeep(90, 40);
      break;
    default:
      break;
  }
}

void serviceBuzzer(uint32_t nowMs) {
  if (gBeepHead == gBeepTail) {
    if (gBuzzerHigh) {
      gBuzzerHigh = false;
      digitalWrite(kBuzzerPin, LOW);
    }
    return;
  }
  const BeepStep& cur = gBeepQueue[gBeepHead];
  if (!gBuzzerHigh && gBeepPhaseMs == 0) {
    gBuzzerHigh = true;
    gBeepPhaseMs = nowMs;
    digitalWrite(kBuzzerPin, HIGH);
    return;
  }
  if (gBuzzerHigh && nowMs - gBeepPhaseMs >= cur.onMs) {
    gBuzzerHigh = false;
    gBeepPhaseMs = nowMs;
    digitalWrite(kBuzzerPin, LOW);
    return;
  }
  if (!gBuzzerHigh && nowMs - gBeepPhaseMs >= cur.offMs) {
    gBeepHead = static_cast<uint8_t>((gBeepHead + 1) % 6);
    gBeepPhaseMs = 0;
  }
}

// --- ADS1220 24-bit SPI Driver (SPI_MODE1, internal 2.048V 5ppm/C ref, Gain=1 PGA_BYPASS=1) ---
SPISettings gAdsSpi(2000000, MSBFIRST, SPI_MODE1);
bool gAdsOk = false;
int32_t gLatestVDeciMv = 0;
int16_t gAmbientDeciC = 250;
bool gReadingTemp = false;
uint32_t gLastTempPollMs = 0;

void adsWriteCmd(uint8_t cmd) {
  SPI.beginTransaction(gAdsSpi);
  digitalWrite(kAdsCsPin, LOW);
  SPI.transfer(cmd);
  digitalWrite(kAdsCsPin, HIGH);
  SPI.endTransaction();
}

void adsWriteRegs(uint8_t r0, uint8_t r1, uint8_t r2, uint8_t r3) {
  SPI.beginTransaction(gAdsSpi);
  digitalWrite(kAdsCsPin, LOW);
  SPI.transfer(0x43);  // WREG starting at addr 0, 4 bytes (n-1 = 3)
  SPI.transfer(r0);
  SPI.transfer(r1);
  SPI.transfer(r2);
  SPI.transfer(r3);
  digitalWrite(kAdsCsPin, HIGH);
  SPI.endTransaction();
}

uint8_t adsReadReg0() {
  SPI.beginTransaction(gAdsSpi);
  digitalWrite(kAdsCsPin, LOW);
  SPI.transfer(0x20);  // RREG addr 0, 1 byte
  const uint8_t val = SPI.transfer(0x00);
  digitalWrite(kAdsCsPin, HIGH);
  SPI.endTransaction();
  return val;
}

bool initAds1220() {
  pinMode(kAdsCsPin, OUTPUT);
  digitalWrite(kAdsCsPin, HIGH);
  pinMode(kAdsDrdyPin, INPUT_PULLUP);
  SPI.begin(kAdsSclkPin, kAdsMisoPin, kAdsMosiPin, kAdsCsPin);
  delay(5);
  adsWriteCmd(0x06);  // RESET
  delay(2);
  // Reg0 = 0x01: MUX AIN0-AIN1, Gain=1, PGA_BYPASS=1 (rail-to-rail common-mode)
  // Reg1 = 0xC4: 1000 SPS, Normal mode, Continuous conversion, TS=0
  // Reg2 = 0x00: Internal 2.048V 5ppm/C reference
  // Reg3 = 0x00: DRDY on DOUT/DRDY disabled (dedicated DRDY pin used)
  adsWriteRegs(0x01, 0xC4, 0x00, 0x00);
  const bool ok = (adsReadReg0() == 0x01);
  adsWriteCmd(0x08);  // START/SYNC continuous conversions
  return ok;
}

int32_t adsReadRaw24() {
  SPI.beginTransaction(gAdsSpi);
  digitalWrite(kAdsCsPin, LOW);
  const uint32_t b0 = SPI.transfer(0x00);
  const uint32_t b1 = SPI.transfer(0x00);
  const uint32_t b2 = SPI.transfer(0x00);
  digitalWrite(kAdsCsPin, HIGH);
  SPI.endTransaction();
  uint32_t u = (b0 << 16) | (b1 << 8) | b2;
  if (u & 0x800000u) u |= 0xff000000u;
  return static_cast<int32_t>(u);
}

void pollAds1220(uint32_t nowMs, bool allowTempPoll) {
  if (!gAdsOk) return;
  if (digitalRead(kAdsDrdyPin) == LOW) {
    const int32_t raw = adsReadRaw24();
    if (gReadingTemp) {
      // ADS1220 internal temp: top 14 bits signed, 0.03125 C / LSB
      int16_t t14 = static_cast<int16_t>(raw >> 10);
      if (t14 & 0x2000) t14 |= 0xC000;
      gAmbientDeciC = static_cast<int16_t>(std::lround(t14 * 0.3125f));
      gReadingTemp = false;
      adsWriteRegs(0x01, 0xC4, 0x00, 0x00);
      adsWriteCmd(0x08);
    } else {
      // Full-scale +8388608 -> +2.0480 V = +20480 deciMv
      const float deciMv = (static_cast<float>(raw) * 20480.0f / 8388608.0f) * gVGain;
      gLatestVDeciMv = static_cast<int32_t>(std::lround(deciMv));
      if (allowTempPoll && nowMs - gLastTempPollMs >= 2500u) {
        gLastTempPollMs = nowMs;
        gReadingTemp = true;
        adsWriteRegs(0x01, 0xC6, 0x00, 0x00);  // TS=1 for 1 conversion
        adsWriteCmd(0x08);
      }
    }
  }
}

// --- INA226 (R020 = 20 mOhm) Shunt-Only Continuous Driver ---
bool gInaOk = false;

bool inaWriteReg(uint8_t reg, uint16_t val) {
  Wire.beginTransmission(kIna226Addr);
  Wire.write(reg);
  Wire.write(static_cast<uint8_t>(val >> 8));
  Wire.write(static_cast<uint8_t>(val & 0xffu));
  return Wire.endTransmission() == 0;
}

bool inaReadReg(uint8_t reg, int16_t& out) {
  Wire.beginTransmission(kIna226Addr);
  Wire.write(reg);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom(static_cast<int>(kIna226Addr), 2) != 2) return false;
  const uint16_t hi = Wire.read();
  const uint16_t lo = Wire.read();
  out = static_cast<int16_t>((hi << 8) | lo);
  return true;
}

bool initIna226() {
  // 0x4025: AVG=1, VSHCT=1.1ms, MODE=101 (Shunt Voltage Continuous ONLY -> ~909 Hz update rate)
  return inaWriteReg(0x00, 0x4025);
}

uint16_t readInaCurrentMa(bool& okOut) {
  int16_t rawShunt = 0;
  if (!inaReadReg(0x01, rawShunt)) {
    okOut = false;
    return 0;
  }
  okOut = true;
  if (rawShunt <= 0) return 0;
  // 2.5 uV / 0.020 ohm = 0.125 mA per LSB
  const float ma = static_cast<float>(rawShunt) * 0.125f * gIGain;
  return batt::clampU16(static_cast<int64_t>(std::lround(ma)));
}

// --- Minimal Self-Contained SH1106 1.3" 128x64 I2C OLED Driver (zero external library needed) ---
uint8_t gOledFb[8][128]{};
bool gOledOk = false;

// Compact 5x7 ASCII font (0x20..0x5A subset covering digits, uppercase, punctuation)
const uint8_t kFont5x7[][5] = {
    {0x00, 0x00, 0x00, 0x00, 0x00},  // ' ' 32
    {0x00, 0x00, 0x5F, 0x00, 0x00},  // '!' 33
    {0x00, 0x07, 0x00, 0x07, 0x00},  // '"' 34
    {0x14, 0x7F, 0x14, 0x7F, 0x14},  // '#' 35
    {0x24, 0x2A, 0x7F, 0x2A, 0x12},  // '$' 36
    {0x23, 0x13, 0x08, 0x64, 0x62},  // '%' 37
    {0x36, 0x49, 0x55, 0x22, 0x50},  // '&' 38
    {0x00, 0x05, 0x03, 0x00, 0x00},  // ''' 39
    {0x00, 0x1C, 0x22, 0x41, 0x00},  // '(' 40
    {0x00, 0x41, 0x22, 0x1C, 0x00},  // ')' 41
    {0x14, 0x08, 0x3E, 0x08, 0x14},  // '*' 42
    {0x08, 0x08, 0x3E, 0x08, 0x08},  // '+' 43
    {0x00, 0x50, 0x30, 0x00, 0x00},  // ',' 44
    {0x08, 0x08, 0x08, 0x08, 0x08},  // '-' 45
    {0x00, 0x60, 0x60, 0x00, 0x00},  // '.' 46
    {0x20, 0x10, 0x08, 0x04, 0x02},  // '/' 47
    {0x3E, 0x51, 0x49, 0x45, 0x3E},  // '0' 48
    {0x00, 0x42, 0x7F, 0x40, 0x00},  // '1' 49
    {0x42, 0x61, 0x51, 0x49, 0x46},  // '2' 50
    {0x21, 0x41, 0x45, 0x4B, 0x31},  // '3' 51
    {0x18, 0x14, 0x12, 0x7F, 0x10},  // '4' 52
    {0x27, 0x45, 0x45, 0x45, 0x39},  // '5' 53
    {0x3C, 0x4A, 0x49, 0x49, 0x30},  // '6' 54
    {0x01, 0x71, 0x09, 0x05, 0x03},  // '7' 55
    {0x36, 0x49, 0x49, 0x49, 0x36},  // '8' 56
    {0x06, 0x49, 0x49, 0x29, 0x1E},  // '9' 57
    {0x00, 0x36, 0x36, 0x00, 0x00},  // ':' 58
    {0x00, 0x56, 0x36, 0x00, 0x00},  // ';' 59
    {0x08, 0x14, 0x22, 0x41, 0x00},  // '<' 60
    {0x14, 0x14, 0x14, 0x14, 0x14},  // '=' 61
    {0x00, 0x41, 0x22, 0x14, 0x08},  // '>' 62
    {0x02, 0x01, 0x51, 0x09, 0x06},  // '?' 63
    {0x32, 0x49, 0x79, 0x41, 0x3E},  // '@' 64
    {0x7E, 0x11, 0x11, 0x11, 0x7E},  // 'A' 65
    {0x7F, 0x49, 0x49, 0x49, 0x36},  // 'B' 66
    {0x3E, 0x41, 0x41, 0x41, 0x22},  // 'C' 67
    {0x7F, 0x41, 0x41, 0x22, 0x1C},  // 'D' 68
    {0x7F, 0x49, 0x49, 0x49, 0x41},  // 'E' 69
    {0x7F, 0x09, 0x09, 0x09, 0x01},  // 'F' 70
    {0x3E, 0x41, 0x49, 0x49, 0x7A},  // 'G' 71
    {0x7F, 0x08, 0x08, 0x08, 0x7F},  // 'H' 72
    {0x00, 0x41, 0x7F, 0x41, 0x00},  // 'I' 73
    {0x20, 0x40, 0x41, 0x3F, 0x01},  // 'J' 74
    {0x7F, 0x08, 0x14, 0x22, 0x41},  // 'K' 75
    {0x7F, 0x40, 0x40, 0x40, 0x40},  // 'L' 76
    {0x7F, 0x02, 0x0C, 0x02, 0x7F},  // 'M' 77
    {0x7F, 0x04, 0x08, 0x10, 0x7F},  // 'N' 78
    {0x3E, 0x41, 0x41, 0x41, 0x3E},  // 'O' 79
    {0x7F, 0x09, 0x09, 0x09, 0x06},  // 'P' 80
    {0x3E, 0x41, 0x51, 0x21, 0x5E},  // 'Q' 81
    {0x7F, 0x09, 0x19, 0x29, 0x46},  // 'R' 82
    {0x46, 0x49, 0x49, 0x49, 0x31},  // 'S' 83
    {0x01, 0x01, 0x7F, 0x01, 0x01},  // 'T' 84
    {0x3F, 0x40, 0x40, 0x40, 0x3F},  // 'U' 85
    {0x1F, 0x20, 0x40, 0x20, 0x1F},  // 'V' 86
    {0x3F, 0x40, 0x38, 0x40, 0x3F},  // 'W' 87
    {0x63, 0x14, 0x08, 0x14, 0x63},  // 'X' 88
    {0x07, 0x08, 0x70, 0x08, 0x07},  // 'Y' 89
    {0x61, 0x51, 0x49, 0x45, 0x43},  // 'Z' 90
};

bool oledCmd(uint8_t c) {
  Wire.beginTransmission(kOledAddr);
  Wire.write(0x00);
  Wire.write(c);
  return Wire.endTransmission() == 0;
}

bool initOled() {
  const uint8_t initSeq[] = {0xAE, 0xD5, 0x80, 0xA8, 0x3F, 0xD3, 0x00, 0x40, 0xAD, 0x8B,
                             0xA1, 0xC8, 0xDA, 0x12, 0x81, 0xCF, 0xD9, 0xF1, 0xDB, 0x40, 0xA4, 0xA6, 0xAF};
  for (uint8_t c : initSeq) {
    if (!oledCmd(c)) return false;
  }
  return true;
}

void fbSetPixel(int x, int y) {
  if (x < 0 || x >= 128 || y < 0 || y >= 64) return;
  gOledFb[y >> 3][x] |= static_cast<uint8_t>(1u << (y & 7));
}

void fbDrawText(int x, int y, const char* s, int scale = 1) {
  for (; *s; ++s) {
    char ch = *s;
    if (ch >= 'a' && ch <= 'z') ch = static_cast<char>(ch - 'a' + 'A');
    if (ch < 32 || ch > 90) ch = ' ';
    const uint8_t* glyph = kFont5x7[ch - 32];
    for (int col = 0; col < 5; ++col) {
      const uint8_t bits = glyph[col];
      for (int row = 0; row < 7; ++row) {
        if (bits & (1u << row)) {
          for (int dx = 0; dx < scale; ++dx) {
            for (int dy = 0; dy < scale; ++dy) {
              fbSetPixel(x + col * scale + dx, y + row * scale + dy);
            }
          }
        }
      }
    }
    x += 6 * scale;
  }
}

void oledFlush() {
  if (!gOledOk) return;
  for (uint8_t page = 0; page < 8; ++page) {
    // SH1106 1.3" glass sits at internal RAM column offset +2 (0x02 low, 0x10 high)
    oledCmd(static_cast<uint8_t>(0xB0 | page));
    oledCmd(0x02);
    oledCmd(0x10);
    for (uint8_t chunk = 0; chunk < 128; chunk += 16) {
      Wire.beginTransmission(kOledAddr);
      Wire.write(0x40);
      Wire.write(&gOledFb[page][chunk], 16);
      Wire.endTransmission();
    }
  }
}

void renderOled() {
  if (!gOledOk) return;
  std::memset(gOledFb, 0, sizeof(gOledFb));
  const auto& s = gEngine.snapshot();
  char line[32];

  if (s.state == batt::State::Error) {
    fbDrawText(0, 0, "!! SAFETY FAULT !!", 1);
    const char* msg = "CHECK PROBE";
    if (s.errorCode == batt::ErrorCode::ReversePolarity) msg = "REVERSE CELL!";
    else if (s.errorCode == batt::ErrorCode::OverVoltage) msg = "NO LI-ION >1.95V";
    else if (s.errorCode == batt::ErrorCode::OpenLoadFault) msg = "FORCE RING OPEN";
    else if (s.errorCode == batt::ErrorCode::EarlyRemoval) msg = "REMOVED EARLY";
    else if (s.errorCode == batt::ErrorCode::SensorFault) msg = "ADS/INA BUS ERR";
    fbDrawText(0, 22, msg, 1);
    std::snprintf(line, sizeof(line), "LIVE: %.3f V", s.liveVoltageMv / 1000.0f);
    fbDrawText(0, 46, line, 1);
    oledFlush();
    return;
  }

  if (gShowPairBoard) {
    std::snprintf(line, sizeof(line), "TOP PAIRS (%u CELLS)", s.cellCount);
    fbDrawText(0, 0, line, 1);
    if (s.cellCount >= 2) {
      const auto gA = batt::slotToGrid(s.topPairA, s.gridRows, s.gridCols);
      const auto gB = batt::slotToGrid(s.topPairB, s.gridRows, s.gridCols);
      std::snprintf(line, sizeof(line), "1* #%02u+#%02u %.3fV", s.topPairA, s.topPairB, s.topPairLoadMv / 1000.0f);
      fbDrawText(0, 16, line, 1);
      std::snprintf(line, sizeof(line), "   R%uC%u + R%uC%u", gA.row, gA.col, gB.row, gB.col);
      fbDrawText(0, 27, line, 1);
    } else {
      fbDrawText(0, 20, "SCAN >=2 CELLS", 1);
    }
    if (s.cellCount >= 4) {
      const auto gC = batt::slotToGrid(s.secondPairA, s.gridRows, s.gridCols);
      const auto gD = batt::slotToGrid(s.secondPairB, s.gridRows, s.gridCols);
      std::snprintf(line, sizeof(line), "2  #%02u+#%02u R%uC%u/R%uC%u",
                    s.secondPairA, s.secondPairB, gC.row, gC.col, gD.row, gD.col);
      fbDrawText(0, 44, line, 1);
    }
    fbDrawText(0, 56, "1-CLK:BACK  HOLD:NEW", 1);
    oledFlush();
    return;
  }

  // Main live / latest measurement view
  if (s.state == batt::State::Settling) {
    fbDrawText(0, 0, "HOLD STEADY...", 1);
    std::snprintf(line, sizeof(line), "%.3fV", s.liveVoltageMv / 1000.0f);
    fbDrawText(10, 20, line, 3);
    std::snprintf(line, sizeof(line), "RIPPLE %.1fMV", s.settleRippleDeciMv / 10.0f);
    fbDrawText(0, 54, line, 1);
  } else if (s.cellCount == 0 && s.state == batt::State::Idle) {
    std::snprintf(line, sizeof(line), "READY %ux%u  %.1fC", s.gridRows, s.gridCols, s.ambientDeciC / 10.0f);
    fbDrawText(0, 0, line, 1);
    fbDrawText(6, 22, "DROP AA", 2);
    fbDrawText(0, 54, "AUTO 2.5A PULSE 1.2S", 1);
  } else {
    const auto gc = batt::slotToGrid(s.cellIndex, s.gridRows, s.gridCols);
    std::snprintf(line, sizeof(line), "#%02u R%uC%u  RK:%u/%u%s",
                  s.cellIndex, gc.row, gc.col, s.rankInBatch, s.cellCount,
                  (s.flags & batt::kFlagNewRecord) ? "*" : "");
    fbDrawText(0, 0, line, 1);
    std::snprintf(line, sizeof(line), "%.3fV", s.vLoad2500DeciMv / 10000.0f);
    fbDrawText(4, 15, line, 3);
    std::snprintf(line, sizeof(line), "IR:%4.1fM  OC:%.3fV",
                  s.rHoldDeciMohm / 10.0f, s.vocDeciMv / 10000.0f);
    fbDrawText(0, 44, line, 1);
    std::snprintf(line, sizeof(line), "BR:%4.1fM  SAG:%2.0fMV",
                  s.rBurstDeciMohm / 10.0f, s.sagDeciMv / 10.0f);
    fbDrawText(0, 55, line, 1);
  }
  oledFlush();
}

// --- BOOT Button Gesture Handler (Single-click / Double-click / 1.5s Long-press) ---
bool gBtnLastLow = false;
bool gBtnLongHandled = false;
uint32_t gBtnDownMs = 0;
uint32_t gBtnClickPendingMs = 0;
uint8_t gBtnClickCount = 0;

void serviceButton(uint32_t nowMs) {
  const bool low = (digitalRead(kButtonPin) == LOW);
  if (low && !gBtnLastLow) {
    gBtnDownMs = nowMs;
    gBtnLongHandled = false;
  } else if (low && !gBtnLongHandled && nowMs - gBtnDownMs >= 1500u) {
    gBtnLongHandled = true;
    gBtnClickCount = 0;
    gShowPairBoard = false;
    gEngine.resetBatch();
  } else if (!low && gBtnLastLow && !gBtnLongHandled && nowMs - gBtnDownMs >= 25u) {
    gBtnClickCount += 1;
    gBtnClickPendingMs = nowMs;
  }
  gBtnLastLow = low;

  if (gBtnClickCount > 0 && nowMs - gBtnClickPendingMs >= 280u) {
    if (gBtnClickCount == 1) {
      gShowPairBoard = !gShowPairBoard;
    } else {
      gShowPairBoard = false;
      gEngine.undoLast();
    }
    gBtnClickCount = 0;
  }
}

// --- Onboard WS2812 RGB Status Light ---
void updateRgbLed() {
  const auto& s = gEngine.snapshot();
  uint8_t r = 0, g = 0, b = 0;
  switch (s.state) {
    case batt::State::Idle:     b = 20; break;
    case batt::State::Settling: r = 24; g = 18; break;
    case batt::State::Ocv:
    case batt::State::Preload:
    case batt::State::Heavy:
    case batt::State::Recover:  g = 22; b = 28; break;
    case batt::State::Done:
      if (s.flags & batt::kFlagNewRecord) { r = 32; g = 18; b = 4; }
      else { g = 28; }
      break;
    case batt::State::Error:    r = 36; break;
  }
  neopixelWrite(kRgbLedPin, r, g, b);
}

// --- NimBLE v1 Server ---
class RxCallbacks : public NimBLECharacteristicCallbacks {
  void onWrite(NimBLECharacteristic* ch) override {
    const std::string val = ch->getValue();
    gEngine.handleCommand(reinterpret_cast<const uint8_t*>(val.data()), val.size(), millis());
  }
};

class ServerCallbacks : public NimBLEServerCallbacks {
  void onDisconnect(NimBLEServer* /*srv*/) override {
    NimBLEDevice::startAdvertising();
  }
};

void initBle() {
  uint8_t mac[6]{};
  esp_read_mac(mac, ESP_MAC_BT);
  char devName[24];
  std::snprintf(devName, sizeof(devName), "Mini4WD-Batt-%02X%02X", mac[4], mac[5]);

  NimBLEDevice::init(devName);
  gBleServer = NimBLEDevice::createServer();
  gBleServer->setCallbacks(new ServerCallbacks());
  NimBLEService* svc = gBleServer->createService(kServiceUuid);
  gTxChar = svc->createCharacteristic(kTxUuid, NIMBLE_PROPERTY::NOTIFY);
  NimBLECharacteristic* rxChar = svc->createCharacteristic(kRxUuid, NIMBLE_PROPERTY::WRITE | NIMBLE_PROPERTY::WRITE_NR);
  rxChar->setCallbacks(new RxCallbacks());
  svc->start();

  NimBLEAdvertising* adv = NimBLEDevice::getAdvertising();
  adv->addServiceUUID(kServiceUuid);
  adv->setScanResponse(true);
  adv->start();
}

void pushBleSnapshot() {
  if (!gTxChar || !gBleServer || gBleServer->getConnectedCount() == 0) return;
  uint8_t pkts[batt::kPacketCount][20];
  batt::encodePackets(gEngine.snapshot(), ++gFrameSeq, pkts);
  for (uint8_t i = 0; i < batt::kPacketCount; ++i) {
    gTxChar->setValue(pkts[i], 20);
    gTxChar->notify();
  }
}

// Optional 1-minute USB Serial calibration with DP100: "CALV 1.5000" or "CALI 1000" or "CALRST"
void serviceSerialCal() {
  if (!Serial.available()) return;
  String cmd = Serial.readStringUntil('\n');
  cmd.trim();
  if (cmd.startsWith("CALV ") && gLatestVDeciMv > 5000) {
    const float refV = cmd.substring(5).toFloat();
    if (refV >= 0.8f && refV <= 2.0f) {
      gVGain = (refV * 10000.0f) / (static_cast<float>(gLatestVDeciMv) / gVGain);
      gPrefs.putFloat("vGain", gVGain);
      Serial.printf("OK vGain=%.6f\n", gVGain);
    }
  } else if (cmd == "CALRST") {
    gVGain = gIGain = 1.0000f;
    gPrefs.putFloat("vGain", gVGain);
    gPrefs.putFloat("iGain", gIGain);
    Serial.println("OK reset 1.0000");
  }
}

uint32_t gLastUiMs = 0;
uint32_t gLastBleMs = 0;
uint32_t gLastSentRev = 0;

}  // namespace

void setup() {
  pinMode(kMos1Pin, OUTPUT);
  pinMode(kMos2Pin, OUTPUT);
  applyMosOutputs(false, false);

  pinMode(kBuzzerPin, OUTPUT);
  digitalWrite(kBuzzerPin, LOW);
  pinMode(kButtonPin, INPUT_PULLUP);

  Serial.begin(115200);
  gPrefs.begin("m4wd-batt", false);
  gVGain = gPrefs.getFloat("vGain", 1.0000f);
  gIGain = gPrefs.getFloat("iGain", 1.0000f);

  // Independent 10ms hardware timer cutoff watchdog
  esp_timer_create_args_t tArgs{};
  tArgs.callback = &onSafetyTimer;
  tArgs.name = "mos_safety";
  esp_timer_create(&tArgs, &gSafetyTimer);
  esp_timer_start_periodic(gSafetyTimer, 10000);  // 10,000 us = 10 ms

  Wire.begin(kI2cSdaPin, kI2cSclPin, 400000);
  gInaOk = initIna226();
  gOledOk = initOled();
  gAdsOk = initAds1220();

  initBle();
  renderOled();
  updateRgbLed();
}

void loop() {
  const uint32_t nowMs = millis();
  const auto st = gEngine.snapshot().state;
  const bool inActiveRun = (st == batt::State::Ocv || st == batt::State::Preload ||
                            st == batt::State::Heavy || st == batt::State::Recover);

  pollAds1220(nowMs, st == batt::State::Idle);
  bool inaReadOk = gInaOk;
  const uint16_t curMa = gInaOk ? readInaCurrentMa(inaReadOk) : 0;

  batt::Sample sample{};
  sample.voltageDeciMv = gLatestVDeciMv;
  sample.currentMa = curMa;
  sample.ambientDeciC = gAmbientDeciC;
  sample.adsOk = gAdsOk;
  sample.inaOk = inaReadOk;

  gEngine.tick(nowMs, sample);
  applyMosOutputs(gEngine.mos1Active(), gEngine.mos2Active());

  const batt::BeepEvent beep = gEngine.consumeBeep();
  if (beep != batt::BeepEvent::None) triggerBeepPattern(beep);
  serviceBuzzer(nowMs);
  serviceButton(nowMs);

  // Pause OLED I2C frame flushes during active 1.2s pulse so INA226 owns 100% of I2C bandwidth!
  if (!inActiveRun && nowMs - gLastUiMs >= 90u) {
    gLastUiMs = nowMs;
    renderOled();
    updateRgbLed();
    serviceSerialCal();
  }

  const uint32_t rev = gEngine.snapshot().revision;
  const uint32_t blePeriod = inActiveRun ? 100u : 800u;
  if (rev != gLastSentRev || nowMs - gLastBleMs >= blePeriod) {
    gLastSentRev = rev;
    gLastBleMs = nowMs;
    pushBleSnapshot();
  }
}
