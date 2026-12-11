#include <Arduino.h>
#include <M5Unified.h>
#include <NimBLEDevice.h>
#include <Preferences.h>
#include <atomic>
#include <driver/gpio.h>
#include <esp_sleep.h>
#include <freertos/FreeRTOS.h>
#include <freertos/queue.h>
#include "RaceTimer.h"
#include "Interaction.h"
#include "HistoryStore.h"


static const char* SERVICE = "8d53dc1d-1db7-4cd3-868b-8a527460aa84";
static const char* BLE_TX_UUID = "8d53dc1e-1db7-4cd3-868b-8a527460aa84";
static const char* BLE_RX_UUID = "8d53dc1f-1db7-4cd3-868b-8a527460aa84";
static constexpr gpio_num_t BTN_A_PIN = GPIO_NUM_11;
static constexpr gpio_num_t BTN_B_PIN = GPIO_NUM_12;
static constexpr uint64_t STANDBY_POLL_US = 600000ULL;
static constexpr uint32_t AUTO_POWEROFF_MS = 15UL * 60UL * 1000UL;
static constexpr uint32_t POWER_RELEASE_GUARD_MS = 900UL;
static constexpr uint8_t ACTIVE_BRIGHTNESS = 60;
static constexpr uint8_t DIM_BRIGHTNESS = 12;
static RaceTimer race;
static Preferences prefs;
static HistoryStore history;
static bool historyError = false;
static uint8_t historyPayload[128];
static uint8_t historyPart = 8, historyFrame = 0;
static uint32_t historyLastPart = 0;
static NimBLECharacteristic* tx = nullptr;
static bool bleActive = false;
static std::atomic<bool> connected(false), requestSnapshot(false);
static QueueHandle_t commands;
static uint32_t lastCommand = 0;
static uint8_t resultCode = 0;
static char deviceName[24];
static bool dirty = true;
static RaceButton buttonA;
static ScreenPolicy screen;
static PowerGesture powerGesture;
static WakeSwallow wakeSwallow;
static bool powerKeyConfigured = false, screenDirty = true;
static bool appliedScreenOff = false;
static uint8_t appliedBrightness = ACTIVE_BRIGHTNESS;
static const char* lastWakeReason = "boot";

static void applyScreen() {
  uint8_t brightness = screen.off ? 0 : screen.dim ? DIM_BRIGHTNESS : ACTIVE_BRIGHTNESS;
  if (screen.off != appliedScreenOff) {
    if (screen.off) { M5.Display.setBrightness(0); M5.Display.sleep(); M5.Display.waitDisplay(); }
    else { M5.Display.wakeup(); screenDirty = true; }
    appliedScreenOff = screen.off;
  }
  if (brightness != appliedBrightness) {
    M5.Display.setBrightness(brightness); appliedBrightness = brightness;
  }
}
static void wakeScreen(uint32_t now) { screen.wake(now); applyScreen(); screenDirty = true; }

// Official M5PM1 register map: BTN_CFG1 0x49, BTN_CFG2 0x4A,
// BTN_STATUS 0x48. Preserve unrelated bits and verify writes.
static void configurePowerKey() {
  auto& pm = M5.Power.M5pm1;
  uint8_t original1 = 0, original2 = 0, check1 = 0, check2 = 0;
  if (!pm.readRegister(0x49, &original1, 1) || !pm.readRegister(0x4A, &original2, 1)) return;
  // Disable click reset and double-click off. Keep download mode unlocked,
  // with its hardware hold threshold at 4 seconds for recovery.
  uint8_t config1 = (original1 & ~0x99) | 0x19;
  uint8_t config2 = original2 | 0x01;
  powerKeyConfigured = pm.writeRegister8(0x49, config1) && pm.writeRegister8(0x4A, config2)
      && pm.readRegister(0x49, &check1, 1) && pm.readRegister(0x4A, &check2, 1)
      && check1 == config1 && check2 == config2;
  if (!powerKeyConfigured) {
    pm.writeRegister8(0x49, original1); pm.writeRegister8(0x4A, original2);
  }
  Serial.printf("Power key remap: %s cfg=%02X/%02X\n", powerKeyConfigured ? "OK" : "FAILED", check1, check2);
}
struct Command { uint8_t bytes[16]; uint32_t receivedAt; };
static uint32_t read32(const uint8_t* p) { return uint32_t(p[0]) | uint32_t(p[1]) << 8 | uint32_t(p[2]) << 16 | uint32_t(p[3]) << 24; }
static void write32(uint8_t* p, uint32_t v) { for (int i = 0; i < 4; ++i) p[i] = (v >> (8 * i)) & 255; }

