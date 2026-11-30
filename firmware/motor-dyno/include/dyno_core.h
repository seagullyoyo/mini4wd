#pragma once

#include <cstdint>
#include <cstring>

namespace dyno {

constexpr uint8_t kMagic = 0x44; // 'D'
constexpr uint8_t kVersion = 1;
constexpr uint32_t kPhaseDurationMs = 3000;
constexpr uint32_t kSettleDurationMs = 1800; // sample during final 1200ms of each phase
constexpr uint32_t kManualDurationMs = 2000; // manual single-phase sampling window
constexpr uint32_t kManualSettleMs = 600;

enum class State : uint8_t {
  Idle = 0,
  Unloaded = 1,
  Loaded = 2,
  Done = 3,
  Error = 4,
};

enum class CommandOp : uint8_t {
  Sync = 0,
  Start = 1,
  Stop = 2,
  Reset = 3,
  StartUnloaded = 4, // manual single-phase unloaded test (no MOSFET needed)
  StartLoaded = 5,   // manual single-phase loaded test (no MOSFET needed)
};

enum class CommandResult : uint8_t {
  Ok = 0,
  Stale = 1,
  Rejected = 2,
};

struct Sample {
  uint16_t rpm = 0;
  uint16_t currentMa = 0;
  uint16_t voltageMv = 0;
  bool inaOk = false;
};

struct Snapshot {
  State state = State::Idle;
  CommandResult result = CommandResult::Ok;
  uint8_t flags = 0;
  uint8_t progress = 0;
  uint32_t runId = 0;
  uint32_t revision = 0;
  uint32_t commandId = 0;
  uint16_t liveRpm = 0;
  uint16_t unloadedRpm = 0;
  uint16_t loadedRpm = 0;
  uint16_t unloadedCurrentMa = 0;
  uint16_t loadedCurrentMa = 0;
  uint16_t voltageMv = 0;
};

inline uint32_t crc32(const uint8_t* data, size_t len) {
  uint32_t crc = 0xFFFFFFFFu;
  for (size_t i = 0; i < len; ++i) {
    crc ^= data[i];
    for (int bit = 0; bit < 8; ++bit) {
      crc = (crc >> 1) ^ ((crc & 1u) ? 0xEDB88320u : 0u);
    }
  }
  return ~crc;
}

inline void writeU16(uint8_t* dst, uint16_t v) {
  dst[0] = static_cast<uint8_t>(v & 0xFFu);
  dst[1] = static_cast<uint8_t>((v >> 8) & 0xFFu);
}

inline void writeU32(uint8_t* dst, uint32_t v) {
  dst[0] = static_cast<uint8_t>(v & 0xFFu);
  dst[1] = static_cast<uint8_t>((v >> 8) & 0xFFu);
  dst[2] = static_cast<uint8_t>((v >> 16) & 0xFFu);
  dst[3] = static_cast<uint8_t>((v >> 24) & 0xFFu);
}

inline uint32_t readU32(const uint8_t* src) {
  return static_cast<uint32_t>(src[0]) |
         (static_cast<uint32_t>(src[1]) << 8) |
         (static_cast<uint32_t>(src[2]) << 16) |
         (static_cast<uint32_t>(src[3]) << 24);
}

inline uint16_t computeRpm(uint32_t pulses, uint32_t windowMs, uint8_t pulsesPerRev = 1) {
  if (windowMs == 0 || pulsesPerRev == 0) return 0;
  uint64_t rpm = (static_cast<uint64_t>(pulses) * 60000ULL) /
                 (static_cast<uint64_t>(windowMs) * pulsesPerRev);
  return rpm > 65535ULL ? 65535u : static_cast<uint16_t>(rpm);
}

inline void encodeSnapshot(const Snapshot& s, uint8_t out32[32]) {
  std::memset(out32, 0, 32);
  out32[0] = static_cast<uint8_t>(s.state);
  out32[1] = static_cast<uint8_t>(s.result);
  out32[2] = s.flags;
  out32[3] = s.progress;
  writeU32(out32 + 4, s.runId);
  writeU32(out32 + 8, s.revision);
  writeU32(out32 + 12, s.commandId);
  writeU16(out32 + 16, s.liveRpm);
  writeU16(out32 + 18, s.unloadedRpm);
  writeU16(out32 + 20, s.loadedRpm);
  writeU16(out32 + 22, s.unloadedCurrentMa);
  writeU16(out32 + 24, s.loadedCurrentMa);
  writeU16(out32 + 26, s.voltageMv);
  writeU32(out32 + 28, crc32(out32, 28));
}

inline void encodePackets(const Snapshot& s, uint8_t frameSeq, uint8_t pkt0[20], uint8_t pkt1[20]) {
  uint8_t raw[32];
  encodeSnapshot(s, raw);
  pkt0[0] = kMagic;
  pkt0[1] = kVersion;
  pkt0[2] = frameSeq;
  pkt0[3] = 0;
  std::memcpy(pkt0 + 4, raw, 16);

  pkt1[0] = kMagic;
  pkt1[1] = kVersion;
  pkt1[2] = frameSeq;
  pkt1[3] = 1;
  std::memcpy(pkt1 + 4, raw + 16, 16);
}

class DynoEngine {
 public:
  bool motorActive() const {
    return snap_.state == State::Unloaded || snap_.state == State::Loaded;
  }

