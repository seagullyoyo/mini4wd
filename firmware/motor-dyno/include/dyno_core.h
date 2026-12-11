#pragma once

// Hardware-independent dyno state machine + BLE v3 snapshot encoding.
// Unified 2-step automated SOP (zero redundant motor work):
//   Step 1 (Unloaded, ~10.5s): 4x pulse start-stop consistency (0..2.25s, 4th pulse stays ON)
//                              -> seamless steady cruise (2.4..9.0s) -> single coast-down & BEMF (9.0..10.5s)
//   Step 2 (Loaded,    6.0s):  mid-load cornering (0..3.0s) -> heavy-load climb (3.0..6.0s)
// Firmware measures timing-critical physical quantities; utils/motor-analytics.js owns all scoring & physics.

#include <cstdint>
#include <cstring>

namespace dyno {

constexpr uint8_t kMagic = 0x44;       // 'D'
constexpr uint8_t kVersion = 3;        // Single repo-aligned BLE protocol version
constexpr size_t kSnapshotBytes = 64;  // 4 BLE packets x 16 payload bytes
constexpr size_t kPacketCount = kSnapshotBytes / 16;

// Unified Step 1: 3 x [450ms ON + 150ms OFF] + 4th 450ms peak continuing seamlessly to 9.0s, then coast.
constexpr uint8_t kPulseCycles = 4;
constexpr uint32_t kPulseOnMs = 450;
constexpr uint32_t kPulseCycleMs = 600;
constexpr uint32_t kPulseChopEndMs = (kPulseCycles - 1) * kPulseCycleMs;  // 1800ms
constexpr uint32_t kPulseWindowEndMs = kPulseChopEndMs + kPulseOnMs;      // 2250ms
constexpr uint32_t kUnloadedSettleMs = 2400;                              // Steady window starts at 2.4s
constexpr uint32_t kUnloadedDurationMs = 9000;                            // Power off into Coast at 9.0s
constexpr uint32_t kCoastMaxDurationMs = 2500;
constexpr uint16_t kCoastHighRpm = 25000;
constexpr uint16_t kCoastLowRpm = 5000;

// Step 2 (Loaded): 0..3s mid load, 3..6s heavy load (20kHz PWM into the 2030 generator).
constexpr uint32_t kLoadedTotalMs = 6000;
constexpr uint32_t kLoadedStageSwitchMs = 3000;
constexpr uint32_t kLoadedMidSettleMs = 500;
constexpr uint32_t kLoadedHeavySettleMs = 3400;
constexpr uint8_t kMidLoadPwmPct = 45;
constexpr uint8_t kHeavyLoadPwmPct = 85;

// Zero-current BEMF is trusted once winding flyback decays after MOS #1 opens.
constexpr uint32_t kBemfSettleMs = 25;
constexpr uint16_t kBemfMinRpm = 10000;

enum class State : uint8_t { Idle = 0, Unloaded = 1, Coast = 2, Loaded = 3, Done = 4, Error = 5 };

enum class CommandOp : uint8_t {
  Sync = 0,
  Stop = 2,
  Reset = 3,
  StartUnloaded = 4,
  StartLoaded = 5,
};

enum class CommandResult : uint8_t { Ok = 0, Stale = 1, Rejected = 2 };

struct Sample {
  uint16_t rpm = 0;           // 100ms reciprocal average
  uint16_t instRpm = 0;       // Latest single-revolution RPM (aligned with ADC instant)
  uint16_t currentMa = 0;
  uint16_t voltageMv = 0;     // Kelvin-sensed copper-ear voltage while motor is energized
  uint16_t vibrationCg = 0;   // 0.01g
  uint16_t revJitterRpm = 0;  // Mean rev-to-rev RPM delta inside the window
  uint16_t bemfMv = 0;        // Zero-current back-EMF (0 = not in BEMF window)
  bool inaOk = false;
  bool imuOk = false;
};

struct Snapshot {
  State state = State::Idle;
  CommandResult result = CommandResult::Ok;
  uint8_t flags = 0;
  uint8_t progress = 0;
  uint32_t runId = 0;
  uint32_t revision = 0;
  uint32_t commandId = 0;
  uint16_t elapsedCs = 0;
  uint16_t liveRpm = 0;
  uint16_t liveCurrentMa = 0;
  uint16_t liveVibCg = 0;
  uint16_t unloadedRpm = 0;
  uint16_t unloadedCurrentMa = 0;
  uint16_t loadedRpm = 0;
  uint16_t loadedCurrentMa = 0;
  uint16_t heavyRpm = 0;
  uint16_t heavyCurrentMa = 0;
  uint16_t coastMs = 0;
  uint16_t steadyVibCg = 0;
  uint16_t voltageMv = 0;
  uint8_t loadPwmPct = 0;
  uint8_t pulseCyclesDone = 0;
  uint16_t pulseSpreadRpm = 0;
  uint16_t revJitterRpm = 0;
  uint16_t magnetKeDeci = 0;  // 0.1 mV/kRPM
};

inline uint16_t clampU16(uint64_t v) { return v > 65535u ? 65535u : static_cast<uint16_t>(v); }
inline uint16_t computeRpm(uint32_t pulses, uint32_t windowMs, uint8_t pulsesPerRev = 1) {
  if (windowMs == 0 || pulsesPerRev == 0) return 0;
  const uint64_t denom = static_cast<uint64_t>(windowMs) * pulsesPerRev;
  return clampU16((static_cast<uint64_t>(pulses) * 60000ULL + denom / 2) / denom);
}
inline void writeU16(uint8_t* p, uint16_t v) { p[0] = v & 0xffu; p[1] = (v >> 8) & 0xffu; }
inline void writeU32(uint8_t* p, uint32_t v) {
  p[0] = v & 0xffu; p[1] = (v >> 8) & 0xffu; p[2] = (v >> 16) & 0xffu; p[3] = (v >> 24) & 0xffu;
}
inline uint32_t readU32(const uint8_t* p) {
  return static_cast<uint32_t>(p[0]) | (static_cast<uint32_t>(p[1]) << 8) |
         (static_cast<uint32_t>(p[2]) << 16) | (static_cast<uint32_t>(p[3]) << 24);
}

inline uint32_t crc32(const uint8_t* data, size_t len) {
  uint32_t crc = 0xffffffffu;
  for (size_t i = 0; i < len; ++i) {
    crc ^= data[i];
    for (int bit = 0; bit < 8; ++bit) crc = (crc >> 1) ^ ((crc & 1u) ? 0xedb88320u : 0u);
  }
  return ~crc;
}

inline void encodeSnapshot(const Snapshot& s, uint8_t out[kSnapshotBytes]) {
  std::memset(out, 0, kSnapshotBytes);
  out[0] = static_cast<uint8_t>(s.state);
  out[1] = static_cast<uint8_t>(s.result);
  out[2] = s.flags;
  out[3] = s.progress;
  writeU32(out + 4, s.runId);
  writeU32(out + 8, s.revision);
  writeU32(out + 12, s.commandId);
  writeU16(out + 16, s.elapsedCs);
  writeU16(out + 18, s.liveRpm);
  writeU16(out + 20, s.liveCurrentMa);
  writeU16(out + 22, s.liveVibCg);
  writeU16(out + 24, s.unloadedRpm);
  writeU16(out + 26, s.unloadedCurrentMa);
  writeU16(out + 28, s.loadedRpm);
  writeU16(out + 30, s.loadedCurrentMa);
  writeU16(out + 32, s.heavyRpm);
  writeU16(out + 34, s.heavyCurrentMa);
  writeU16(out + 36, s.coastMs);
  writeU16(out + 38, s.steadyVibCg);
  writeU16(out + 40, s.voltageMv);
  out[42] = s.loadPwmPct;
  out[43] = s.pulseCyclesDone;
  writeU16(out + 44, s.pulseSpreadRpm);
  writeU16(out + 46, s.revJitterRpm);
  writeU16(out + 48, s.magnetKeDeci);
  writeU32(out + 60, crc32(out, 60));
}

inline void encodePackets(const Snapshot& s, uint8_t frameSeq, uint8_t pkts[kPacketCount][20]) {
  uint8_t raw[kSnapshotBytes];
  encodeSnapshot(s, raw);
  for (uint8_t idx = 0; idx < kPacketCount; ++idx) {
    pkts[idx][0] = kMagic;
    pkts[idx][1] = kVersion;
    pkts[idx][2] = frameSeq;
    pkts[idx][3] = idx;
    std::memcpy(pkts[idx] + 4, raw + idx * 16, 16);
  }
}

class DynoEngine {
 public:
  const Snapshot& snapshot() const { return snap_; }