class ServerCallbacks : public NimBLEServerCallbacks {
  void onConnect(NimBLEServer*, NimBLEConnInfo&) override { connected = true; requestSnapshot = true; }
  void onDisconnect(NimBLEServer*, NimBLEConnInfo&, int) override {
    connected = false;
    if (bleActive) NimBLEDevice::startAdvertising();
  }
} serverCallbacks;
class RxCallbacks : public NimBLECharacteristicCallbacks {
  void onWrite(NimBLECharacteristic* characteristic, NimBLEConnInfo&) override {
    auto value = characteristic->getValue();
    if (value.size() != 16 || uint8_t(value[0]) != 0x35 || uint8_t(value[1]) != 1) return;
    Command command;
    memcpy(command.bytes, value.data(), 16);
    command.receivedAt = millis();
    xQueueSend(commands, &command, 0); // Callback never mutates the timer or writes flash.
  }
} rxCallbacks;

static bool persist() {
  if (buttonA.pending) return true; // Tentative UI must not enter durable history.
  if (race.state == RaceTimer::Finished) {
    if (prefs.putBytes("finished", &race, sizeof(race)) != sizeof(race)) { historyError = true; return false; }
    if (prefs.getUInt("acknowledged", 0) == race.raceId) return true;
    bool ok = history.save(race); historyError = !ok; return ok;
  }
  if (prefs.isKey("finished")) prefs.remove("finished");
  return true;
}
static void changed() { dirty = true; screenDirty = true; persist(); }
static bool resetRace() {
  if (race.state == RaceTimer::Finished && !persist()) return false;
  uint32_t next = prefs.getUInt("sequence", 0) + 1;
  if (!next || prefs.putUInt("sequence", next) != sizeof(next)) { historyError = true; return false; }
  race.reset(next); changed(); return true;
}
static bool canStart() { return history.ready && !historyError && history.count < HistoryStore::Capacity; }
static void initializeHistory() {
  history.begin(ESP.getEfuseMac());
  historyError = !history.ready;
  Serial.printf("History storage: %s records=%u\n", history.ready?"OK":"FAILED", history.count);
}
static void applyCommand(const Command& command) {
  const uint8_t* b = command.bytes;
  uint8_t op = b[2];
  lastCommand = read32(b + 12); resultCode = 0;
  if (op == 0) { dirty = true; return; }
  if (op == 5) {
    history.next(historyPayload);
    // Transport metadata is outside the record CRC: restore zeroes before validating.
    historyPayload[38] = history.count & 255; historyPayload[39] = history.count >> 8;
    write32(historyPayload + 40, lastCommand);
    historyPart = 0; ++historyFrame; dirty = true; return;
  }
  if (op == 6) {
    uint32_t id = read32(b + 4), crc = read32(b + 8);
    // Mark the displayed result before deletion so reboot cannot resurrect it.
    bool ok = true;
    if (race.state == RaceTimer::Finished && id == race.raceId) {
      uint8_t stored[128];
      ok = history.read(id,stored) && read32(stored+124)==crc;
      if (!history.contains(id) && prefs.getUInt("acknowledged",0)==id) ok=true;
      if(ok)ok=prefs.putUInt("acknowledged",id)==sizeof(id);
    }
    if(!ok || !history.acknowledge(id,crc)) resultCode=2;
    dirty=true;screenDirty=true;return;
  }
  if (buttonA.pending) { resultCode=2; dirty=true; return; }
  if (read32(b + 4) != race.raceId || read32(b + 8) != race.revision) resultCode = 1;
  else {
    buttonA.cancel();
    bool ok = false;
    if (op == 1) ok = canStart() && race.start(command.receivedAt);
    if (op == 2) ok = race.lap(command.receivedAt);
    if (op == 3) ok = race.finish(command.receivedAt);
    if (op == 4) ok = resetRace();
    if (!ok) resultCode = 2;
    else { changed(); wakeScreen(millis()); }
  }
  dirty = true;
}

