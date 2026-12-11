// MINI4WD motor dyno firmware (ESP32-S3).
// Hardware glue only: sensors -> dyno::Sample -> dyno::DynoEngine -> BLE snapshot.
// State machine & protocol: include/dyno_core.h (unit-tested natively in tests/).

#include <Arduino.h>
#include <NimBLEDevice.h>
#include <Wire.h>
#include <driver/gpio.h>

#include <cmath>

#include "dyno_core.h"

namespace {

// --- Pins (ESP32-S3) ---
constexpr int kKelvinNegPin = 1;  // ADC1_CH0: Kelvin sense on motor (-) copper ear (optional 10k series)
constexpr int kOpticalPin = 4;    // TCRT5000 DO, 1 pulse per revolution
constexpr int kMotorSwPin = 5;    // HW-517 #1: motor power (low side)
constexpr int kLoadSwPin = 6;     // HW-517 #2: 20kHz PWM electronic load
constexpr int kI2cSdaPin = 8;     // INA226 + LSM6DS3
constexpr int kI2cSclPin = 9;
constexpr int kButtonPin = 0;     // BOOT button (active low): start unloaded / stop
constexpr int kRgbLedPins[] = {48, 38};  // On-board WS2812 (DevKitC-1 v1.0 / v1.1)

constexpr int kPwmChannel = 0;
constexpr int kPwmFreqHz = 20000;
constexpr int kPwmResBits = 8;

constexpr uint32_t kMinPulseUs = 200;      // Glitch filter (rejects > 300,000 RPM)
constexpr uint32_t kMaxPeriodUs = 20000;   // Ignore periods below 3,000 RPM for jitter/instant RPM
constexpr uint32_t kSampleWindowMs = 100;  // 10 Hz sampling & BLE telemetry

constexpr uint8_t kIna226Addr = 0x40;
constexpr float kShuntOhms = 0.020f;  // R020 shunt

constexpr const char* kServiceUuid = "8d53dc2d-1db7-4cd3-868b-8a527460aa84";
constexpr const char* kTxUuid = "8d53dc2e-1db7-4cd3-868b-8a527460aa84";
constexpr const char* kRxUuid = "8d53dc2f-1db7-4cd3-868b-8a527460aa84";

// --- Optical tachometer (ISR state) ---
volatile uint32_t gPulseCount = 0;
volatile uint32_t gFirstPulseUs = 0;
volatile uint32_t gLastPulseUs = 0;
volatile uint32_t gLastPeriodUs = 0;       // Latest single-revolution period
volatile uint32_t gPeriodDeltaSumUs = 0;   // Sum of |period[n] - period[n-1]| in the window
volatile uint32_t gPeriodDeltaCount = 0;

void IRAM_ATTR onOpticalPulse() {
  const uint32_t nowUs = micros();
  const uint32_t dtUs = nowUs - gLastPulseUs;
  if (dtUs < kMinPulseUs) return;
  if (gPulseCount == 0) gFirstPulseUs = nowUs;
  if (dtUs <= kMaxPeriodUs) {
    const uint32_t prev = gLastPeriodUs;
    if (prev > 0) {
      const uint32_t diff = dtUs > prev ? dtUs - prev : prev - dtUs;
      if (diff * 4u < prev) {  // Skip >25% steps (power on/off transitions)
        gPeriodDeltaSumUs = gPeriodDeltaSumUs + diff;
        gPeriodDeltaCount = gPeriodDeltaCount + 1;
      }
    }
    gLastPeriodUs = dtUs;
  } else {
    gLastPeriodUs = 0;
  }
  gPulseCount = gPulseCount + 1;
  gLastPulseUs = nowUs;
}

struct TachWindow {
  uint16_t rpm;
  uint16_t instRpm;
  uint16_t revJitterRpm;
};

TachWindow readTach(uint32_t windowMs) {
  noInterrupts();
  const uint32_t count = gPulseCount, firstUs = gFirstPulseUs, lastUs = gLastPulseUs;
  const uint32_t periodUs = gLastPeriodUs, deltaSum = gPeriodDeltaSumUs, deltaCount = gPeriodDeltaCount;
  gPulseCount = 0;
  gPeriodDeltaSumUs = 0;
  gPeriodDeltaCount = 0;
  interrupts();

  TachWindow t{0, 0, 0};
  const uint32_t spanUs = lastUs - firstUs;
  t.rpm = (count >= 2 && spanUs > 0)
              ? dyno::clampU16(((count - 1) * 60000000ULL + spanUs / 2) / spanUs)
              : dyno::computeRpm(count, windowMs);
  // Stale period (no pulse this window) means the shaft has stopped.
  t.instRpm = (count > 0 && periodUs > 0) ? dyno::clampU16((60000000ULL + periodUs / 2) / periodUs) : 0;
  if (t.rpm >= 3000 && deltaCount > 0) {
    // dRPM = RPM^2 * dT / 60e6
    const uint64_t meanDeltaUs = (deltaSum + deltaCount / 2) / deltaCount;
    t.revJitterRpm = dyno::clampU16((static_cast<uint64_t>(t.rpm) * t.rpm * meanDeltaUs + 30000000ULL) / 60000000ULL);
  }
  return t;
}

// Voltage of the motor (-) copper ear vs GND on GPIO 1:
//  - motor on : low-side drop (MOS + wire) to subtract from INA226 VBS
//  - motor off: V_supply - back-EMF
// Returns false when GPIO 1 is not wired (pull-up/pull-down swing > 2.2V).
bool readKelvinEarMv(uint16_t& mvOut) {
  analogSetPinAttenuation(kKelvinNegPin, ADC_11db);
  pinMode(kKelvinNegPin, INPUT_PULLUP);
  delayMicroseconds(20);
  const uint32_t puMv = analogReadMilliVolts(kKelvinNegPin);
  pinMode(kKelvinNegPin, INPUT_PULLDOWN);
  delayMicroseconds(20);
  const uint32_t pdMv = analogReadMilliVolts(kKelvinNegPin);
  if (puMv > pdMv && puMv - pdMv > 2200u) return false;

  pinMode(kKelvinNegPin, INPUT);  // High-Z: a 10k protection resistor adds no divider error
  delayMicroseconds(20);
  auto average4 = []() {
    uint32_t sum = 0;
    for (int i = 0; i < 4; ++i) sum += analogReadMilliVolts(kKelvinNegPin);
    return (sum + 2u) / 4u;
  };
  uint32_t mv = average4();
  if (mv < 850u) {  // Re-read small drops with the more accurate 0dB range
    analogSetPinAttenuation(kKelvinNegPin, ADC_0db);
    mv = average4();
  }
  mvOut = static_cast<uint16_t>(mv > 3300u ? 3300u : mv);
  return true;
}

bool i2cWrite(uint8_t addr, uint8_t reg, const uint8_t* data, size_t len) {
  Wire.beginTransmission(addr);
  Wire.write(reg);
  Wire.write(data, len);
  return Wire.endTransmission() == 0;
}

bool i2cRead(uint8_t addr, uint8_t reg, uint8_t* data, size_t len) {
  Wire.beginTransmission(addr);
  Wire.write(reg);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom(addr, static_cast<uint8_t>(len)) != len) return false;
  for (size_t i = 0; i < len; ++i) data[i] = Wire.read();
  return true;
}