  bool busy() const {
    return snap_.state == State::Unloaded || snap_.state == State::Coast || snap_.state == State::Loaded;
  }

  bool motorActive() const {
    return snap_.state == State::Loaded || (snap_.state == State::Unloaded && motorOn_);
  }

  bool loadActive() const { return snap_.state == State::Loaded; }
  uint8_t loadPwmPct() const { return snap_.loadPwmPct; }

  bool bemfWindow(uint32_t nowMs) const {
    return (snap_.state == State::Coast || snap_.state == State::Unloaded) && !motorActive() &&
           nowMs - offSinceMs_ >= kBemfSettleMs;
  }

  // Drives the 2ms chopper during the 0..1.8s pulse-consistency prefix of Step 1.
  void update(uint32_t nowMs) {
    if (snap_.state != State::Unloaded) return;
    const uint32_t elapsed = nowMs - phaseStartMs_;
    const bool on = elapsed < kUnloadedDurationMs &&
                    (elapsed >= kPulseChopEndMs || (elapsed % kPulseCycleMs) < kPulseOnMs);
    if (motorOn_ && !on) offSinceMs_ = nowMs;
    motorOn_ = on;
    updateFlags();
  }

  bool start(State phase, uint32_t nowMs, uint32_t commandId = 0) {
    snap_.commandId = commandId;
    snap_.revision += 1;
    if (busy() || (phase != State::Unloaded && phase != State::Loaded)) {
      snap_.result = CommandResult::Rejected;
      return false;
    }
    const Snapshot prev = snap_;
    snap_ = Snapshot{};
    snap_.runId = prev.runId + 1;
    snap_.revision = prev.revision;
    snap_.commandId = commandId;
    snap_.voltageMv = prev.voltageMv;
    snap_.state = phase;
    snap_.loadPwmPct = phase == State::Loaded ? kMidLoadPwmPct : 0;
    runStartMs_ = phaseStartMs_ = nowMs;
    motorOn_ = true;
    heavyStage_ = false;
    std::memset(pulsePeakRpm_, 0, sizeof(pulsePeakRpm_));
    keSum_ = keCount_ = 0;
    resetAccum();
    updateFlags();
    return true;
  }