// Three <=20-byte notifications, immutable during transmission; no MTU negotiation needed.
static void sendSnapshot(uint32_t now) {
  static uint8_t bytes[40], frame = 0, part = 3;
  static uint32_t lastFrameAt = 0, lastPartAt = 0;
  if (!connected || !bleActive || !tx) { part = 3; historyPart = 8; return; }
  if (historyPart < 8) {
    if(now-historyLastPart>=12) {
      uint8_t packet[20]={0x36,1,historyFrame,historyPart};
      memcpy(packet+4,historyPayload+historyPart*16,16);tx->setValue(packet,20);tx->notify();
      ++historyPart;historyLastPart=now;
    }
    return;
  }
  if (requestSnapshot.exchange(false)) dirty = true;
  if (part == 3 && (dirty || now - lastFrameAt >= 1000)) {
    memset(bytes, 0, sizeof(bytes));
    const RaceTimer& stable = buttonA.committed(race);
    bytes[0] = stable.state; bytes[1] = stable.count;
    bytes[2] = constrain(M5.Power.getBatteryLevel(), 0, 100); bytes[3] = resultCode;
    write32(bytes + 4, stable.raceId); write32(bytes + 8, stable.revision);
    write32(bytes + 12, stable.elapsed(now));
    for (int i = 0; i < 5; ++i) write32(bytes + 16 + i * 4, stable.laps[i]);
    write32(bytes + 36, lastCommand);
    part = 0; ++frame; dirty = false; lastFrameAt = now;
  }
  if (part < 3 && now - lastPartAt >= 12) {
    uint8_t packet[20] = {0x35, 1, frame, part};
    const size_t n = part == 2 ? 8 : 16;
    memcpy(packet + 4, bytes + part * 16, n);
    tx->setValue(packet, n + 4); tx->notify();
    ++part; lastPartAt = now;
  }
}

static void formatClock(char* output, size_t size, uint32_t milliseconds) {
  uint32_t tenths = milliseconds / 100;
  snprintf(output, size, "%02lu:%02lu.%lu", (unsigned long)(tenths / 600),
           (unsigned long)(tenths / 10 % 60), (unsigned long)(tenths % 10));
}