  bool loadActive() const {
    return snap_.state == State::Loaded;
  }

  const Snapshot& snapshot() const { return snap_; }

  bool start(uint32_t nowMs, uint32_t commandId = 0) {
    if (motorActive()) {
      snap_.result = CommandResult::Rejected;
      snap_.commandId = commandId;
      snap_.revision += 1;
      return false;
    }
    singlePhase_ = false;
    snap_.runId += 1;
    snap_.revision += 1;
    snap_.commandId = commandId;
    snap_.result = CommandResult::Ok;
    snap_.state = State::Unloaded;
    snap_.progress = 0;
    snap_.liveRpm = 0;
    snap_.unloadedRpm = 0;
    snap_.loadedRpm = 0;
    snap_.unloadedCurrentMa = 0;
    snap_.loadedCurrentMa = 0;
    snap_.voltageMv = 0;
    phaseStartMs_ = nowMs;
    resetAccum();
    updateFlags(inaOk_);
    return true;
  }

  // Manual single-phase test (no MOSFET required): measures only unloaded or only loaded.
  bool startSinglePhase(State phase, uint32_t nowMs, uint32_t commandId = 0) {
    if (motorActive() || (phase != State::Unloaded && phase != State::Loaded)) {
      snap_.result = CommandResult::Rejected;
      snap_.commandId = commandId;
      snap_.revision += 1;
      return false;
    }
    singlePhase_ = true;
    snap_.runId += 1;
    snap_.revision += 1;
    snap_.commandId = commandId;
    snap_.result = CommandResult::Ok;
    snap_.state = phase;
    snap_.progress = 0;
    snap_.liveRpm = 0;
    if (phase == State::Unloaded) {
      snap_.unloadedRpm = 0;
      snap_.unloadedCurrentMa = 0;
    } else {
      snap_.loadedRpm = 0;
      snap_.loadedCurrentMa = 0;
    }
    phaseStartMs_ = nowMs;
    resetAccum();
    updateFlags(inaOk_);
    return true;
  }

  void stop(uint32_t commandId = 0) {
    snap_.commandId = commandId;
    snap_.result = CommandResult::Ok;
    if (motorActive()) {
      snap_.state = State::Idle;
      snap_.progress = 0;
      snap_.liveRpm = 0;
      snap_.revision += 1;
      updateFlags(inaOk_);
    } else {
      snap_.revision += 1;
    }
  }

  void reset(uint32_t commandId = 0) {
    snap_.commandId = commandId;
    snap_.result = CommandResult::Ok;
    snap_.state = State::Idle;
    snap_.progress = 0;
    snap_.liveRpm = 0;
    snap_.unloadedRpm = 0;
    snap_.loadedRpm = 0;
    snap_.unloadedCurrentMa = 0;
    snap_.loadedCurrentMa = 0;
    snap_.voltageMv = 0;
    snap_.revision += 1;
    resetAccum();
    updateFlags(inaOk_);
  }