class Ina226 {
 public:
  bool begin() {
    const uint8_t cfg[2] = {0x45, 0x27};  // 16 averages, 1.1ms bus/shunt, continuous
    ok_ = i2cWrite(kIna226Addr, 0x00, cfg, 2);
    return ok_;
  }

  bool read(uint16_t& voltageMv, uint16_t& currentMa) {
    if (!ok_ && !begin()) return false;  // Auto-recover after a loose DuPont wire
    uint8_t bus[2], shunt[2];
    if (!i2cRead(kIna226Addr, 0x02, bus, 2) || !i2cRead(kIna226Addr, 0x01, shunt, 2)) {
      ok_ = false;
      return false;
    }
    voltageMv = static_cast<uint16_t>(((bus[0] << 8) | bus[1]) * 1.25f + 0.5f);
    const float ma = std::fabs(static_cast<int16_t>((shunt[0] << 8) | shunt[1]) * 0.0025f / kShuntOhms);
    currentMa = dyno::clampU16(static_cast<uint64_t>(ma + 0.5f));
    return true;
  }

 private:
  bool ok_ = false;
};

// LSM6DS3 accelerometer (+/-8g). At 100kHz I2C a 24-sample burst takes ~25ms, so the
// effective sample rate (~1kHz) aliases the 500Hz shaft tone; RMS energy is still valid.
class Lsm6ds3 {
 public:
  bool begin() {
    for (uint8_t candidate : {uint8_t{0x6A}, uint8_t{0x6B}}) {
      uint8_t who = 0;
      if (i2cRead(candidate, 0x0F, &who, 1) && (who == 0x69 || who == 0x6A || who == 0x6C)) {
        addr_ = candidate;
        const uint8_t ctrl1 = 0x9C;  // ODR 3.33kHz, FS +/-8g
        ok_ = i2cWrite(addr_, 0x10, &ctrl1, 1);
        return ok_;
      }
    }
    return ok_ = false;
  }