static void draw(uint32_t now) {
  static M5Canvas canvas(&M5.Display);
  static bool initialized = false;
  static uint32_t lastDraw = 0, lastBatteryRead = 0;
  static int battery = 0;
  static bool previousConnection = false, previousBleActive = false, previousShutdownHint = false;
  bool shutdownHint = powerGesture.readyToShutdown(now);
  if (previousConnection != connected.load() || previousBleActive != bleActive || previousShutdownHint != shutdownHint) screenDirty = true;
  previousConnection = connected.load(); previousBleActive = bleActive; previousShutdownHint = shutdownHint;
  if (screen.off) return;
  if (now - lastDraw < (race.state == RaceTimer::Running ? 100u : 1000u) && !screenDirty) return;
  screenDirty = false;
  lastDraw = now;
  if (!initialized) {
    canvas.createSprite(240, 135); initialized = true;
    battery = constrain(M5.Power.getBatteryLevel(), 0, 100);
  }
  if (now - lastBatteryRead >= 5000) {
    battery = constrain(M5.Power.getBatteryLevel(), 0, 100); lastBatteryRead = now;
  }
  const uint16_t bg = 0x08A3, white = 0xEFB9, muted = 0x6C10, bleOffColor = 0x2965;
  const uint16_t accent = 0x7ED9, bestColor = 0xBFAF, advColor = 0xFD60, card = 0x1125;
  uint32_t completed = 0, best = UINT32_MAX;
  for (uint8_t i = 0; i < race.count; ++i) { completed += race.laps[i]; best = min(best, race.laps[i]); }
  const uint32_t elapsed = race.elapsed(now);
  char text[64];
  canvas.fillScreen(bg); canvas.setTextSize(1); canvas.setFont(&fonts::efontCN_12);
  canvas.setTextDatum(TL_DATUM); canvas.setTextColor(muted);
  if (race.state == RaceTimer::Running) snprintf(text, sizeof(text), "计时中  ·  第 %u/5 圈", race.count + 1);
  else if (race.state == RaceTimer::Finished) {
    if (connected) snprintf(text, sizeof(text), "蓝牙已连 · B清零");
    else if (bleActive) snprintf(text, sizeof(text), "蓝牙广播 · B清零");
    else snprintf(text, sizeof(text), "%s · 长按B蓝牙", race.count == 5 ? "五圈完成" : "提前结束");
  } else snprintf(text, sizeof(text), "待同步 %u 条", history.count);
  canvas.drawString(text, 6, 2);

  uint16_t bleColor = connected ? accent : bleActive ? advColor : bleOffColor;
  canvas.drawLine(193, 2, 193, 13, bleColor);
  canvas.drawLine(193, 2, 198, 6, bleColor); canvas.drawLine(198, 6, 188, 12, bleColor);
  canvas.drawLine(193, 13, 198, 9, bleColor); canvas.drawLine(198, 9, 188, 3, bleColor);
  canvas.drawRoundRect(210, 3, 22, 10, 2, battery < 20 ? 0xFBA8 : muted);
  canvas.fillRect(232, 6, 2, 4, muted);
  canvas.fillRect(212, 5, 18 * battery / 100, 6, battery < 20 ? 0xFBA8 : accent);

  // The total is secondary; five large lap cards own most of the screen.
  canvas.setTextColor(muted); canvas.drawString("总用时", 6, 25);
  formatClock(text, sizeof(text), elapsed);
  canvas.setFont(&fonts::Font4); canvas.setTextSize(1.1f); canvas.setTextDatum(TR_DATUM);
  canvas.setTextColor(race.state == RaceTimer::Idle ? muted : white);
  canvas.drawString(text, 234, 16); canvas.setTextSize(1);

  for (uint8_t i = 0; i < 5; ++i) {
    int x = 4 + (i % 3) * 79, y = 48 + (i / 3) * 44;
    bool done = i < race.count;
    bool active = race.state == RaceTimer::Running && i == race.count;
    bool fastest = done && race.laps[i] == best;
    canvas.fillRoundRect(x, y, 74, 40, 4, card);
    if (active) canvas.drawRoundRect(x, y, 74, 40, 4, accent);
    canvas.setFont(&fonts::efontCN_10); canvas.setTextDatum(TC_DATUM);
    canvas.setTextColor(active ? accent : muted);
    snprintf(text, sizeof(text), "第%u圈 / 秒", i + 1);
    canvas.drawString(text, x + 37, y + 1);
    canvas.setFont(&fonts::Font4);
    canvas.setTextColor(active ? accent : fastest ? bestColor : done ? white : muted);
    if (done || active) snprintf(text, sizeof(text), "%.1f", ((done ? race.laps[i] : elapsed - completed) / 100) / 10.0);
    else snprintf(text, sizeof(text), "--");
    int width = canvas.textWidth(text);
    if (width > 66) canvas.setTextSize(66.0f / width);
    canvas.drawString(text, x + 37, y + 12); canvas.setTextSize(1);
  }
  // Sixth grid slot holds only the information relevant to the current state.
  canvas.setFont(&fonts::efontCN_12); canvas.setTextDatum(TC_DATUM); canvas.setTextColor(muted);
  if (race.state == RaceTimer::Finished && race.count) {
    snprintf(text, sizeof(text), "最快 %.1f", (best / 100) / 10.0);
    canvas.setTextColor(bestColor); canvas.drawString(text, 199, 98);
    snprintf(text, sizeof(text), "均圈 %.1f", (completed / race.count / 100) / 10.0);
    canvas.setTextColor(muted); canvas.drawString(text, 199, 117);
  } else if (race.state == RaceTimer::Running) {
    canvas.drawString("A 记圈", 199, 98); canvas.drawString("长按A结束", 199, 117);
  } else if (race.state == RaceTimer::Idle) {
    canvas.setTextColor(accent); canvas.drawString("A 开始", 199, 98);
    canvas.setTextColor(connected ? accent : bleActive ? advColor : muted);
    snprintf(text, sizeof(text), connected ? "蓝牙已连接" : bleActive ? "蓝牙广播中" : "长按B开蓝牙");
    canvas.drawString(text, 199, 117);
  } else {
    canvas.drawString("未完成圈数", 199, 98); canvas.drawString("B 清零", 199, 117);
  }
  if (historyError || history.count >= HistoryStore::Capacity) {
    canvas.fillRect(0,0,186,15,bg);canvas.setFont(&fonts::efontCN_12);
    canvas.setTextDatum(TL_DATUM);canvas.setTextColor(0xFBA8);
    canvas.drawString(historyError ? "存储失败，请勿清零" : "缓存已满，请先同步",3,1);
  }
  if (shutdownHint) {
    canvas.fillRoundRect(8, 46, 224, 43, 5, bg);
    canvas.drawRoundRect(8, 46, 224, 43, 5, accent);
    canvas.setFont(&fonts::efontCN_16); canvas.setTextDatum(MC_DATUM);
    canvas.setTextColor(white); canvas.drawString("松开电源键关机", 120, 67);
  } else if (!powerKeyConfigured && !historyError && history.count < HistoryStore::Capacity) {
    canvas.fillRect(0, 0, 186, 15, bg); canvas.setFont(&fonts::efontCN_12);
    canvas.setTextDatum(TL_DATUM); canvas.setTextColor(0xFBA8);
    canvas.drawString("电源键配置失败", 3, 1);
  }
  canvas.pushSprite(0, 0);
}