  void stop(uint32_t commandId = 0) {
    snap_.commandId = commandId;
    snap_.result = CommandResult::Ok;
    snap_.revision += 1;
    if (!busy()) return;
    snap_.state = State::Idle;
    snap_.progress = 0;
    snap_.liveRpm = snap_.liveCurrentMa = 0;
    snap_.loadPwmPct = 0;
    heavyStage_ = motorOn_ = false;
    updateFlags();
  }

  void reset(uint32_t commandId = 0) {
    const uint32_t revision = snap_.revision + 1;
    const uint32_t runId = snap_.runId;
    snap_ = Snapshot{};
    snap_.runId = runId;
    snap_.revision = revision;
    snap_.commandId = commandId;
    heavyStage_ = motorOn_ = false;
    resetAccum();
    updateFlags();
  }

  bool tick(uint32_t nowMs, const Sample& sample) {
    if (snap_.state == State::Unloaded) update(nowMs);
    inaOk_ = sample.inaOk;
    imuOk_ = sample.imuOk;
    const bool on = motorActive();
    snap_.liveRpm = sample.rpm;
    snap_.liveCurrentMa = on ? sample.currentMa : 0;
    snap_.liveVibCg = sample.vibrationCg;
    if (on && sample.voltageMv > 0) snap_.voltageMv = sample.voltageMv;
    updateFlags();
    if (!busy()) return false;

    snap_.elapsedCs = clampU16((nowMs - runStartMs_) / 10u);
    accumulateMagnet(sample);
    const uint32_t elapsed = nowMs - phaseStartMs_;

    switch (snap_.state) {
      case State::Unloaded: tickUnloaded(nowMs, elapsed, sample); break;
      case State::Coast: tickCoast(nowMs, elapsed, sample); break;
      case State::Loaded: tickLoaded(elapsed, sample); break;
      default: break;
    }
    return true;
  }