  // Feed a periodic measurement sample (e.g., every 100ms). Returns true if state/progress changed.
  bool tick(uint32_t nowMs, const Sample& sample) {
    inaOk_ = sample.inaOk;
    snap_.liveRpm = sample.rpm;
    if (sample.voltageMv > 0) snap_.voltageMv = sample.voltageMv;
    updateFlags(sample.inaOk);

    if (snap_.state != State::Unloaded && snap_.state != State::Loaded) {
      return false;
    }

    const uint32_t elapsed = nowMs - phaseStartMs_;
    const uint32_t phaseDur = singlePhase_ ? kManualDurationMs : kPhaseDurationMs;
    const uint32_t settleDur = singlePhase_ ? kManualSettleMs : kSettleDurationMs;
    if (elapsed >= settleDur) {
      sumRpm_ += sample.rpm;
      sumCurrentMa_ += sample.currentMa;
      sumVoltageMv_ += sample.voltageMv;
      sampleCount_ += 1;
    }

    if (snap_.state == State::Unloaded) {
      uint32_t pct = singlePhase_ ? (elapsed * 100u) / phaseDur : (elapsed * 50u) / phaseDur;
      if (pct > (singlePhase_ ? 100u : 50u)) pct = singlePhase_ ? 100u : 50u;
      snap_.progress = static_cast<uint8_t>(pct);
      if (elapsed >= phaseDur) {
        snap_.unloadedRpm = avg(sumRpm_, sampleCount_, sample.rpm);
        snap_.unloadedCurrentMa = avg(sumCurrentMa_, sampleCount_, sample.currentMa);
        if (sampleCount_ > 0 && sumVoltageMv_ > 0) snap_.voltageMv = avg(sumVoltageMv_, sampleCount_, sample.voltageMv);
        snap_.state = singlePhase_ ? State::Done : State::Loaded;
        snap_.progress = singlePhase_ ? 100 : 50;
        if (singlePhase_) snap_.liveRpm = 0;
        snap_.revision += 1;
        phaseStartMs_ = nowMs;
        resetAccum();
        updateFlags(sample.inaOk);
        return true;
      }
      return true;
    }

    // State::Loaded
    uint32_t pct = singlePhase_ ? (elapsed * 100u) / phaseDur : (50u + (elapsed * 50u) / phaseDur);
    if (pct > 100u) pct = 100u;
    snap_.progress = static_cast<uint8_t>(pct);
    if (elapsed >= phaseDur) {
      snap_.loadedRpm = avg(sumRpm_, sampleCount_, sample.rpm);
      snap_.loadedCurrentMa = avg(sumCurrentMa_, sampleCount_, sample.currentMa);
      if (sampleCount_ > 0 && sumVoltageMv_ > 0) {
        snap_.voltageMv = avg(sumVoltageMv_, sampleCount_, sample.voltageMv);
      }
      snap_.state = State::Done;
      snap_.progress = 100;
      snap_.liveRpm = 0;
      snap_.revision += 1;
      resetAccum();
      updateFlags(sample.inaOk);
      return true;
    }
    return true;
  }

  bool handleCommand(const uint8_t* data, size_t len, uint32_t nowMs) {
    if (len != 16 || data[0] != kMagic || data[1] != kVersion) return false;
    const auto op = static_cast<CommandOp>(data[2]);
    const uint32_t cmdId = readU32(data + 12);
    switch (op) {
      case CommandOp::Sync:
        snap_.commandId = cmdId;
        snap_.result = CommandResult::Ok;
        snap_.revision += 1;
        return true;
      case CommandOp::Start:
        start(nowMs, cmdId);
        return true;
      case CommandOp::StartUnloaded:
        startSinglePhase(State::Unloaded, nowMs, cmdId);
        return true;
      case CommandOp::StartLoaded:
        startSinglePhase(State::Loaded, nowMs, cmdId);
        return true;
      case CommandOp::Stop:
        stop(cmdId);
        return true;
      case CommandOp::Reset:
        reset(cmdId);
        return true;
      default:
        snap_.commandId = cmdId;
        snap_.result = CommandResult::Rejected;
        snap_.revision += 1;
        return true;
    }
  }

 private:
  static uint16_t avg(uint64_t sum, uint32_t count, uint16_t fallback) {
    if (count == 0) return fallback;
    uint64_t v = (sum + count / 2) / count;
    return v > 65535ULL ? 65535u : static_cast<uint16_t>(v);
  }

  void resetAccum() {
    sumRpm_ = 0;
    sumCurrentMa_ = 0;
    sumVoltageMv_ = 0;
    sampleCount_ = 0;
  }

  void updateFlags(bool inaOk) {
    snap_.flags = (inaOk ? 0x01u : 0u) |
                  (loadActive() ? 0x02u : 0u) |
                  (motorActive() ? 0x04u : 0u);
  }

  Snapshot snap_{};
  uint32_t phaseStartMs_ = 0;
  uint64_t sumRpm_ = 0;
  uint64_t sumCurrentMa_ = 0;
  uint64_t sumVoltageMv_ = 0;
  uint32_t sampleCount_ = 0;
  bool inaOk_ = false;
  bool singlePhase_ = false;
};

} // namespace dyno
