#include <Arduino.h>
#include <Wire.h>
#include <NimBLEDevice.h>
#include "dyno_core.h"

namespace {

// --- Hardware Pin Configuration (ESP32-S3) ---
constexpr int kOpticalPin = 4;    // ITR9608 DO (falling edge = slot blocked)
constexpr int kMotorSwPin = 5;    // AOD4184 MOSFET #1: motor power on/off
constexpr int kLoadSwPin = 6;     // AOD4184 MOSFET #2: 3.3ohm load on/off
constexpr int kI2cSdaPin = 8;     // INA226 SDA
constexpr int kI2cSclPin = 9;     // INA226 SCL
constexpr int kButtonPin = 0;     // Built-in BOOT button (active low)

constexpr uint8_t kPulsesPerRev = 1;       // 1 slot/blade per revolution
constexpr uint32_t kMinPulseUs = 200;      // Glitch filter (>300,000 RPM rejected)
constexpr uint32_t kSampleWindowMs = 100;  // 10 Hz sampling & BLE telemetry

// INA226 constants (10 mOhm / R010 shunt resistor)
constexpr uint8_t kIna226Addr = 0x40;
constexpr float kShuntOhms = 0.010f; // Change to 0.020f if using R020 module

// BLE UUIDs (dedicated to MINI4WD Motor Dyno)
constexpr const char* kServiceUuid = "8d53dc2d-1db7-4cd3-868b-8a527460aa84";
constexpr const char* kTxUuid = "8d53dc2e-1db7-4cd3-868b-8a527460aa84";
constexpr const char* kRxUuid = "8d53dc2f-1db7-4cd3-868b-8a527460aa84";

volatile uint32_t gPulseCount = 0;
volatile uint32_t gLastPulseUs = 0;

void IRAM_ATTR onOpticalPulse() {
  const uint32_t nowUs = micros();
  if (nowUs - gLastPulseUs >= kMinPulseUs) {
    gPulseCount = gPulseCount + 1;
    gLastPulseUs = nowUs;
  }
}

class Ina226Driver {
 public:
  bool begin() {
    Wire.begin(kI2cSdaPin, kI2cSclPin, 400000);
    // Config: 16 averages, 1.1ms conversion time, continuous shunt & bus
    ok_ = writeReg(0x00, 0x4527);
    return ok_;
  }

  bool ok() const { return ok_; }

  bool read(uint16_t& voltageMv, uint16_t& currentMa) {
    if (!ok_) return false;
    uint16_t busRaw = 0, shuntRaw = 0;
    if (!readReg(0x02, busRaw) || !readReg(0x01, shuntRaw)) {
      ok_ = false;
      return false;
    }
    // Bus voltage LSB = 1.25 mV
    voltageMv = static_cast<uint16_t>(busRaw * 1.25f + 0.5f);
    // Shunt voltage signed, LSB = 2.5 uV -> I(mA) = (shunt * 0.0025 mV) / R(ohm)
    int16_t shuntSigned = static_cast<int16_t>(shuntRaw);
    float ma = (shuntSigned * 0.0025f) / kShuntOhms;
    if (ma < 0.0f) ma = -ma;
    currentMa = ma > 65535.0f ? 65535u : static_cast<uint16_t>(ma + 0.5f);
    return true;
  }

 private:
  bool writeReg(uint8_t reg, uint16_t value) {
    Wire.beginTransmission(kIna226Addr);
    Wire.write(reg);
    Wire.write(static_cast<uint8_t>(value >> 8));
    Wire.write(static_cast<uint8_t>(value & 0xFF));
    return Wire.endTransmission() == 0;
  }

  bool readReg(uint8_t reg, uint16_t& value) {
    Wire.beginTransmission(kIna226Addr);
    Wire.write(reg);
    if (Wire.endTransmission(false) != 0) return false;
    if (Wire.requestFrom(kIna226Addr, static_cast<uint8_t>(2)) != 2) return false;
    value = (static_cast<uint16_t>(Wire.read()) << 8) | Wire.read();
    return true;
  }