  bool handleCommand(const uint8_t* data, size_t len, uint32_t nowMs) {
    if (len != 16 || data[0] != kMagic || data[1] != kVersion) return false;
    const uint32_t cmdId = readU32(data + 12);
    switch (static_cast<CommandOp>(data[2])) {
      case CommandOp::Sync:
        snap_.commandId = cmdId;
        snap_.result = CommandResult::Ok;
        snap_.revision += 1;
        break;
      case CommandOp::StartUnloaded: start(State::Unloaded, nowMs, cmdId); break;
      case CommandOp::StartLoaded: start(State::Loaded, nowMs, cmdId); break;
      case CommandOp::Stop: stop(cmdId); break;
      case CommandOp::Reset: reset(cmdId); break;
      default:
        snap_.commandId = cmdId;
        snap_.result = CommandResult::Rejected;
        snap_.revision += 1;
        break;
    }
    return true;
  }

 private:
  void accumulateMagnet(const Sample& s) {
    if (s.bemfMv == 0 || s.instRpm < kBemfMinRpm) return;
    const uint32_t keDeci = (static_cast<uint32_t>(s.bemfMv) * 10000u + s.instRpm / 2u) / s.instRpm;
    if (keDeci < 350u || keDeci > 2200u) return;
    keSum_ += keDeci;
    keCount_ += 1;
    snap_.magnetKeDeci = avg(keSum_, keCount_, 0);
  }

  void accumulateSteady(const Sample& s) {
    sumRpm_ += s.rpm;
    sumCurrentMa_ += s.currentMa;
    sumVoltageMv_ += s.voltageMv;
    sumVibCg_ += s.vibrationCg;
    if (s.revJitterRpm > 0) {
      sumJitterRpm_ += s.revJitterRpm;
      jitterCount_ += 1;
    }
    sampleCount_ += 1;
  }

  void updatePulseSpread() {
    uint16_t lo = 65535u, hi = 0;
    uint8_t valid = 0;
    for (uint16_t peak : pulsePeakRpm_) {
      if (peak <= 5000u) continue;
      if (peak < lo) lo = peak;
      if (peak > hi) hi = peak;
      valid += 1;
    }
    if (valid >= 2) snap_.pulseSpreadRpm = hi - lo;
  }

  void tickUnloaded(uint32_t nowMs, uint32_t elapsed, const Sample& s) {
    if (elapsed < kPulseWindowEndMs) {
      const uint8_t cycle = static_cast<uint8_t>(elapsed / kPulseCycleMs);
      snap_.pulseCyclesDone = cycle + 1;
      if ((elapsed % kPulseCycleMs) < kPulseOnMs && s.rpm > pulsePeakRpm_[cycle]) {
        pulsePeakRpm_[cycle] = s.rpm;
        updatePulseSpread();
      }
    } else {
      snap_.pulseCyclesDone = kPulseCycles;
      updatePulseSpread();
    }
    if (elapsed >= kUnloadedSettleMs && elapsed < kUnloadedDurationMs && motorOn_) accumulateSteady(s);
    snap_.progress = static_cast<uint8_t>(elapsed >= kUnloadedDurationMs ? 85u : elapsed * 85u / kUnloadedDurationMs);
    if (elapsed < kUnloadedDurationMs) return;

    snap_.unloadedRpm = avg(sumRpm_, sampleCount_, s.rpm);
    snap_.unloadedCurrentMa = avg(sumCurrentMa_, sampleCount_, s.currentMa);
    if (sumVoltageMv_ > 0) snap_.voltageMv = avg(sumVoltageMv_, sampleCount_, s.voltageMv);
    if (imuOk_) snap_.steadyVibCg = avg(sumVibCg_, sampleCount_, s.vibrationCg);
    snap_.revJitterRpm = avg(sumJitterRpm_, jitterCount_, 0);
    enterCoast(nowMs, s.rpm);
  }

  void tickCoast(uint32_t nowMs, uint32_t elapsed, const Sample& s) {
    auto crossing = [&](uint16_t level) {
      return prevMs_ + (static_cast<uint32_t>(prevRpm_ - level) * (nowMs - prevMs_)) / (prevRpm_ - s.rpm);
    };
    if (coastHighMs_ == 0 && prevRpm_ >= kCoastHighRpm && s.rpm < kCoastHighRpm && prevRpm_ > s.rpm) {
      coastHighMs_ = crossing(kCoastHighRpm);
    }
    if (coastHighMs_ > 0 && coastLowMs_ == 0 && prevRpm_ > kCoastLowRpm && s.rpm <= kCoastLowRpm && prevRpm_ > s.rpm) {
      coastLowMs_ = crossing(kCoastLowRpm);
    }
    prevMs_ = nowMs;
    prevRpm_ = s.rpm;
    const uint32_t pct = 85u + elapsed * 15u / kCoastMaxDurationMs;
    snap_.progress = static_cast<uint8_t>(pct > 99u ? 99u : pct);
    if (coastLowMs_ == 0 && s.rpm > 4000 && elapsed < kCoastMaxDurationMs) return;
    if (coastHighMs_ > 0 && coastLowMs_ > coastHighMs_) snap_.coastMs = clampU16(coastLowMs_ - coastHighMs_);
    finish();
  }

