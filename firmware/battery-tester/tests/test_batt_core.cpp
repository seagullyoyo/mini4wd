#include <cassert>
#include <cstdio>

#include "batt_core.h"

namespace {

using namespace batt;

// Simulate inserting a realistic AA dry cell whose terminal voltage & current respond to actual MOSFET states.
void runIdealCell(BattEngine& eng, uint32_t& tMs, int32_t vocDeciMv, int32_t rBurstDeciMohm, int32_t rHoldDeciMohm,
                  int32_t recOffsetDeciMv = 1950, int16_t tempDeciC = 248) {
  const uint16_t i1Ma = 680;
  const uint16_t i2Ma = 2680;
  const int32_t v1DeciMv = vocDeciMv - (static_cast<int32_t>(i1Ma) * rBurstDeciMohm) / 1000;
  const int32_t dIMa = static_cast<int32_t>(i2Ma - i1Ma);
  const int32_t vFastDeciMv = v1DeciMv - (dIMa * rBurstDeciMohm) / 1000;
  const int32_t vHoldDeciMv = v1DeciMv - (dIMa * rHoldDeciMohm) / 1000;

  uint32_t heavyStartMs = 0;
  bool sawStartBeep = false;
  bool everHeavy = false;

  for (int step = 0; step < 220; ++step) {
    tMs += 10;
    Sample s{};
    s.ambientDeciC = tempDeciC;
    if (eng.mos1Active() && !eng.mos2Active()) {
      s.currentMa = i1Ma;
      s.voltageDeciMv = v1DeciMv;
    } else if (eng.mos1Active() && eng.mos2Active()) {
      if (!everHeavy) {
        everHeavy = true;
        heavyStartMs = tMs;
      }
      const uint32_t el = tMs - heavyStartMs;
      s.currentMa = i2Ma;
      if (el <= 80) {
        s.voltageDeciMv = vFastDeciMv;
      } else if (el < 620) {
        s.voltageDeciMv = vFastDeciMv - ((vFastDeciMv - vHoldDeciMv) * static_cast<int32_t>(el - 80)) / (620 - 80);
      } else {
        s.voltageDeciMv = vHoldDeciMv;
      }
    } else if (everHeavy) {
      s.currentMa = 0;
      s.voltageDeciMv = vHoldDeciMv + recOffsetDeciMv;
    } else {
      s.currentMa = 0;
      s.voltageDeciMv = vocDeciMv + (step % 2 == 0 ? 1 : -1);
    }

    eng.tick(tMs, s);
    if (!sawStartBeep && eng.snapshot().state == State::Ocv) {
      assert(eng.consumeBeep() == BeepEvent::LockedStart);
      sawStartBeep = true;
    }
    if (eng.snapshot().state == State::Done) break;
  }
  assert(sawStartBeep && everHeavy);
  assert(eng.snapshot().state == State::Done);
  assert(!eng.mos1Active() && !eng.mos2Active());
}

void removeCell(BattEngine& eng, uint32_t& tMs) {
  for (int i = 0; i < 25; ++i) {
    tMs += 10;
    eng.tick(tMs, Sample{0, 0, 248, true, true});
  }
  assert(eng.snapshot().state == State::Idle);
}

void testContactBounceGate() {
  BattEngine eng;
  uint32_t t = 100;
  // Finger wobbling probe for 500ms with 2.5mV (25 deciMv) contact bounce -> must NOT fire pulse!
  for (int i = 0; i < 50; ++i) {
    t += 10;
    const int32_t wobble = (i % 2 == 0) ? 16300 : 16275;
    eng.tick(t, Sample{wobble, 0, 250, true, true});
    assert(eng.snapshot().state == State::Settling);
    assert(!eng.pulseActive());
  }
  // Finger releases: rock-steady 1.6300 V for 360ms -> must lock into Ocv!
  for (int i = 0; i < 37; ++i) {
    t += 10;
    eng.tick(t, Sample{16300, 0, 250, true, true});
  }
  assert(eng.snapshot().state == State::Ocv);
}

void testSafetyGuards() {
  BattEngine eng;
  uint32_t t = 500;

  // 1. Reverse-polarity insertion (-1.62 V) -> immediate ReversePolarity error, MOSFETs OFF
  eng.tick(t, Sample{-16200, 0, 250, true, true});
  assert(eng.snapshot().state == State::Error);
  assert(eng.snapshot().errorCode == ErrorCode::ReversePolarity);
  assert(!eng.pulseActive());
  assert(eng.consumeBeep() == BeepEvent::ErrorTriple);
  removeCell(eng, t);

  // 2. Accidental 14500 Li-ion cell insertion (3.85 V > 1.95 V) -> blocked BEFORE switching MOSFETs!
  t += 10;
  eng.tick(t, Sample{38500, 0, 250, true, true});
  assert(eng.snapshot().state == State::Error);
  assert(eng.snapshot().errorCode == ErrorCode::OverVoltage);
  assert(!eng.pulseActive());
  removeCell(eng, t);

  // 3. Outer Force probe ring not touching (0 mA during Preload) -> OpenLoadFault
  for (int i = 0; i < 48; ++i) {
    t += 10;
    eng.tick(t, Sample{16280, 0, 250, true, true});
  }
  assert(eng.snapshot().state == State::Preload);
  for (int i = 0; i < 20; ++i) {
    t += 10;
    eng.tick(t, Sample{16280, 5, 250, true, true});  // Only 5mA (< 120mA threshold)
  }
  assert(eng.snapshot().state == State::Error);
  assert(eng.snapshot().errorCode == ErrorCode::OpenLoadFault);
  assert(!eng.pulseActive());
  removeCell(eng, t);
}

void testPrecisionMetricsBatchRankingAndUndo() {
  BattEngine eng;
  uint32_t t = 1000;

  // Cell #1: normal Sam's Club cell (OCV 1.6300V, R_burst 95.0 mOhm, R_hold 110.0 mOhm)
  runIdealCell(eng, t, 16300, 950, 1100);
  const Snapshot s1 = eng.snapshot();
  assert(s1.cellIndex == 1 && s1.cellCount == 1);
  assert(s1.vocDeciMv == 16300);
  assert(s1.rBurstDeciMohm >= 948 && s1.rBurstDeciMohm <= 952);
  assert(s1.rHoldDeciMohm >= 1098 && s1.rHoldDeciMohm <= 1102);
  // Expected V@2.50A: V1 = 16300 - 0.68*950 = 15654; V@2.50A = 15654 - (2.50 - 0.68)*1100 = 15654 - 2002 = 13652 (1.3652V)
  assert(s1.vLoad2500DeciMv >= 13648 && s1.vLoad2500DeciMv <= 13656);
  assert(eng.consumeBeep() == BeepEvent::DoneNormal);
  removeCell(eng, t);

  // Cell #2: softer cell (OCV 1.6260V, R_burst 102.0 mOhm, R_hold 122.0 mOhm)
  runIdealCell(eng, t, 16260, 1020, 1220);
  assert(eng.snapshot().rankInBatch == 2);
  assert(eng.consumeBeep() == BeepEvent::DoneNormal);
  removeCell(eng, t);

  // Cell #3: monster ceiling cell (OCV 1.6340V, R_burst 86.0 mOhm, R_hold 98.0 mOhm) -> breaks box record!
  runIdealCell(eng, t, 16340, 860, 980);
  assert(eng.snapshot().rankInBatch == 1);
  assert((eng.snapshot().flags & kFlagNewRecord) != 0);
  assert(eng.consumeBeep() == BeepEvent::DoneNewRecord);
  assert(eng.snapshot().topPairA == 3 && eng.snapshot().topPairB == 1);
  removeCell(eng, t);

  // Cell #4: second monster ceiling cell (OCV 1.6330V, R_burst 88.0 mOhm, R_hold 100.0 mOhm)
  runIdealCell(eng, t, 16330, 880, 1000);
  assert(eng.snapshot().cellCount == 4);
  // Top ceiling pair must be #3 + #4; second pair must be #1 + #2
  assert(eng.snapshot().topPairA == 3 && eng.snapshot().topPairB == 4);
  assert(eng.snapshot().secondPairA == 1 && eng.snapshot().secondPairB == 2);
  // Expected topPairLoadMv: ~1397.1 mV + ~1391.2 mV = ~2788 mV
  assert(eng.snapshot().topPairLoadMv >= 2784 && eng.snapshot().topPairLoadMv <= 2792);
  removeCell(eng, t);

  // UndoLast (#4 discarded) -> top pair reverts to #3 + #1
  assert(eng.undoLast(77));
  assert(eng.snapshot().cellCount == 3);
  assert(eng.snapshot().topPairA == 3 && eng.snapshot().topPairB == 1);

  // Grid mapping check on 4x6 Sam's Club box: #7 -> Row 2, Col 1
  const GridCoord g7 = slotToGrid(7, 4, 6);
  assert(g7.row == 2 && g7.col == 1);
  const GridCoord g24 = slotToGrid(24, 4, 6);
  assert(g24.row == 4 && g24.col == 6);
}

void testBlePacketsAndCommands() {
  BattEngine eng;
  uint32_t t = 5000;
  runIdealCell(eng, t, 16310, 920, 1060);

  uint8_t pkts[kPacketCount][20];
  encodePackets(eng.snapshot(), 9, pkts);
  assert(pkts[0][0] == 0x42 && pkts[0][1] == 1 && pkts[0][2] == 9 && pkts[0][3] == 0);
  assert(pkts[3][3] == 3);

  uint8_t raw[kSnapshotBytes];
  for (size_t i = 0; i < kPacketCount; ++i) std::memcpy(raw + i * 16, pkts[i] + 4, 16);
  assert(crc32(raw, 60) == readU32(raw + 60));

  // SetGrid command (2x12 = 0x2C)
  uint8_t cmd[16]{};
  cmd[0] = kMagic;
  cmd[1] = kVersion;
  cmd[2] = static_cast<uint8_t>(CommandOp::SetGrid);
  cmd[3] = 0x2Cu;
  writeU32(cmd + 12, 888u);
  assert(eng.handleCommand(cmd, 16, t));
  assert(eng.snapshot().gridRows == 2 && eng.snapshot().gridCols == 12);
  assert(eng.snapshot().commandId == 888u);
}

}  // namespace

int main() {
  testContactBounceGate();
  testSafetyGuards();
  testPrecisionMetricsBatchRankingAndUndo();
  testBlePacketsAndCommands();
  std::puts("ALL BATT_CORE C++17 TESTS PASSED");
  return 0;
}