static bool readPm1Reg(uint8_t reg, uint8_t* value) {
  auto& pm = M5.Power.M5pm1;
  return pm.readRegister(reg, value, 1) || pm.readRegister(reg, value, 1);
}

// Put StickS3's unused BMI270 IMU and ES8311 audio codec into deep power-down
// and mask M5PM1 GPIO/system IRQs so neither leaks current nor wakes standby.
static void suspendPeripheralsAndMaskPm1Irq() {
  for (uint8_t addr : {uint8_t(0x68), uint8_t(0x69)}) {
    uint8_t chipId = 0;
    if (M5.In_I2C.readRegister(addr, 0x00, &chipId, 1, 100000) && chipId == 0x24) {
      M5.In_I2C.writeRegister8(addr, 0x7E, 0xB6, 100000); // SOFT_RESET
      delay(3);
      M5.In_I2C.writeRegister8(addr, 0x53, 0x00, 100000); // INT1_IO_CTRL off
      M5.In_I2C.writeRegister8(addr, 0x54, 0x00, 100000); // INT2_IO_CTRL off
      M5.In_I2C.writeRegister8(addr, 0x7D, 0x00, 100000); // PWR_CTRL: all sensors off
      M5.In_I2C.writeRegister8(addr, 0x7C, 0x03, 100000); // PWR_CONF: adv_power_save
      break;
    }
  }
  uint8_t esReg = 0;
  if (M5.In_I2C.readRegister(0x18, 0x00, &esReg, 1, 100000)) {
    M5.In_I2C.writeRegister8(0x18, 0x0D, 0xFC, 100000); // ES8311 analog power-down
    M5.In_I2C.writeRegister8(0x18, 0x0E, 0x6A, 100000); // PGA & ADC modulator power-down
    M5.In_I2C.writeRegister8(0x18, 0x12, 0x02, 100000); // DAC power-down
    M5.In_I2C.writeRegister8(0x18, 0x00, 0x00, 100000); // CSM power-down
  }
  auto& pm = M5.Power.M5pm1;
  pm.setGPIOIRQMaskBits(0x1F);
  pm.setSystemIRQMaskBits(0x3F);
  pm.clearWakeSource();
  pm.clearIRQStatus();
}

// Require a stable 12 ms low level so mechanical shock / contact chatter cannot wake the screen.
static void sampleStableButtons(bool* aPressed, bool* bPressed) {
  bool a = gpio_get_level(BTN_A_PIN) == 0;
  bool b = gpio_get_level(BTN_B_PIN) == 0;
  if (!a && !b) { *aPressed = false; *bPressed = false; return; }
  delay(6);
  a = a && (gpio_get_level(BTN_A_PIN) == 0);
  b = b && (gpio_get_level(BTN_B_PIN) == 0);
  if (!a && !b) { *aPressed = false; *bPressed = false; return; }
  delay(6);
  *aPressed = a && (gpio_get_level(BTN_A_PIN) == 0);
  *bPressed = b && (gpio_get_level(BTN_B_PIN) == 0);
}

static void startBle() {
  if (bleActive) return;
  connected = false;
  requestSnapshot = false;
  if (!NimBLEDevice::init(deviceName)) {
    Serial.println("BLE init failed");
    return;
  }
  NimBLEDevice::setPower(3); // +3 dBm: reliable phone sync range with less RF heat than +9 dBm default.
  auto server = NimBLEDevice::createServer();
  server->setCallbacks(&serverCallbacks);
  auto service = server->createService(SERVICE);
  tx = service->createCharacteristic(BLE_TX_UUID, NIMBLE_PROPERTY::NOTIFY);
  auto rx = service->createCharacteristic(BLE_RX_UUID, NIMBLE_PROPERTY::WRITE);
  rx->setCallbacks(&rxCallbacks);
  service->start();
  auto advertising = NimBLEDevice::getAdvertising();
  advertising->addServiceUUID(SERVICE);
  advertising->enableScanResponse(true);
  advertising->setName(deviceName);
  advertising->setMinInterval(160); // 100 ms
  advertising->setMaxInterval(240); // 150 ms
  advertising->start();
  bleActive = true;
  dirty = true;
}

static void forceStopBle() {
  if (!bleActive) return;
  bleActive = false;
  connected = false;
  requestSnapshot = false;
  if (auto advertising = NimBLEDevice::getAdvertising()) advertising->stop();
  NimBLEDevice::deinit(true);
  tx = nullptr;
  xQueueReset(commands);
  screenDirty = true;
  delay(10);
}