  bool ok_ = false;
};

dyno::DynoEngine gEngine;
Ina226Driver gIna;
NimBLECharacteristic* gTxChar = nullptr;
bool gClientConnected = false;
uint8_t gFrameSeq = 0;
uint32_t gLastSampleMs = 0;
bool gPrevBtn = true;
uint32_t gBtnDebounceMs = 0;

void applyOutputs() {
  digitalWrite(kLoadSwPin, gEngine.loadActive() ? HIGH : LOW);
  digitalWrite(kMotorSwPin, gEngine.motorActive() ? HIGH : LOW);
}

void notifySnapshot() {
  if (!gClientConnected || gTxChar == nullptr) return;
  uint8_t pkt0[20], pkt1[20];
  dyno::encodePackets(gEngine.snapshot(), ++gFrameSeq, pkt0, pkt1);
  gTxChar->setValue(pkt0, sizeof(pkt0));
  gTxChar->notify();
  delay(6);
  gTxChar->setValue(pkt1, sizeof(pkt1));
  gTxChar->notify();
}

class ServerCallbacks : public NimBLEServerCallbacks {
  void onConnect(NimBLEServer*, NimBLEConnInfo&) override {
    gClientConnected = true;
  }
  void onDisconnect(NimBLEServer*, NimBLEConnInfo&, int) override {
    gClientConnected = false;
    // Safety: never leave motor spinning unattended if BLE drops mid-run?
    // Keep auto-6s timeout running so standalone/BLE both finish safely.
    NimBLEDevice::startAdvertising();
  }
};

class RxCallbacks : public NimBLECharacteristicCallbacks {
  void onWrite(NimBLECharacteristic* chr, NimBLEConnInfo&) override {
    std::string val = chr->getValue();
    if (gEngine.handleCommand(reinterpret_cast<const uint8_t*>(val.data()), val.size(), millis())) {
      applyOutputs();
      notifySnapshot();
    }
  }
};

void setupBle() {
  uint64_t mac = ESP.getEfuseMac();
  char name[24];
  snprintf(name, sizeof(name), "Mini4WD-Dyno-%04X", static_cast<uint16_t>(mac & 0xFFFFu));
  NimBLEDevice::init(name);
  NimBLEDevice::setPower(ESP_PWR_LVL_P3);

  auto* server = NimBLEDevice::createServer();
  server->setCallbacks(new ServerCallbacks());
  auto* service = server->createService(kServiceUuid);
  gTxChar = service->createCharacteristic(kTxUuid, NIMBLE_PROPERTY::NOTIFY);
  auto* rxChar = service->createCharacteristic(kRxUuid, NIMBLE_PROPERTY::WRITE);
  rxChar->setCallbacks(new RxCallbacks());
  service->start();

  auto* adv = NimBLEDevice::getAdvertising();
  adv->addServiceUUID(kServiceUuid);
  adv->setName(name);
  adv->start();
  Serial.printf("BLE advertising as %s\n", name);
}

} // namespace

void setup() {
  Serial.begin(115200);
  pinMode(kMotorSwPin, OUTPUT);
  pinMode(kLoadSwPin, OUTPUT);
  digitalWrite(kMotorSwPin, LOW);
  digitalWrite(kLoadSwPin, LOW);

  pinMode(kOpticalPin, INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(kOpticalPin), onOpticalPulse, FALLING);
  pinMode(kButtonPin, INPUT_PULLUP);

  bool inaOk = gIna.begin();
  Serial.printf("INA226: %s\n", inaOk ? "OK" : "not detected");
  setupBle();
  gLastSampleMs = millis();
}

void loop() {
  const uint32_t nowMs = millis();

  // Hardware BOOT button: press to start or emergency-stop
  bool btn = digitalRead(kButtonPin);
  if (gPrevBtn && !btn && (nowMs - gBtnDebounceMs > 250)) {
    gBtnDebounceMs = nowMs;
    if (gEngine.motorActive()) gEngine.stop();
    else gEngine.start(nowMs);
    applyOutputs();
    notifySnapshot();
  }
  gPrevBtn = btn;

  if (nowMs - gLastSampleMs >= kSampleWindowMs) {
    const uint32_t dt = nowMs - gLastSampleMs;
    gLastSampleMs = nowMs;

    noInterrupts();
    const uint32_t pulses = gPulseCount;
    gPulseCount = 0;
    interrupts();

    dyno::Sample sample{};
    sample.rpm = dyno::computeRpm(pulses, dt, kPulsesPerRev);
    sample.inaOk = gIna.read(sample.voltageMv, sample.currentMa);

    const bool changed = gEngine.tick(nowMs, sample);
    applyOutputs();
    if (changed) {
      notifySnapshot();
      const auto& s = gEngine.snapshot();
      if (s.state == dyno::State::Done) {
        Serial.printf("DONE: unloaded=%u RPM (%.2fA), loaded=%u RPM (%.2fA), V=%.2fV\n",
                      s.unloadedRpm, s.unloadedCurrentMa / 1000.0f,
                      s.loadedRpm, s.loadedCurrentMa / 1000.0f,
                      s.voltageMv / 1000.0f);
      }
    }
  }
  delay(2);
}