  // Dynamic (AC) RMS acceleration in 0.01g.
  bool readRmsCg(uint16_t& vibCg) {
    if (!ok_) return false;
    constexpr int kN = 24;
    float a[kN][3];
    float mean[3] = {0, 0, 0};
    for (int i = 0; i < kN; ++i) {
      uint8_t b[6];
      if (!i2cRead(addr_, 0x28, b, 6)) return ok_ = false;
      for (int k = 0; k < 3; ++k) {
        a[i][k] = static_cast<int16_t>((b[2 * k + 1] << 8) | b[2 * k]) * 0.000244f;
        mean[k] += a[i][k] / kN;
      }
      delayMicroseconds(180);
    }
    float sumSq = 0;
    for (int i = 0; i < kN; ++i) {
      for (int k = 0; k < 3; ++k) sumSq += (a[i][k] - mean[k]) * (a[i][k] - mean[k]);
    }
    vibCg = dyno::clampU16(static_cast<uint64_t>(std::sqrt(sumSq / kN) * 100.0f + 0.5f));
    return true;
  }

 private:
  uint8_t addr_ = 0x6A;
  bool ok_ = false;
};

struct PendingCmd {
  uint8_t bytes[16];
  uint32_t receivedAt;
};

dyno::DynoEngine gEngine;
Ina226 gIna;
Lsm6ds3 gImu;
NimBLECharacteristic* gTxChar = nullptr;
QueueHandle_t gCmdQueue = nullptr;
volatile bool gClientConnected = false;
volatile bool gSnapshotDirty = false;
uint8_t gFrameSeq = 0;
uint8_t gTxPkt[dyno::kPacketCount][20];
uint8_t gTxPart = dyno::kPacketCount;  // == kPacketCount means idle
uint32_t gLastPartMs = 0;
uint32_t gLastHeartbeatMs = 0;
uint32_t gLastSampleMs = 0;
uint32_t gLastLogMs = 0;
bool gPrevBtn = true;
uint32_t gBtnDebounceMs = 0;
uint32_t gLastLedRgb = 0xFFFFFFFFu;
bool gLastInaOk = false;

dyno::Sample takeSample(uint32_t nowMs, uint32_t windowMs) {
  const TachWindow tach = readTach(windowMs);
  dyno::Sample s{};
  s.rpm = tach.rpm;
  s.instRpm = tach.instRpm;
  s.revJitterRpm = tach.revJitterRpm;
  s.inaOk = gLastInaOk = gIna.read(s.voltageMv, s.currentMa);

  uint16_t earMv = 0;
  if (s.inaOk && readKelvinEarMv(earMv)) {
    if (gEngine.motorActive()) {
      if (earMv <= 1500u && s.voltageMv > earMv) s.voltageMv -= earMv;  // Exact copper-ear voltage
    } else if (gEngine.bemfWindow(nowMs) && s.voltageMv > earMv) {
      s.bemfMv = s.voltageMv - earMv;  // INA226 VBS (+ear) minus (-ear) with zero current
    }
  }

  const auto state = gEngine.snapshot().state;
  if (state == dyno::State::Unloaded && gEngine.motorActive()) {
    s.imuOk = gImu.readRmsCg(s.vibrationCg);
  }

  if (nowMs - gLastLogMs >= 1000) {
    gLastLogMs = nowMs;
    Serial.printf("[LIVE] state=%u V=%.3f I=%.3f RPM=%u inst=%u jit=%u bemf=%umV ear-=%umV\n",
                  static_cast<unsigned>(state), s.voltageMv / 1000.0f, s.currentMa / 1000.0f,
                  s.rpm, s.instRpm, s.revJitterRpm, s.bemfMv, earMv);
  }
  return s;
}