static bool tryStopBle() {
  if (!bleActive) return true;
  if (auto advertising = NimBLEDevice::getAdvertising()) advertising->stop();
  delay(5);
  if (connected.load()) {
    if (auto advertising = NimBLEDevice::getAdvertising()) advertising->start();
    return false;
  }
  bleActive = false;
  NimBLEDevice::deinit(true);
  tx = nullptr;
  requestSnapshot = false;
  xQueueReset(commands);
  screenDirty = true;
  delay(10); // Allow FreeRTOS idle task to reclaim the stopped nimble_host task before light sleep.
  return true;
}

void setup() {
  setCpuFrequencyMhz(80); // 80 MHz keeps APB at 80 MHz (BLE & SPI safe) while cutting active CPU heat.
  auto cfg = M5.config();
  cfg.internal_mic = false;
  cfg.internal_spk = false;
  cfg.internal_imu = false;
  cfg.output_power = false; // Keep M5PM1 5V Grove boost off when unused.
  cfg.led_brightness = 0;
  cfg.pmic_button = false;  // Poll M5PM1 directly so M5.update() neither burns I2C nor races on 0x42.
  M5.begin(cfg);
  // M5Unified configures StickS3 BtnA/BtnB as plain floating inputs (disabling internal pull-ups).
  // Reinforce internal pull-ups across active and light-sleep states to prevent noise/shake glitches.
  pinMode(BTN_A_PIN, INPUT_PULLUP);
  pinMode(BTN_B_PIN, INPUT_PULLUP);
  gpio_pulldown_dis(BTN_A_PIN);
  gpio_pulldown_dis(BTN_B_PIN);
  gpio_pullup_en(BTN_A_PIN);
  gpio_pullup_en(BTN_B_PIN);
  M5.Display.setRotation(1);
  M5.Display.setBrightness(ACTIVE_BRIGHTNESS);
  Serial.begin(115200);
  configurePowerKey();
  suspendPeripheralsAndMaskPm1Irq();
  screen.wake(millis());
  prefs.begin("five-lap", false);
  initializeHistory();
  race.reset(0);
  if (prefs.getBytesLength("finished") == sizeof(RaceTimer)) {
    RaceTimer saved;
    prefs.getBytes("finished", &saved, sizeof(saved));
    if (saved.state == RaceTimer::Finished && saved.count <= 5) race = saved;
  }
  if (race.raceId > prefs.getUInt("sequence", 0)) prefs.putUInt("sequence", race.raceId);
  if (race.state == RaceTimer::Finished) persist();
  else resetRace();
  snprintf(deviceName, sizeof(deviceName), "Mini4WD-S3-%06lX", (unsigned long)((ESP.getEfuseMac() >> 24) & 0xffffff));
  commands = xQueueCreate(8, sizeof(Command));
  // BLE starts OFF by default for ultra-low-power local timing; hold B (~0.5s) to toggle BLE when syncing.
  Serial.printf("Mini4WD five-lap v1.4.0: %s (%lu MHz, psram=%u)\n",
                deviceName, (unsigned long)getCpuFrequencyMhz(), psramFound() ? 1u : 0u);
}

static void shutdownDevice(uint32_t now) {
  buttonA.release(race, now); buttonA.cancel();
  // Power-off stops a live race as an early finish so its result survives reboot.
  race.finish(now); if(!persist()) { wakeScreen(now); return; }
  forceStopBle();
  screen.off = true; screen.dim = false; applyScreen();
  Serial.println("Powering off; completed result saved"); Serial.flush();
  if (!M5.Power.M5pm1.powerOff()) {
    wakeScreen(now); Serial.println("Power-off failed; device remains on");
  }
}

static void pollPowerKey(uint32_t now) {
  static uint32_t lastPoll = 0;
  if (!powerKeyConfigured || now - lastPoll < 20) return;
  lastPoll = now;
  uint8_t status = 0;
  if (!readPm1Reg(0x48, &status)) return;
  PowerGesture::Action action = powerGesture.update(status & 1, now);
  if (powerGesture.readyToShutdown(now) && screen.off) { lastWakeReason = "pwr_shutdown_hint"; wakeScreen(now); }
  if (action == PowerGesture::Toggle) {
    if (screen.off) lastWakeReason = "pwr_toggle";
    screen.toggle(now); applyScreen();
  }
  if (action == PowerGesture::Shutdown) shutdownDevice(now);
}

