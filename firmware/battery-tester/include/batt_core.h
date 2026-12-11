#pragma once

// Hardware-independent dry-cell battery analyzer engine + BLE v1 64-byte snapshot protocol.
// Designed for MINI4WD tournament ceiling-lock battery screening (e.g. 24-pack Sam's Club AA cells):
//   1. Idle -> Settling: 350ms microvolt contact-stability gate (< 0.4 mV ripple) + 1.95V Li-ion block & reverse guard
//   2. Ocv (60ms, 3x 20ms mains cycles): precision zero-current open-circuit voltage Voc + ambient temperature
//   3. Preload (180ms, MOS1 2.2 ohm ~0.68A): strips surface passivation peak, samples (V1, I1) over final 60ms
//   4. Heavy (700ms, MOS1+MOS2 make-without-break 0.41 ohm ~2.65A):
//        - 40..80ms (2x 20ms)  -> transient burst DCIR R_burst
//        - 620..700ms (4x 20ms) -> sustained hold DCIR R_hold, normalized V_load@2.50A, polarization sag dV_sag
//   5. Recover (300ms, 0A): samples depolarization bounce dV_rec over final 60ms, ranks box & pairs Top 1/2 ceiling pairs
//   6. Done / Error latch: holds display until cell is physically removed (|V| < 0.20V for 200ms)
//   7. Hard safety cutoff: forces both MOSFETs OFF if energized >= 1100ms under any fault condition.

#include <cstdint>
#include <cstring>