void applyOutputs() {
  digitalWrite(kMotorSwPin, gEngine.motorActive() ? HIGH : LOW);
  ledcWrite(kPwmChannel, static_cast<uint32_t>(gEngine.loadPwmPct()) * 255u / 100u);
}

void updateStatusLed(uint32_t nowMs) {
  const bool slow = (nowMs / 500) % 2 == 0;
  const bool fast = (nowMs / 180) % 2 == 0;
  uint8_t r = 0, g = 0, b = 0;
  if (gEngine.busy()) {                     // Running: fast cyan pulse
    g = fast ? 36 : 10;
    b = fast ? 48 : 16;
  } else if (!gClientConnected) {           // Waiting for phone: slow blue blink
    if (slow) { g = 8; b = 40; }
  } else if (!gLastInaOk) {                 // INA226 missing: red blink
    if (slow) r = 48;
  } else {                                  // Ready: solid green
    g = 42;
    b = 6;
  }
  const uint32_t packed = (uint32_t{r} << 16) | (uint32_t{g} << 8) | b;
  if (packed == gLastLedRgb) return;
  gLastLedRgb = packed;
  for (int pin : kRgbLedPins) neopixelWrite(pin, r, g, b);
}

// Non-blocking notifier: one 20-byte packet every 10ms.
void pumpNotifications(uint32_t nowMs) {
  if (!gClientConnected || gTxChar == nullptr) {
    gTxPart = dyno::kPacketCount;
    return;
  }
  if (gTxPart == dyno::kPacketCount && (gSnapshotDirty || nowMs - gLastHeartbeatMs >= 1000)) {
    gSnapshotDirty = false;
    gLastHeartbeatMs = nowMs;
    dyno::encodePackets(gEngine.snapshot(), ++gFrameSeq, gTxPkt);
    gTxPart = 0;
  }
  if (gTxPart < dyno::kPacketCount && nowMs - gLastPartMs >= 10) {
    gTxChar->setValue(gTxPkt[gTxPart], 20);
    gTxChar->notify();
    gTxPart += 1;
    gLastPartMs = nowMs;
  }
}

class ServerCallbacks : public NimBLEServerCallbacks {
  void onConnect(NimBLEServer*, NimBLEConnInfo&) override {
    gClientConnected = true;
    gSnapshotDirty = true;
  }
  void onDisconnect(NimBLEServer*, NimBLEConnInfo&, int) override {
    gClientConnected = false;
    NimBLEDevice::startAdvertising();
  }
};

class RxCallbacks : public NimBLECharacteristicCallbacks {
  void onWrite(NimBLECharacteristic* chr, NimBLEConnInfo&) override {
    const std::string val = chr->getValue();
    if (val.size() != 16 || gCmdQueue == nullptr) return;
    PendingCmd cmd{};
    std::memcpy(cmd.bytes, val.data(), 16);
    cmd.receivedAt = millis();
    xQueueSend(gCmdQueue, &cmd, 0);
  }
};