static void enterStandbySleep() {
  M5.Display.waitDisplay();
  if (!tryStopBle()) return;

  uint32_t sleepEnteredAt = millis();
  uint8_t irq3Baseline = 0;
  // M5PM1 latches SINGLE_CLICK (0x42 bit0) ~300-500ms AFTER releasing the power button.
  // Guard for 900ms after power-key release so turning the screen off never wakes itself right back up.
  bool postReleaseSettled = (sleepEnteredAt - powerGesture.lastReleasedAt) >= POWER_RELEASE_GUARD_MS;
  if (powerKeyConfigured) {
    M5.Power.M5pm1.clearWakeSource();
    M5.Power.M5pm1.clearButtonIRQStatus();
    if (postReleaseSettled) readPm1Reg(0x42, &irq3Baseline);
  }

  gpio_pullup_en(BTN_A_PIN);
  gpio_pullup_en(BTN_B_PIN);
  esp_sleep_pd_config(ESP_PD_DOMAIN_VDDSDIO, ESP_PD_OPTION_AUTO);
  gpio_wakeup_enable(BTN_A_PIN, GPIO_INTR_LOW_LEVEL);
  gpio_wakeup_enable(BTN_B_PIN, GPIO_INTR_LOW_LEVEL);
  esp_sleep_enable_gpio_wakeup();
  if (powerKeyConfigured) esp_sleep_enable_timer_wakeup(STANDBY_POLL_US);
  else esp_sleep_disable_wakeup_source(ESP_SLEEP_WAKEUP_TIMER);

  bool wokeByPowerPress = false;
  bool wokeByA = false;
  bool wokeByB = false;

  while (true) {
    sampleStableButtons(&wokeByA, &wokeByB);
    if (wokeByA || wokeByB) break;
    if (gpio_get_level(BTN_A_PIN) == 0 || gpio_get_level(BTN_B_PIN) == 0) {
      delay(5);
      continue;
    }

    esp_light_sleep_start();

    sampleStableButtons(&wokeByA, &wokeByB);
    if (wokeByA || wokeByB) break;

    uint32_t now = millis();
    if (powerKeyConfigured) {
      uint8_t btnStatus = 0, irq3 = 0;
      bool okStatus = readPm1Reg(0x48, &btnStatus);
      bool okIrq = readPm1Reg(0x42, &irq3);
      bool powerPressed = okStatus && ((btnStatus & 1) != 0);
      if (powerPressed) {
        delay(10);
        okStatus = readPm1Reg(0x48, &btnStatus);
        powerPressed = okStatus && ((btnStatus & 1) != 0);
      }

      if (!postReleaseSettled) {
        if (powerPressed) {
          wokeByPowerPress = true;
          M5.Power.M5pm1.clearWakeSource();
          M5.Power.M5pm1.clearButtonIRQStatus();
          break;
        }
        if ((now - powerGesture.lastReleasedAt) >= POWER_RELEASE_GUARD_MS) {
          M5.Power.M5pm1.clearWakeSource();
          M5.Power.M5pm1.clearButtonIRQStatus();
          irq3Baseline = 0;
          readPm1Reg(0x42, &irq3Baseline);
          postReleaseSettled = true;
        }
      } else if (StandbyPolicy::shouldWakeFromPowerPoll(powerPressed, okIrq ? irq3 : 0, irq3Baseline)) {
        wokeByPowerPress = powerPressed;
        M5.Power.M5pm1.clearWakeSource();
        M5.Power.M5pm1.clearButtonIRQStatus();
        break;
      } else if (okIrq && (irq3 & 0x02)) {
        M5.Power.M5pm1.clearWakeSource();
        M5.Power.M5pm1.clearButtonIRQStatus();
      }

      // Stage 2 Standby: after 15 minutes idle in Light Sleep, cut the 3.3V rail via M5PM1 (~20 uA shelf mode).
      if (!historyError && (now - sleepEnteredAt) >= AUTO_POWEROFF_MS && persist()) {
        esp_sleep_disable_wakeup_source(ESP_SLEEP_WAKEUP_TIMER);
        esp_sleep_disable_wakeup_source(ESP_SLEEP_WAKEUP_GPIO);
        gpio_wakeup_disable(BTN_A_PIN);
        gpio_wakeup_disable(BTN_B_PIN);
        M5.Power.M5pm1.powerOff();
        // If external USB VBUS keeps M5PM1 powered, re-arm Light Sleep and reset the 15-minute timer.
        sleepEnteredAt = now;
        gpio_wakeup_enable(BTN_A_PIN, GPIO_INTR_LOW_LEVEL);
        gpio_wakeup_enable(BTN_B_PIN, GPIO_INTR_LOW_LEVEL);
        esp_sleep_enable_gpio_wakeup();
        esp_sleep_enable_timer_wakeup(STANDBY_POLL_US);
      }
    }
  }

  esp_sleep_disable_wakeup_source(ESP_SLEEP_WAKEUP_TIMER);
  esp_sleep_disable_wakeup_source(ESP_SLEEP_WAKEUP_GPIO);
  gpio_wakeup_disable(BTN_A_PIN);
  gpio_wakeup_disable(BTN_B_PIN);

  uint32_t now = millis();
  if (wokeByPowerPress) {
    lastWakeReason = "pwr_hold";
    powerGesture.beginWakePress(now);
    return;
  }

  lastWakeReason = wokeByA ? "btnA" : wokeByB ? "btnB" : "pwr_click";
  wakeSwallow.arm(wokeByA, wokeByB);
  wakeScreen(now);
  draw(now);
}

