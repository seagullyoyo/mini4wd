#include "dyno_core.h"

#include <cassert>
#include <cstdio>

namespace {

void checkFraming(const dyno::Snapshot& s, uint8_t seq) {
  uint8_t pkts[dyno::kPacketCount][20]{};
  dyno::encodePackets(s, seq, pkts);

  uint8_t joined[dyno::kSnapshotBytes]{};
  for (uint8_t i = 0; i < dyno::kPacketCount; ++i) {
    assert(pkts[i][0] == dyno::kMagic);
    assert(pkts[i][1] == dyno::kVersion);
    assert(pkts[i][2] == seq);
    assert(pkts[i][3] == i);
    std::memcpy(joined + i * 16, pkts[i] + 4, 16);
  }
  assert(dyno::crc32(joined, 60) == dyno::readU32(joined + 60));
}

// Unified Step 1: 4x pulse consistency (0..2.25s) -> seamless steady cruise (2.4..9.0s) -> single coast + BEMF.
void testUnifiedUnloadedPipeline() {
  dyno::DynoEngine eng;
  const uint8_t startCmd[16] = {dyno::kMagic, dyno::kVersion,
                                static_cast<uint8_t>(dyno::CommandOp::StartUnloaded),
                                0, 0, 0, 0, 0, 0, 0, 0, 0, 7, 0, 0, 0};
  assert(eng.handleCommand(startCmd, sizeof(startCmd), 1000));
  assert(eng.snapshot().state == dyno::State::Unloaded);
  assert(eng.snapshot().commandId == 7);

  const uint16_t peaks[4] = {31800, 31850, 31790, 31830};  // spread = 60 RPM
  for (uint32_t t = 100; t <= dyno::kUnloadedDurationMs; t += 100) {
    eng.update(1000 + t);
    const bool on = eng.motorActive();
    const uint8_t cycle = t < dyno::kPulseWindowEndMs ? static_cast<uint8_t>(t / dyno::kPulseCycleMs) : 3;
    const uint16_t rpm = t < dyno::kPulseWindowEndMs ? (on ? peaks[cycle] : 29400) : 31820;
    dyno::Sample s{};
    s.rpm = s.instRpm = rpm;
    s.currentMa = on ? 590 : 0;
    s.voltageMv = 3000;
    s.vibrationCg = 14;
    s.revJitterRpm = 28;
    s.bemfMv = eng.bemfWindow(1000 + t) ? 2680 : 0;
    s.inaOk = s.imuOk = true;
    eng.tick(1000 + t, s);
  }

  // At 9.0s power cuts once into Coast; pulse spread & steady readings are already locked
  assert(eng.snapshot().state == dyno::State::Coast);
  assert(!eng.motorActive());
  assert(eng.snapshot().pulseCyclesDone == 4);
  assert(eng.snapshot().pulseSpreadRpm == 60);
  assert(eng.snapshot().unloadedRpm == 31820);
  assert(eng.snapshot().unloadedCurrentMa == 590);
  assert(eng.snapshot().steadyVibCg == 14);
  assert(eng.snapshot().revJitterRpm == 28);

  // Coast from 31,820 down to 4,000 RPM across 1.6s while sampling zero-current BEMF (90.0 mV/kRPM)
  const uint32_t coastStart = 1000 + dyno::kUnloadedDurationMs;
  for (uint32_t dt = 100; dt <= 2000; dt += 100) {
    const uint16_t rpm = static_cast<uint16_t>(31820 - dt * 15);
    dyno::Sample s{};
    s.rpm = s.instRpm = rpm;
    s.inaOk = s.imuOk = true;
    if (eng.bemfWindow(coastStart + dt) && rpm >= dyno::kBemfMinRpm) {
      s.bemfMv = static_cast<uint16_t>((static_cast<uint32_t>(rpm) * 90u) / 1000u);
    }
    eng.tick(coastStart + dt, s);
    if (eng.snapshot().state == dyno::State::Done) break;
  }

  const auto& done = eng.snapshot();
  assert(done.state == dyno::State::Done);
  assert(done.coastMs >= 1300 && done.coastMs <= 1400);
  assert(done.magnetKeDeci >= 895 && done.magnetKeDeci <= 915);
  checkFraming(done, 1);

  // Starting Step 2 (Loaded) increments runId and clears previous run fields cleanly
  assert(eng.start(dyno::State::Loaded, 20000, 8));
  assert(eng.snapshot().runId == 2);
  assert(eng.snapshot().unloadedRpm == 0);
  assert(eng.loadActive());
  assert(eng.loadPwmPct() == dyno::kMidLoadPwmPct);

  for (uint32_t t = 100; t <= dyno::kLoadedTotalMs; t += 100) {
    const bool heavy = t >= dyno::kLoadedStageSwitchMs;
    dyno::Sample s{};
    s.rpm = s.instRpm = heavy ? 23300 : 27100;
    s.currentMa = heavy ? 3850 : 2240;
    s.voltageMv = 2990;
    s.inaOk = true;
    eng.tick(20000 + t, s);
  }
  assert(eng.snapshot().state == dyno::State::Done);
  assert(eng.snapshot().loadedRpm == 27100);
  assert(eng.snapshot().heavyRpm == 23300);
  checkFraming(eng.snapshot(), 2);

  // Reset clears readings while preserving runId monotonicity
  eng.reset(9);
  assert(eng.snapshot().state == dyno::State::Idle);
  assert(eng.snapshot().runId == 2);
  assert(eng.snapshot().loadedRpm == 0);
}

}  // namespace

int main() {
  testUnifiedUnloadedPipeline();
  std::puts("test_dyno_core v3 (unified pipeline): ALL PASSED");
  return 0;
}