void setupBle() {
  char name[24];
  snprintf(name, sizeof(name), "Mini4WD-Dyno-%04X", static_cast<uint16_t>(ESP.getEfuseMac() & 0xFFFFu));
  NimBLEDevice::init(name);
  NimBLEDevice::setPower(ESP_PWR_LVL_P3);
  auto* server = NimBLEDevice::createServer();
  server->setCallbacks(new ServerCallbacks());
  auto* service = server->createService(kServiceUuid);
  gTxChar = service->createCharacteristic(kTxUuid, NIMBLE_PROPERTY::NOTIFY);
  service->createCharacteristic(kRxUuid, NIMBLE_PROPERTY::WRITE | NIMBLE_PROPERTY::WRITE_NR)
      ->setCallbacks(new RxCallbacks());
  service->start();
  auto* adv = NimBLEDevice::getAdvertising();
  adv->addServiceUUID(kServiceUuid);
  adv->setName(name);
  adv->start();
  Serial.printf("BLE advertising as %s\n", name);
}

void handleInputs(uint32_t nowMs) {
  PendingCmd cmd{};
  while (gCmdQueue != nullptr && xQueueReceive(gCmdQueue, &cmd, 0) == pdTRUE) {
    if (gEngine.handleCommand(cmd.bytes, sizeof(cmd.bytes), cmd.receivedAt)) gSnapshotDirty = true;
  }
  const bool btn = digitalRead(kButtonPin);
  if (gPrevBtn && !btn && nowMs - gBtnDebounceMs > 250) {
    gBtnDebounceMs = nowMs;
    if (gEngine.busy()) gEngine.stop();
    else gEngine.start(dyno::State::Unloaded, nowMs);
    gSnapshotDirty = true;
  }
  gPrevBtn = btn;
}

}  // namespace

void setup() {
  Serial.begin(115200);
  pinMode(kMotorSwPin, OUTPUT);
  digitalWrite(kMotorSwPin, LOW);
  gpio_set_drive_capability(static_cast<gpio_num_t>(kMotorSwPin), GPIO_DRIVE_CAP_3);
  ledcSetup(kPwmChannel, kPwmFreqHz, kPwmResBits);
  ledcAttachPin(kLoadSwPin, kPwmChannel);
  gpio_set_drive_capability(static_cast<gpio_num_t>(kLoadSwPin), GPIO_DRIVE_CAP_3);
  ledcWrite(kPwmChannel, 0);
  pinMode(kKelvinNegPin, INPUT_PULLDOWN);
  pinMode(kOpticalPin, INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(kOpticalPin), onOpticalPulse, FALLING);
  pinMode(kButtonPin, INPUT_PULLUP);

  Wire.begin(kI2cSdaPin, kI2cSclPin, 100000);  // 100kHz: robust over DuPont wires
  gCmdQueue = xQueueCreate(8, sizeof(PendingCmd));
  const bool inaOk = gIna.begin();
  const bool imuOk = gImu.begin();
  Serial.printf("INA226: %s | LSM6DS3: %s\n", inaOk ? "OK" : "missing", imuOk ? "OK" : "missing");
  setupBle();
  gLastSampleMs = millis();
}

void loop() {
  const uint32_t nowMs = millis();
  handleInputs(nowMs);
  gEngine.update(nowMs);  // 2ms-resolution pulse chopper
  applyOutputs();

  if (nowMs - gLastSampleMs >= kSampleWindowMs) {
    const uint32_t windowMs = nowMs - gLastSampleMs;
    gLastSampleMs = nowMs;
    if (gEngine.tick(nowMs, takeSample(nowMs, windowMs))) gSnapshotDirty = true;
    applyOutputs();
    static uint32_t loggedRunId = 0;
    const auto& s = gEngine.snapshot();
    if (s.state == dyno::State::Done && s.runId != loggedRunId) {
      loggedRunId = s.runId;
      Serial.printf("DONE run=%lu unl=%u/%umA mid=%u hvy=%u coast=%ums vib=%u spread=%u jit=%u Ke=%.1f\n",
                    static_cast<unsigned long>(s.runId), s.unloadedRpm, s.unloadedCurrentMa, s.loadedRpm,
                    s.heavyRpm, s.coastMs, s.steadyVibCg, s.pulseSpreadRpm, s.revJitterRpm,
                    s.magnetKeDeci / 10.0f);
    }
  }

  updateStatusLed(nowMs);
  pumpNotifications(nowMs);
  delay(2);
}