void loop() {
  M5.update(); uint32_t now = millis();
  pollPowerKey(now);
  static bool ignoreARelease = false, ignoreBRelease = false;
  bool btnAReleased = M5.BtnA.isReleased() && gpio_get_level(BTN_A_PIN) == 1;
  bool btnBReleased = M5.BtnB.isReleased() && gpio_get_level(BTN_B_PIN) == 1;

  if (wakeSwallow.consumeA(btnAReleased)) {
    ignoreARelease = false;
  } else {
    if (M5.BtnA.wasPressed()) {
      // During a race, A records immediately while waking the screen.
      // In idle/finished, the first dark-screen press only wakes it.
      ignoreARelease = screen.off && race.state != RaceTimer::Running;
      if (screen.off) lastWakeReason = "btnA_dark";
      wakeScreen(now);
      if (!ignoreARelease && (race.state != RaceTimer::Idle || canStart()) && buttonA.press(race, now)) {
        // When starting a local race without an active phone connection, shut off BLE RF to save power.
        if (race.state == RaceTimer::Running && bleActive && !connected.load()) tryStopBle();
        changed();
      }
    }
    if (M5.BtnA.wasReleased()) {
      if (!ignoreARelease && buttonA.release(race, now)) changed();
      ignoreARelease = false;
    }
  }

  if (wakeSwallow.consumeB(btnBReleased)) {
    ignoreBRelease = false;
  } else {
    if (M5.BtnB.wasPressed()) {
      ignoreBRelease = screen.off;
      if (screen.off) lastWakeReason = "btnB_dark";
      wakeScreen(now);
      if (buttonA.release(race, now)) changed();
    }
    if (M5.BtnB.wasHold() && !ignoreBRelease && race.state != RaceTimer::Running && !buttonA.pending) {
      wakeScreen(now);
      if (bleActive) forceStopBle();
      else { startBle(); screenDirty = true; }
    }
    if (M5.BtnB.wasClicked()) {
      if (!ignoreBRelease) { wakeScreen(now); resetRace(); }
      ignoreBRelease = false;
    }
    if (M5.BtnB.wasReleasedAfterHold()) ignoreBRelease = false;
  }

  if (buttonA.tick(race, now)) changed();
  Command command;
  while (xQueueReceive(commands, &command, 0) == pdTRUE) applyCommand(command);
  screen.tick(millis(), race.state == RaceTimer::Running || buttonA.pending, bleActive);
  applyScreen();
  sendSnapshot(millis()); draw(millis());
  if (Serial.available() && Serial.read() == 'i') {
    Serial.printf("v1.4.0 cpu=%luMHz psram=%u power=%s screen=%s state=%u laps=%u elapsed=%lu BLE=%u/%u history=%u storage=%s wake=%s\n",
      (unsigned long)getCpuFrequencyMhz(), psramFound() ? 1u : 0u,
      powerKeyConfigured ? "OK" : "FAILED", screen.off ? "off" : screen.dim ? "dim" : "on",
      race.state, race.count, (unsigned long)race.elapsed(millis()),
      bleActive ? 1u : 0u, connected.load() ? 1u : 0u,
      history.count, history.ready ? "OK" : "FAILED", lastWakeReason);
  }
  if (StandbyPolicy::canEnter(screen.off, race.state == RaceTimer::Running, buttonA.pending,
                              connected.load(), powerGesture.down, btnAReleased, btnBReleased)) {
    enterStandbySleep();
    return;
  }
  delay((race.state == RaceTimer::Running || buttonA.pending) ? 2 : 10);
}