namespace batt {

constexpr uint8_t kMagic = 0x42;       // 'B'
constexpr uint8_t kVersion = 1;        // BLE protocol v1
constexpr size_t kSnapshotBytes = 64;  // 4 BLE packets x 16 payload bytes
constexpr size_t kPacketCount = kSnapshotBytes / 16;
constexpr size_t kMaxBatchCells = 48;

// Voltage thresholds in 0.1 mV (deciMv): 10000 = 1.0000 V
constexpr int32_t kReverseFaultDeciMv = -1500;    // < -0.150 V -> immediate reverse-polarity fault
constexpr int32_t kRemoveThresholdDeciMv = 2000;  // |V| < 0.200 V -> cell removed
constexpr int32_t kEarlyPullDeciMv = 5000;        // < 0.500 V during load -> premature cell pull
constexpr int32_t kInsertMinDeciMv = 11000;       // >= 1.100 V -> start contact settle gate
constexpr int32_t kOverVoltDeciMv = 19500;        // > 1.950 V -> reject 14500 Li-ion / NiZn before switching load!
constexpr uint16_t kSettleMaxRippleDeciMv = 4;    // <= 0.4 mV peak-to-peak across 350ms settle window

// Timing constants (all active integration windows are integer multiples of 20ms to reject 50Hz mains hum)
constexpr uint32_t kSettleWindowMs = 350;
constexpr uint32_t kOcvDurationMs = 60;
constexpr uint32_t kPreloadSettleMs = 120;
constexpr uint32_t kPreloadDurationMs = 180;      // 120..180ms = 60ms integration
constexpr uint32_t kHeavyBurstStartMs = 40;
constexpr uint32_t kHeavyBurstEndMs = 80;         // 40..80ms = 40ms burst integration
constexpr uint32_t kHeavyHoldStartMs = 620;
constexpr uint32_t kHeavyDurationMs = 700;        // 620..700ms = 80ms hold integration
constexpr uint32_t kRecoverSettleMs = 240;
constexpr uint32_t kRecoverDurationMs = 300;      // 240..300ms = 60ms recovery integration
constexpr uint32_t kRemoveLatchMs = 200;
constexpr uint32_t kHardCutoffMs = 1100;          // Absolute max energized time (180 + 700 = 880ms nominal < 1100ms)

// Current thresholds (mA)
constexpr uint16_t kMinPreloadMa = 120;           // Below 120mA in preload -> Force outer probe ring open-circuit
constexpr uint16_t kMinHeavyStepMa = 400;         // Heavy step must add >= 400mA over preload
constexpr uint16_t kLowDriveWarnMa = 1800;        // Warn if OCV >= 1.45V yet heavy current < 1.80A
constexpr int32_t kTargetRefCurrentMa = 2500;     // Normalized 2.500 A race benchmark current

// Snapshot flag bits
constexpr uint8_t kFlagAdsOk = 0x01;
constexpr uint8_t kFlagInaOk = 0x02;
constexpr uint8_t kFlagMos1On = 0x04;
constexpr uint8_t kFlagMos2On = 0x08;
constexpr uint8_t kFlagNewRecord = 0x10;
constexpr uint8_t kFlagFault = 0x20;
constexpr uint8_t kFlagLowDriveWarn = 0x40;

enum class State : uint8_t {
  Idle = 0,
  Settling = 1,
  Ocv = 2,
  Preload = 3,
  Heavy = 4,
  Recover = 5,
  Done = 6,
  Error = 7,
};

enum class ErrorCode : uint8_t {
  None = 0,
  ReversePolarity = 1,
  OverVoltage = 2,
  OpenLoadFault = 3,
  EarlyRemoval = 4,
  WatchdogCutoff = 5,
  SensorFault = 6,
};

enum class CommandOp : uint8_t {
  Sync = 0,
  ResetBatch = 1,
  UndoLast = 2,
  Abort = 3,
  SetGrid = 4,
};

enum class CommandResult : uint8_t { Ok = 0, Stale = 1, Rejected = 2 };

enum class BeepEvent : uint8_t {
  None = 0,
  LockedStart = 1,   // Short light pip: contact settled, 1.2s test starting
  DoneNormal = 2,    // Clean single beep: measurement complete, safe to remove
  DoneNewRecord = 3, // Crisp double beep: new #1 strongest cell in this box!
  UndoOrReset = 4,   // Low confirmation tone
  ErrorTriple = 5,   // Rapid triple chirp: reverse / Li-ion over-voltage / probe contact fault
};

struct Sample {
  int32_t voltageDeciMv = 0;  // 0.1 mV units (signed: +16312 = +1.6312 V)
  uint16_t currentMa = 0;     // 1 mA units from INA226 (R020)
  int16_t ambientDeciC = 250; // 0.1 C from ADS1220 internal temperature sensor
  bool adsOk = true;
  bool inaOk = true;
};

struct CellRecord {
  uint8_t index = 0;               // 1-based slot index in box
  uint16_t vocDeciMv = 0;          // 0.1 mV
  uint16_t vLoad2500DeciMv = 0;    // 0.1 mV normalized @ 2.500 A
  uint16_t rBurstDeciMohm = 0;     // 0.1 mOhm (40..80ms)
  uint16_t rHoldDeciMohm = 0;      // 0.1 mOhm (620..700ms)
  uint16_t sagDeciMv = 0;          // 0.1 mV (V_fast - V_hold)
  uint16_t recDeciMv = 0;          // 0.1 mV (V_rec - V_hold)
  uint16_t i1Ma = 0;
  uint16_t i2HoldMa = 0;
  int16_t ambientDeciC = 250;
  bool lowDriveWarn = false;
};

struct GridCoord {
  uint8_t row = 1;  // 1-based
  uint8_t col = 1;  // 1-based
};

struct Snapshot {
  State state = State::Idle;
  CommandResult result = CommandResult::Ok;
  uint8_t flags = 0;
  uint8_t progress = 0;
  uint32_t batchId = 1;
  uint32_t revision = 0;
  uint32_t commandId = 0;
  uint8_t cellIndex = 0;
  uint8_t cellCount = 0;
  uint8_t gridRows = 4;
  uint8_t gridCols = 6;
  int16_t liveVoltageMv = 0;
  uint16_t liveCurrentMa = 0;
  uint16_t vocDeciMv = 0;
  uint16_t vLoad2500DeciMv = 0;
  uint16_t rBurstDeciMohm = 0;
  uint16_t rHoldDeciMohm = 0;
  uint16_t sagDeciMv = 0;
  uint16_t recDeciMv = 0;
  uint16_t i1Ma = 0;
  uint16_t i2HoldMa = 0;
  int16_t ambientDeciC = 250;
  uint8_t rankInBatch = 0;
  uint8_t topPairA = 0;
  uint8_t topPairB = 0;
  uint8_t secondPairA = 0;
  uint8_t secondPairB = 0;
  ErrorCode errorCode = ErrorCode::None;
  uint16_t topPairLoadMv = 0;
  uint16_t topPairSpreadDeciMohm = 0;
  uint16_t settleRippleDeciMv = 0;
};

inline uint16_t clampU16(int64_t v) {
  if (v <= 0) return 0;
  return v > 65535 ? 65535u : static_cast<uint16_t>(v);
}

inline int16_t clampI16(int64_t v) {
  if (v < -32768) return -32768;
  if (v > 32767) return 32767;
  return static_cast<int16_t>(v);
}

inline GridCoord slotToGrid(uint8_t slotIndex, uint8_t rows, uint8_t cols) {
  if (slotIndex == 0 || rows == 0 || cols == 0) return GridCoord{1, 1};
  const uint16_t cap = static_cast<uint16_t>(rows) * cols;
  const uint16_t zero = (slotIndex - 1u) % cap;
  return GridCoord{
      static_cast<uint8_t>(zero / cols + 1u),
      static_cast<uint8_t>(zero % cols + 1u),
  };
}

inline void writeU16(uint8_t* p, uint16_t v) {
  p[0] = static_cast<uint8_t>(v & 0xffu);
  p[1] = static_cast<uint8_t>((v >> 8) & 0xffu);
}

inline void writeI16(uint8_t* p, int16_t v) { writeU16(p, static_cast<uint16_t>(v)); }

inline void writeU32(uint8_t* p, uint32_t v) {
  p[0] = static_cast<uint8_t>(v & 0xffu);
  p[1] = static_cast<uint8_t>((v >> 8) & 0xffu);
  p[2] = static_cast<uint8_t>((v >> 16) & 0xffu);
  p[3] = static_cast<uint8_t>((v >> 24) & 0xffu);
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
  writeU32(out + 4, s.batchId);
  writeU32(out + 8, s.revision);
  writeU32(out + 12, s.commandId);
  out[16] = s.cellIndex;
  out[17] = s.cellCount;
  out[18] = s.gridRows;
  out[19] = s.gridCols;
  writeI16(out + 20, s.liveVoltageMv);
  writeU16(out + 22, s.liveCurrentMa);
  writeU16(out + 24, s.vocDeciMv);
  writeU16(out + 26, s.vLoad2500DeciMv);
  writeU16(out + 28, s.rBurstDeciMohm);
  writeU16(out + 30, s.rHoldDeciMohm);
  writeU16(out + 32, s.sagDeciMv);
  writeU16(out + 34, s.recDeciMv);
  writeU16(out + 36, s.i1Ma);
  writeU16(out + 38, s.i2HoldMa);
  writeI16(out + 40, s.ambientDeciC);
  out[42] = s.rankInBatch;
  out[43] = s.topPairA;
  out[44] = s.topPairB;
  out[45] = s.secondPairA;
  out[46] = s.secondPairB;
  out[47] = static_cast<uint8_t>(s.errorCode);
  writeU16(out + 48, s.topPairLoadMv);
  writeU16(out + 50, s.topPairSpreadDeciMohm);
  writeU16(out + 52, s.settleRippleDeciMv);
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

class BattEngine {
 public:
  BattEngine() { resetBatch(0, 4, 6); }

  const Snapshot& snapshot() const { return snap_; }
  uint8_t cellCount() const { return snap_.cellCount; }
  const CellRecord& cellAt(uint8_t zeroIdx) const { return cells_[zeroIdx < kMaxBatchCells ? zeroIdx : 0]; }

  bool mos1Active() const { return snap_.state == State::Preload || snap_.state == State::Heavy; }
  bool mos2Active() const { return snap_.state == State::Heavy; }
  bool pulseActive() const { return mos1Active() || mos2Active(); }

  BeepEvent consumeBeep() {
    const BeepEvent ev = pendingBeep_;
    pendingBeep_ = BeepEvent::None;
    return ev;
  }

  void setGrid(uint8_t rows, uint8_t cols, uint32_t cmdId = 0) {
    if (rows >= 1 && rows <= 12 && cols >= 1 && cols <= 16 && static_cast<uint16_t>(rows) * cols <= kMaxBatchCells) {
      snap_.gridRows = rows;
      snap_.gridCols = cols;
      snap_.result = CommandResult::Ok;
    } else {
      snap_.result = CommandResult::Rejected;
    }
    snap_.commandId = cmdId;
    snap_.revision += 1;
  }

  void resetBatch(uint32_t cmdId = 0, uint8_t rows = 0, uint8_t cols = 0) {
    const uint32_t nextBatch = snap_.revision == 0 ? 1u : (snap_.batchId + 1u);
    const uint32_t nextRev = snap_.revision + 1u;
    const uint8_t keepRows = (rows >= 1 && rows <= 12) ? rows : (snap_.gridRows ? snap_.gridRows : 4);
    const uint8_t keepCols = (cols >= 1 && cols <= 16) ? cols : (snap_.gridCols ? snap_.gridCols : 6);
    snap_ = Snapshot{};
    snap_.batchId = nextBatch;
    snap_.revision = nextRev;
    snap_.commandId = cmdId;
    snap_.gridRows = keepRows;
    snap_.gridCols = keepCols;
    std::memset(cells_, 0, sizeof(cells_));
    clearBuckets();
    resetPhaseAccum();
    loadActive_ = false;
    awaitRemoval_ = false;
    removeSinceMs_ = 0;
    if (nextRev > 1) pendingBeep_ = BeepEvent::UndoOrReset;
    updateFlags();
  }

  bool undoLast(uint32_t cmdId = 0) {
    snap_.commandId = cmdId;
    snap_.revision += 1;
    if (pulseActive() || snap_.state == State::Ocv || snap_.state == State::Recover || snap_.cellCount == 0) {
      snap_.result = CommandResult::Rejected;
      return false;
    }
    snap_.cellCount -= 1;
    cells_[snap_.cellCount] = CellRecord{};
    snap_.result = CommandResult::Ok;
    newRecord_ = false;
    recomputeRankings(snap_.cellCount > 0 ? cells_[snap_.cellCount - 1].index : 0);
    if (snap_.cellCount > 0) {
      applyRecordToSnapshot(cells_[snap_.cellCount - 1]);
    } else {
      clearLatestMetrics();
      snap_.cellIndex = 0;
    }
    if (snap_.state == State::Done) {
      snap_.state = State::Idle;
      snap_.progress = 0;
      awaitRemoval_ = true;  // Wait until user lifts current cell if still sitting in slot
      removeSinceMs_ = 0;
    }
    pendingBeep_ = BeepEvent::UndoOrReset;
    updateFlags();
    return true;
  }

  void abort(uint32_t cmdId = 0) {
    snap_.commandId = cmdId;
    snap_.result = CommandResult::Ok;
    snap_.revision += 1;
    loadActive_ = false;
    newRecord_ = false;
    snap_.state = State::Idle;
    snap_.progress = 0;
    snap_.errorCode = ErrorCode::None;
    awaitRemoval_ = true;
    removeSinceMs_ = 0;
    resetPhaseAccum();
    updateFlags();
  }

  bool handleCommand(const uint8_t* data, size_t len, uint32_t /*nowMs*/) {
    if (len != 16 || data[0] != kMagic || data[1] != kVersion) return false;
    const uint8_t arg0 = data[3];
    const uint32_t cmdId = readU32(data + 12);
    switch (static_cast<CommandOp>(data[2])) {
      case CommandOp::Sync:
        snap_.commandId = cmdId;
        snap_.result = CommandResult::Ok;
        snap_.revision += 1;
        break;
      case CommandOp::ResetBatch: {
        uint8_t r = 0, c = 0;
        decodeGridPreset(arg0, r, c);
        resetBatch(cmdId, r, c);
        break;
      }
      case CommandOp::UndoLast:
        undoLast(cmdId);
        break;
      case CommandOp::Abort:
        abort(cmdId);
        break;
      case CommandOp::SetGrid: {
        const uint8_t r = static_cast<uint8_t>((arg0 >> 4) & 0x0fu);
        const uint8_t c = static_cast<uint8_t>(arg0 & 0x0fu);
        setGrid(r, c, cmdId);
        break;
      }
      default:
        snap_.commandId = cmdId;
        snap_.result = CommandResult::Rejected;
        snap_.revision += 1;
        break;
    }
    return true;
  }

  void tick(uint32_t nowMs, const Sample& s) {
    adsOk_ = s.adsOk;
    inaOk_ = s.inaOk;
    const int32_t vMvRounded = s.voltageDeciMv >= 0 ? (s.voltageDeciMv + 5) / 10 : (s.voltageDeciMv - 5) / 10;
    snap_.liveVoltageMv = clampI16(vMvRounded);
    snap_.liveCurrentMa = pulseActive() ? s.currentMa : 0;
    snap_.ambientDeciC = s.ambientDeciC;

    // 1. Hard energized timeout watchdog (independent safety ceiling)
    if (pulseActive()) {
      if (!loadActive_) {
        loadActive_ = true;
        loadOnSinceMs_ = nowMs;
      } else if (nowMs - loadOnSinceMs_ >= kHardCutoffMs) {
        raiseError(ErrorCode::WatchdogCutoff);
        return;
      }
    } else {
      loadActive_ = false;
    }

    // 2. Sensor bus health check
    if (!adsOk_ || !inaOk_) {
      if (snap_.state != State::Error || snap_.errorCode != ErrorCode::SensorFault) {
        raiseError(ErrorCode::SensorFault);
      }
      updateFlags();
      return;
    }

    // 3. Immediate reverse-polarity guard
    if (s.voltageDeciMv <= kReverseFaultDeciMv) {
      if (snap_.state != State::Error || snap_.errorCode != ErrorCode::ReversePolarity) {
        raiseError(ErrorCode::ReversePolarity);
      }
      removeSinceMs_ = 0;
      updateFlags();
      return;
    }

    // 4. Removal latch clearance for Done / Error / Aborted states
    const int32_t absV = s.voltageDeciMv >= 0 ? s.voltageDeciMv : -s.voltageDeciMv;
    if (snap_.state == State::Done || snap_.state == State::Error || awaitRemoval_) {
      if (absV < kRemoveThresholdDeciMv) {
        if (!removeArmed_) {
          removeArmed_ = true;
          removeSinceMs_ = nowMs;
        } else if (nowMs - removeSinceMs_ >= kRemoveLatchMs) {
          awaitRemoval_ = false;
          removeArmed_ = false;
          if (snap_.state == State::Done || snap_.state == State::Error) {
            snap_.state = State::Idle;
            snap_.progress = 0;
            snap_.errorCode = ErrorCode::None;
            snap_.revision += 1;
          }
        }
      } else {
        removeArmed_ = false;
      }
      updateFlags();
      return;
    }

    // 5. Over-voltage Li-ion protection BEFORE turning on any MOSFET!
    if (s.voltageDeciMv > kOverVoltDeciMv) {
      raiseError(ErrorCode::OverVoltage);
      return;
    }

    switch (snap_.state) {
      case State::Idle:
        if (s.voltageDeciMv >= kInsertMinDeciMv) {
          enterSettling(nowMs, s.voltageDeciMv);
        }
        break;
      case State::Settling:
        tickSettling(nowMs, s);
        break;
      case State::Ocv:
        tickOcv(nowMs, s);
        break;
      case State::Preload:
        tickPreload(nowMs, s);
        break;
      case State::Heavy:
        tickHeavy(nowMs, s);
        break;
      case State::Recover:
        tickRecover(nowMs, s);
        break;
      default:
        break;
    }
    updateFlags();
  }

 private:
  struct SettleBucket {
    uint32_t epoch10Ms = 0;
    int32_t minDeciMv = 0;
    int32_t maxDeciMv = 0;
    bool used = false;
  };

  struct WindowAccum {
    int64_t sumVDeciMv = 0;
    int64_t sumIMa = 0;
    int64_t sumTempDeciC = 0;
    uint32_t count = 0;

    void clear() { sumVDeciMv = sumIMa = sumTempDeciC = 0; count = 0; }
    void add(int32_t v, uint16_t i, int16_t tempC) {
      sumVDeciMv += v;
      sumIMa += i;
      sumTempDeciC += tempC;
      count += 1;
    }
    int32_t meanV(int32_t fallback) const {
      return count == 0 ? fallback : static_cast<int32_t>((sumVDeciMv + count / 2) / count);
    }
    uint16_t meanI(uint16_t fallback) const {
      return count == 0 ? fallback : clampU16((sumIMa + count / 2) / count);
    }
    int16_t meanTemp(int16_t fallback) const {
      if (count == 0) return fallback;
      const int64_t half = sumTempDeciC >= 0 ? static_cast<int64_t>(count / 2) : -static_cast<int64_t>(count / 2);
      return clampI16((sumTempDeciC + half) / static_cast<int64_t>(count));
    }
  };

  static void decodeGridPreset(uint8_t code, uint8_t& rows, uint8_t& cols) {
    if (code == 1) { rows = 4; cols = 6; }
    else if (code == 2) { rows = 2; cols = 12; }
    else if (code == 3) { rows = 2; cols = 6; }
    else if (code == 4) { rows = 4; cols = 5; }
    else if ((code >> 4) >= 1 && (code & 0x0fu) >= 1) {
      rows = static_cast<uint8_t>(code >> 4);
      cols = static_cast<uint8_t>(code & 0x0fu);
    }
  }

  void clearBuckets() { std::memset(buckets_, 0, sizeof(buckets_)); }

  void resetPhaseAccum() {
    accA_.clear();
    accB_.clear();
    hasPrevV_ = false;
    prevVDeciMv_ = 0;
  }

  void clearLatestMetrics() {
    snap_.vocDeciMv = snap_.vLoad2500DeciMv = 0;
    snap_.rBurstDeciMohm = snap_.rHoldDeciMohm = 0;
    snap_.sagDeciMv = snap_.recDeciMv = 0;
    snap_.i1Ma = snap_.i2HoldMa = 0;
    snap_.rankInBatch = 0;
  }

  int32_t sandwichV(int32_t currentV) {
    const int32_t aligned = hasPrevV_ ? (prevVDeciMv_ + currentV + 1) / 2 : currentV;
    prevVDeciMv_ = currentV;
    hasPrevV_ = true;
    return aligned;
  }

  void enterSettling(uint32_t nowMs, int32_t vDeciMv) {
    snap_.state = State::Settling;
    snap_.errorCode = ErrorCode::None;
    snap_.progress = 2;
    newRecord_ = false;
    lowDriveWarn_ = false;
    phaseStartMs_ = nowMs;
    clearBuckets();
    pushSettleSample(nowMs, vDeciMv);
    snap_.revision += 1;
  }

  void pushSettleSample(uint32_t nowMs, int32_t vDeciMv) {
    const uint32_t epoch = nowMs / 10u;
    SettleBucket& b = buckets_[epoch % kBucketSlots];
    if (!b.used || b.epoch10Ms != epoch) {
      b.used = true;
      b.epoch10Ms = epoch;
      b.minDeciMv = b.maxDeciMv = vDeciMv;
    } else {
      if (vDeciMv < b.minDeciMv) b.minDeciMv = vDeciMv;
      if (vDeciMv > b.maxDeciMv) b.maxDeciMv = vDeciMv;
    }
  }

  void tickSettling(uint32_t nowMs, const Sample& s) {
    if (s.voltageDeciMv < kInsertMinDeciMv) {
      snap_.state = State::Idle;
      snap_.progress = 0;
      snap_.settleRippleDeciMv = 0;
      snap_.revision += 1;
      return;
    }
    pushSettleSample(nowMs, s.voltageDeciMv);
    const uint32_t curEpoch = nowMs / 10u;
    const uint32_t minEpoch = curEpoch >= 35u ? (curEpoch - 35u) : 0u;
    int32_t lo = s.voltageDeciMv, hi = s.voltageDeciMv;
    uint8_t activeBuckets = 0;
    for (const SettleBucket& b : buckets_) {
      if (!b.used || b.epoch10Ms < minEpoch || b.epoch10Ms > curEpoch) continue;
      if (b.minDeciMv < lo) lo = b.minDeciMv;
      if (b.maxDeciMv > hi) hi = b.maxDeciMv;
      activeBuckets += 1;
    }
    snap_.settleRippleDeciMv = clampU16(hi - lo);
    const uint32_t elapsed = nowMs - phaseStartMs_;
    const uint32_t pct = 2u + (elapsed >= kSettleWindowMs ? 13u : (elapsed * 13u / kSettleWindowMs));
    snap_.progress = static_cast<uint8_t>(pct);

    if (elapsed >= kSettleWindowMs && activeBuckets >= 6 && snap_.settleRippleDeciMv <= kSettleMaxRippleDeciMv) {
      snap_.state = State::Ocv;
      phaseStartMs_ = nowMs;
      resetPhaseAccum();
      accA_.add(s.voltageDeciMv, 0, s.ambientDeciC);
      pendingBeep_ = BeepEvent::LockedStart;
      snap_.revision += 1;
    }
  }

  void tickOcv(uint32_t nowMs, const Sample& s) {
    if (s.voltageDeciMv < kInsertMinDeciMv) {
      raiseError(ErrorCode::EarlyRemoval);
      return;
    }
    accA_.add(s.voltageDeciMv, 0, s.ambientDeciC);
    const uint32_t elapsed = nowMs - phaseStartMs_;
    snap_.progress = static_cast<uint8_t>(15u + (elapsed >= kOcvDurationMs ? 10u : elapsed * 10u / kOcvDurationMs));
    if (elapsed < kOcvDurationMs) return;

    vocRunDeciMv_ = clampU16(accA_.meanV(s.voltageDeciMv));
    ambientRunDeciC_ = accA_.meanTemp(s.ambientDeciC);
    snap_.vocDeciMv = vocRunDeciMv_;
    snap_.state = State::Preload;
    loadActive_ = true;
    loadOnSinceMs_ = nowMs;
    phaseStartMs_ = nowMs;
    resetPhaseAccum();
    snap_.revision += 1;
  }

  void tickPreload(uint32_t nowMs, const Sample& s) {
    if (s.voltageDeciMv < kEarlyPullDeciMv) {
      raiseError(ErrorCode::EarlyRemoval);
      return;
    }
    const int32_t vAligned = sandwichV(s.voltageDeciMv);
    const uint32_t elapsed = nowMs - phaseStartMs_;
    if (elapsed >= kPreloadSettleMs) accA_.add(vAligned, s.currentMa, s.ambientDeciC);
    snap_.progress = static_cast<uint8_t>(25u + (elapsed >= kPreloadDurationMs ? 15u : elapsed * 15u / kPreloadDurationMs));
    if (elapsed < kPreloadDurationMs) return;

    v1RunDeciMv_ = clampU16(accA_.meanV(vAligned));
    i1RunMa_ = accA_.meanI(s.currentMa);
    if (i1RunMa_ < kMinPreloadMa) {
      raiseError(ErrorCode::OpenLoadFault);
      return;
    }
    snap_.i1Ma = i1RunMa_;
    snap_.state = State::Heavy;  // Make-without-Break: MOS1 stays ON while MOS2 switches ON in parallel!
    phaseStartMs_ = nowMs;
    resetPhaseAccum();
    snap_.revision += 1;
  }

  void tickHeavy(uint32_t nowMs, const Sample& s) {
    if (s.voltageDeciMv < kEarlyPullDeciMv) {
      raiseError(ErrorCode::EarlyRemoval);
      return;
    }
    const int32_t vAligned = sandwichV(s.voltageDeciMv);
    const uint32_t elapsed = nowMs - phaseStartMs_;
    if (elapsed >= kHeavyBurstStartMs && elapsed <= kHeavyBurstEndMs) {
      accA_.add(vAligned, s.currentMa, s.ambientDeciC);
    }
    if (elapsed >= kHeavyHoldStartMs) {
      accB_.add(vAligned, s.currentMa, s.ambientDeciC);
    }
    snap_.progress = static_cast<uint8_t>(40u + (elapsed >= kHeavyDurationMs ? 45u : elapsed * 45u / kHeavyDurationMs));
    if (elapsed < kHeavyDurationMs) return;

    vFastRunDeciMv_ = clampU16(accA_.meanV(vAligned));
    iFastRunMa_ = accA_.meanI(s.currentMa);
    vHoldRunDeciMv_ = clampU16(accB_.meanV(vAligned));
    iHoldRunMa_ = accB_.meanI(s.currentMa);

    if (iHoldRunMa_ <= i1RunMa_ + kMinHeavyStepMa) {
      raiseError(ErrorCode::OpenLoadFault);
      return;
    }
    lowDriveWarn_ = (vocRunDeciMv_ >= 14500u && iHoldRunMa_ < kLowDriveWarnMa);

    const uint16_t iBurstForCalc = iFastRunMa_ > i1RunMa_ + 200u ? iFastRunMa_ : iHoldRunMa_;
    const int64_t dVBurst = static_cast<int64_t>(v1RunDeciMv_) - static_cast<int64_t>(vFastRunDeciMv_);
    const int64_t dIBurst = static_cast<int64_t>(iBurstForCalc) - static_cast<int64_t>(i1RunMa_);
    rBurstRunDeciMohm_ = dVBurst > 0 && dIBurst > 0
                             ? clampU16((dVBurst * 1000LL + dIBurst / 2LL) / dIBurst)
                             : 0u;

    const int64_t dVHold = static_cast<int64_t>(v1RunDeciMv_) - static_cast<int64_t>(vHoldRunDeciMv_);
    const int64_t dIHold = static_cast<int64_t>(iHoldRunMa_) - static_cast<int64_t>(i1RunMa_);
    rHoldRunDeciMohm_ = dVHold > 0 && dIHold > 0
                            ? clampU16((dVHold * 1000LL + dIHold / 2LL) / dIHold)
                            : rBurstRunDeciMohm_;

    // Normalize hold voltage to exact 2.500 A standard benchmark load
    const int64_t deltaIMa = static_cast<int64_t>(kTargetRefCurrentMa) - static_cast<int64_t>(iHoldRunMa_);
    const int64_t corrNum = deltaIMa * static_cast<int64_t>(rHoldRunDeciMohm_);
    const int64_t corrRound = corrNum >= 0 ? (corrNum + 500LL) / 1000LL : (corrNum - 500LL) / 1000LL;
    vLoad2500RunDeciMv_ = clampU16(static_cast<int64_t>(vHoldRunDeciMv_) - corrRound);
    sagRunDeciMv_ = vFastRunDeciMv_ > vHoldRunDeciMv_ ? (vFastRunDeciMv_ - vHoldRunDeciMv_) : 0u;

    loadActive_ = false;  // Both MOSFETs turn OFF immediately upon entering Recover
    snap_.state = State::Recover;
    phaseStartMs_ = nowMs;
    resetPhaseAccum();
    snap_.revision += 1;
  }

  void tickRecover(uint32_t nowMs, const Sample& s) {
    if (s.voltageDeciMv < kEarlyPullDeciMv) {
      raiseError(ErrorCode::EarlyRemoval);
      return;
    }
    const uint32_t elapsed = nowMs - phaseStartMs_;
    if (elapsed >= kRecoverSettleMs) accA_.add(s.voltageDeciMv, 0, s.ambientDeciC);
    snap_.progress = static_cast<uint8_t>(85u + (elapsed >= kRecoverDurationMs ? 15u : elapsed * 15u / kRecoverDurationMs));
    if (elapsed < kRecoverDurationMs) return;

    const uint16_t vRec = clampU16(accA_.meanV(s.voltageDeciMv));
    const uint16_t recBounce = vRec > vHoldRunDeciMv_ ? (vRec - vHoldRunDeciMv_) : 0u;

    if (snap_.cellCount >= kMaxBatchCells) {
      // Shift oldest if someone scans >48 cells without resetting
      for (size_t i = 1; i < kMaxBatchCells; ++i) cells_[i - 1] = cells_[i];
      snap_.cellCount = kMaxBatchCells - 1;
    }
    const uint8_t nextIndex = snap_.cellCount == 0 ? 1u : static_cast<uint8_t>(cells_[snap_.cellCount - 1].index + 1u);
    CellRecord rec{};
    rec.index = nextIndex;
    rec.vocDeciMv = vocRunDeciMv_;
    rec.vLoad2500DeciMv = vLoad2500RunDeciMv_;
    rec.rBurstDeciMohm = rBurstRunDeciMohm_;
    rec.rHoldDeciMohm = rHoldRunDeciMohm_;
    rec.sagDeciMv = sagRunDeciMv_;
    rec.recDeciMv = recBounce;
    rec.i1Ma = i1RunMa_;
    rec.i2HoldMa = iHoldRunMa_;
    rec.ambientDeciC = ambientRunDeciC_;
    rec.lowDriveWarn = lowDriveWarn_;

    cells_[snap_.cellCount] = rec;
    snap_.cellCount += 1;
    applyRecordToSnapshot(rec);
    recomputeRankings(rec.index);

    newRecord_ = (snap_.cellCount >= 2 && snap_.rankInBatch == 1);
    pendingBeep_ = newRecord_ ? BeepEvent::DoneNewRecord : BeepEvent::DoneNormal;
    snap_.state = State::Done;
    snap_.progress = 100;
    snap_.liveCurrentMa = 0;
    removeArmed_ = false;
    snap_.revision += 1;
  }

  void applyRecordToSnapshot(const CellRecord& r) {
    snap_.cellIndex = r.index;
    snap_.vocDeciMv = r.vocDeciMv;
    snap_.vLoad2500DeciMv = r.vLoad2500DeciMv;
    snap_.rBurstDeciMohm = r.rBurstDeciMohm;
    snap_.rHoldDeciMohm = r.rHoldDeciMohm;
    snap_.sagDeciMv = r.sagDeciMv;
    snap_.recDeciMv = r.recDeciMv;
    snap_.i1Ma = r.i1Ma;
    snap_.i2HoldMa = r.i2HoldMa;
    snap_.ambientDeciC = r.ambientDeciC;
    lowDriveWarn_ = r.lowDriveWarn;
  }

  static bool betterCell(const CellRecord& a, const CellRecord& b) {
    if (a.vLoad2500DeciMv != b.vLoad2500DeciMv) return a.vLoad2500DeciMv > b.vLoad2500DeciMv;
    if (a.rHoldDeciMohm != b.rHoldDeciMohm) return a.rHoldDeciMohm < b.rHoldDeciMohm;
    if (a.sagDeciMv != b.sagDeciMv) return a.sagDeciMv < b.sagDeciMv;
    return a.index < b.index;
  }

  void recomputeRankings(uint8_t targetCellIndex) {
    snap_.rankInBatch = 0;
    snap_.topPairA = snap_.topPairB = 0;
    snap_.secondPairA = snap_.secondPairB = 0;
    snap_.topPairLoadMv = 0;
    snap_.topPairSpreadDeciMohm = 0;
    if (snap_.cellCount == 0) return;

    uint8_t order[kMaxBatchCells];
    for (uint8_t i = 0; i < snap_.cellCount; ++i) order[i] = i;
    for (uint8_t i = 0; i < snap_.cellCount; ++i) {
      for (uint8_t j = static_cast<uint8_t>(i + 1); j < snap_.cellCount; ++j) {
        if (betterCell(cells_[order[j]], cells_[order[i]])) {
          const uint8_t tmp = order[i];
          order[i] = order[j];
          order[j] = tmp;
        }
      }
    }
    for (uint8_t rank = 0; rank < snap_.cellCount; ++rank) {
      if (cells_[order[rank]].index == targetCellIndex) {
        snap_.rankInBatch = static_cast<uint8_t>(rank + 1u);
        break;
      }
    }
    snap_.topPairA = cells_[order[0]].index;
    if (snap_.cellCount >= 2) {
      const CellRecord& c0 = cells_[order[0]];
      const CellRecord& c1 = cells_[order[1]];
      snap_.topPairB = c1.index;
      snap_.topPairLoadMv = clampU16((static_cast<int64_t>(c0.vLoad2500DeciMv) + c1.vLoad2500DeciMv + 5) / 10);
      snap_.topPairSpreadDeciMohm = c0.rHoldDeciMohm >= c1.rHoldDeciMohm
                                        ? (c0.rHoldDeciMohm - c1.rHoldDeciMohm)
                                        : (c1.rHoldDeciMohm - c0.rHoldDeciMohm);
    }
    if (snap_.cellCount >= 3) snap_.secondPairA = cells_[order[2]].index;
    if (snap_.cellCount >= 4) snap_.secondPairB = cells_[order[3]].index;
  }

  void raiseError(ErrorCode code) {
    loadActive_ = false;
    newRecord_ = false;
    snap_.state = State::Error;
    snap_.errorCode = code;
    snap_.progress = 0;
    snap_.liveCurrentMa = 0;
    removeArmed_ = false;
    pendingBeep_ = BeepEvent::ErrorTriple;
    snap_.revision += 1;
    resetPhaseAccum();
    updateFlags();
  }

  void updateFlags() {
    snap_.flags = (adsOk_ ? kFlagAdsOk : 0u) |
                  (inaOk_ ? kFlagInaOk : 0u) |
                  (mos1Active() ? kFlagMos1On : 0u) |
                  (mos2Active() ? kFlagMos2On : 0u) |
                  (newRecord_ ? kFlagNewRecord : 0u) |
                  (snap_.state == State::Error ? kFlagFault : 0u) |
                  (lowDriveWarn_ ? kFlagLowDriveWarn : 0u);
  }

  static constexpr size_t kBucketSlots = 40;
  Snapshot snap_{};
  CellRecord cells_[kMaxBatchCells]{};
  SettleBucket buckets_[kBucketSlots]{};
  WindowAccum accA_{};
  WindowAccum accB_{};

  uint32_t phaseStartMs_ = 0;
  uint32_t loadOnSinceMs_ = 0;
  uint32_t removeSinceMs_ = 0;
  int32_t prevVDeciMv_ = 0;

  uint16_t vocRunDeciMv_ = 0;
  int16_t ambientRunDeciC_ = 250;
  uint16_t v1RunDeciMv_ = 0;
  uint16_t i1RunMa_ = 0;
  uint16_t vFastRunDeciMv_ = 0;
  uint16_t iFastRunMa_ = 0;
  uint16_t vHoldRunDeciMv_ = 0;
  uint16_t iHoldRunMa_ = 0;
  uint16_t rBurstRunDeciMohm_ = 0;
  uint16_t rHoldRunDeciMohm_ = 0;
  uint16_t vLoad2500RunDeciMv_ = 0;
  uint16_t sagRunDeciMv_ = 0;

  BeepEvent pendingBeep_ = BeepEvent::None;
  bool adsOk_ = true;
  bool inaOk_ = true;
  bool loadActive_ = false;
  bool hasPrevV_ = false;
  bool awaitRemoval_ = false;
  bool removeArmed_ = false;
  bool newRecord_ = false;
  bool lowDriveWarn_ = false;
};

}  // namespace batt