  void tickLoaded(uint32_t elapsed, const Sample& s) {
    if (!heavyStage_ && elapsed >= kLoadedStageSwitchMs) {
      snap_.loadedRpm = avg(sumRpm_, sampleCount_, s.rpm);
      snap_.loadedCurrentMa = avg(sumCurrentMa_, sampleCount_, s.currentMa);
      if (sumVoltageMv_ > 0) snap_.voltageMv = avg(sumVoltageMv_, sampleCount_, s.voltageMv);
      heavyStage_ = true;
      snap_.loadPwmPct = kHeavyLoadPwmPct;
      resetAccum();
      updateFlags();
    }
    if (elapsed >= (heavyStage_ ? kLoadedHeavySettleMs : kLoadedMidSettleMs)) accumulateSteady(s);
    snap_.progress = static_cast<uint8_t>(elapsed >= kLoadedTotalMs ? 100u : elapsed * 100u / kLoadedTotalMs);
    if (elapsed < kLoadedTotalMs) return;
    snap_.heavyRpm = avg(sumRpm_, sampleCount_, s.rpm);
    snap_.heavyCurrentMa = avg(sumCurrentMa_, sampleCount_, s.currentMa);
    if (sumVoltageMv_ > 0) snap_.voltageMv = avg(sumVoltageMv_, sampleCount_, s.voltageMv);
    finish();
  }

  void enterCoast(uint32_t nowMs, uint16_t rpm) {
    snap_.state = State::Coast;
    snap_.loadPwmPct = 0;
    motorOn_ = false;
    phaseStartMs_ = prevMs_ = offSinceMs_ = nowMs;
    prevRpm_ = rpm;
    coastHighMs_ = rpm <= kCoastHighRpm ? nowMs : 0;
    coastLowMs_ = 0;
    snap_.revision += 1;
    resetAccum();
    updateFlags();
  }

  void finish() {
    snap_.state = State::Done;
    snap_.progress = 100;
    snap_.liveRpm = snap_.liveCurrentMa = 0;
    snap_.loadPwmPct = 0;
    heavyStage_ = motorOn_ = false;
    snap_.revision += 1;
    resetAccum();
    updateFlags();
  }

  static uint16_t avg(uint64_t sum, uint32_t count, uint16_t fallback) {
    return count == 0 ? fallback : clampU16((sum + count / 2) / count);
  }

  void resetAccum() {
    sumRpm_ = sumCurrentMa_ = sumVoltageMv_ = sumVibCg_ = sumJitterRpm_ = 0;
    jitterCount_ = sampleCount_ = 0;
  }

  void updateFlags() {
    snap_.flags = (inaOk_ ? 0x01u : 0u) | (loadActive() ? 0x02u : 0u) | (motorActive() ? 0x04u : 0u) |
                  (heavyStage_ ? 0x08u : 0u) | (imuOk_ ? 0x10u : 0u);
  }

  Snapshot snap_{};
  uint32_t runStartMs_ = 0;
  uint32_t phaseStartMs_ = 0;
  uint32_t offSinceMs_ = 0;
  uint32_t prevMs_ = 0;
  uint16_t prevRpm_ = 0;
  uint32_t coastHighMs_ = 0;
  uint32_t coastLowMs_ = 0;
  uint16_t pulsePeakRpm_[kPulseCycles]{};
  uint64_t sumRpm_ = 0, sumCurrentMa_ = 0, sumVoltageMv_ = 0, sumVibCg_ = 0, sumJitterRpm_ = 0, keSum_ = 0;
  uint32_t jitterCount_ = 0, sampleCount_ = 0, keCount_ = 0;
  bool inaOk_ = false;
  bool imuOk_ = false;
  bool motorOn_ = false;
  bool heavyStage_ = false;
};

}  // namespace dyno
