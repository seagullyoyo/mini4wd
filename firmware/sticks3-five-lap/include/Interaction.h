#pragma once
#include "RaceTimer.h"

// Show each press immediately. Commit on release, or replace the tentative
// lap with an early finish after a hold. Only committed state leaves the device.
class RaceButton {
 public:
  static constexpr uint32_t HoldTime = 900;
  bool pending = false;
  uint32_t pressedAt = 0, appliedRevision = 0;
  RaceTimer before;
  void cancel() { pending = false; }
  bool matches(const RaceTimer& race) const {
    return race.raceId == before.raceId && race.revision == appliedRevision;
  }
  bool press(RaceTimer& race, uint32_t now) {
    if (pending || race.state == RaceTimer::Finished) return false;
    before = race; pressedAt = now;
    bool changed = race.state == RaceTimer::Idle ? race.start(now) : race.lap(now);
    pending = changed; appliedRevision = race.revision;
    return changed;
  }
  bool flush(RaceTimer& race) {
    bool commit = pending && matches(race); pending = false; return commit;
  }
  bool tick(RaceTimer& race, uint32_t now) {
    if (!pending) return false;
    if (!matches(race)) { cancel(); return false; }
    if (now - pressedAt < HoldTime) return false;
    if (before.state == RaceTimer::Running) {
      race = before;
      race.revision = appliedRevision; // Keep revisions increasing on rollback.
      race.finish(pressedAt);
    }
    pending = false; return true;
  }
  bool release(RaceTimer& race, uint32_t now) {
    if (tick(race, now)) return true;
    return flush(race);
  }
  const RaceTimer& committed(const RaceTimer& race) const {
    return pending && matches(race) ? before : race;
  }
};

struct ScreenPolicy {
  static constexpr uint32_t DimAfter = 10000, OffAfter = 30000;
  static constexpr uint32_t ExtendedDimAfter = 20000, ExtendedOffAfter = 60000;
  bool off = false, dim = false;
  uint32_t activityAt = 0;
  void wake(uint32_t now) { off = dim = false; activityAt = now; }
  void toggle(uint32_t now) { if (off) wake(now); else { off = true; dim = false; } }
  void tick(uint32_t now, bool running, bool extendedTimeout = false) {
    if (off) return; // Manual off remains off even while racing.
    if (running) { dim = false; activityAt = now; return; }
    uint32_t dimLimit = extendedTimeout ? ExtendedDimAfter : DimAfter;
    uint32_t offLimit = extendedTimeout ? ExtendedOffAfter : OffAfter;
    dim = now - activityAt >= dimLimit;
    if (now - activityAt >= offLimit) { off = true; dim = false; }
  }
};

struct PowerGesture {
  enum Action { None, Toggle, Shutdown };
  static constexpr uint32_t HoldTime = 1200;
  static constexpr uint32_t MinToggleTime = 40;
  bool armed = false, down = false;
  uint32_t pressedAt = 0, lastReleasedAt = 0;
  void beginWakePress(uint32_t now) {
    armed = true;
    down = true;
    pressedAt = now - MinToggleTime;
  }
  Action update(bool pressed, uint32_t now) {
    if (!armed) { if (!pressed) armed = true; return None; }
    if (pressed && !down) { down = true; pressedAt = now; }
    if (!pressed && down) {
      down = false;
      lastReleasedAt = now;
      uint32_t duration = now - pressedAt;
      if (duration >= HoldTime) return Shutdown;
      if (duration >= MinToggleTime) return Toggle;
    }
    return None;
  }
  bool readyToShutdown(uint32_t now) const { return down && now - pressedAt >= HoldTime; }
};

struct StandbyPolicy {
  // M5PM1 IRQ_STATUS3 (0x42): bit0 = power single-click, bit1 = WAKEUP (includes IMU/GPIO/VIN!), bit2 = power double-click.
  // Never include bit1 (0x02), otherwise BMI270 motion on PYG4_IMU_INT wakes the screen on any shake.
  static constexpr uint8_t PowerClickIrqMask = 0x05;
  static bool canEnter(bool screenOff, bool running, bool buttonAPending,
                       bool bleConnected, bool powerDown,
                       bool btnAReleased, bool btnBReleased) {
    return screenOff && !running && !buttonAPending && !bleConnected &&
           !powerDown && btnAReleased && btnBReleased;
  }
  static bool shouldWakeFromPowerPoll(bool powerPressed, uint8_t irq3, uint8_t irq3Baseline) {
    return powerPressed || ((irq3 & ~irq3Baseline) & PowerClickIrqMask) != 0;
  }
};

struct WakeSwallow {
  bool buttonA = false;
  bool buttonB = false;
  void arm(bool aPressed, bool bPressed) {
    buttonA = aPressed;
    buttonB = bPressed;
  }
  bool consumeA(bool releasedNow) {
    if (!buttonA) return false;
    if (releasedNow) buttonA = false;
    return true;
  }
  bool consumeB(bool releasedNow) {
    if (!buttonB) return false;
    if (releasedNow) buttonB = false;
    return true;
  }
};
