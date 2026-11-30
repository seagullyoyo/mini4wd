#include <cassert>
#include <cstdio>
#include <cstring>
#include "dyno_core.h"

int main() {
  using namespace dyno;

  // 1. RPM calculation
  assert(computeRpm(50, 100, 1) == 30000);
  assert(computeRpm(100, 100, 2) == 30000);
  assert(computeRpm(0, 100, 1) == 0);
  assert(computeRpm(50, 0, 1) == 0);

  // 2. Full automated 6s run: Idle -> Unloaded (3s) -> Loaded (3s) -> Done
  DynoEngine eng;
  assert(!eng.motorActive());
  assert(!eng.loadActive());
  assert(eng.start(1000, 42));
  assert(eng.snapshot().state == State::Unloaded);
  assert(eng.motorActive());
  assert(!eng.loadActive());

  // Ramp-up sample (before 1800ms settle) should not pollute steady-state average
  eng.tick(1500, {15000, 400, 3000, true});
  eng.tick(3000, {32000, 620, 3002, true});
  eng.tick(3500, {32200, 640, 3004, true});
  // Complete unloaded phase at t = 4000ms
  eng.tick(4000, {32100, 630, 3000, true});
  assert(eng.snapshot().state == State::Loaded);
  assert(eng.motorActive());
  assert(eng.loadActive());
  assert(eng.snapshot().unloadedRpm == 32100);
  assert(eng.snapshot().unloadedCurrentMa == 630);

  // Loaded phase: settle + steady samples
  eng.tick(4500, {29000, 1100, 2995, true});
  eng.tick(6000, {26000, 1340, 2998, true});
  eng.tick(6500, {26200, 1360, 3002, true});
  eng.tick(7000, {26100, 1350, 3000, true});
  assert(eng.snapshot().state == State::Done);
  assert(!eng.motorActive());
  assert(!eng.loadActive());
  assert(eng.snapshot().loadedRpm == 26100);
  assert(eng.snapshot().loadedCurrentMa == 1350);
  assert(eng.snapshot().voltageMv == 3000);
  assert(eng.snapshot().progress == 100);

  // 3. BLE 2-packet framing + CRC-32 integrity
  uint8_t p0[20], p1[20], raw[32];
  encodePackets(eng.snapshot(), 7, p0, p1);
  assert(p0[0] == kMagic && p0[1] == kVersion && p0[2] == 7 && p0[3] == 0);
  assert(p1[0] == kMagic && p1[1] == kVersion && p1[2] == 7 && p1[3] == 1);
  std::memcpy(raw, p0 + 4, 16);
  std::memcpy(raw + 16, p1 + 4, 16);
  assert(readU32(raw + 28) == crc32(raw, 28));

  // 4. Command handling (start rejected while running, stop cuts power immediately)
  uint8_t cmd[16] = {};
  cmd[0] = kMagic;
  cmd[1] = kVersion;
  cmd[2] = static_cast<uint8_t>(CommandOp::Start);
  writeU32(cmd + 12, 99);
  assert(eng.handleCommand(cmd, sizeof(cmd), 8000));
  assert(eng.snapshot().state == State::Unloaded);
  assert(eng.snapshot().commandId == 99);

  // Second start while running -> Rejected
  writeU32(cmd + 12, 100);
  assert(eng.handleCommand(cmd, sizeof(cmd), 8100));
  assert(eng.snapshot().result == CommandResult::Rejected);
  assert(eng.motorActive());

  // Stop command -> cuts motor immediately
  cmd[2] = static_cast<uint8_t>(CommandOp::Stop);
  writeU32(cmd + 12, 101);
  assert(eng.handleCommand(cmd, sizeof(cmd), 8200));
  assert(eng.snapshot().state == State::Idle);
  assert(!eng.motorActive());
  assert(!eng.loadActive());

  // 5. Manual separate single-phase unloaded & loaded runs (no MOSFET)
  cmd[2] = static_cast<uint8_t>(CommandOp::StartUnloaded);
  writeU32(cmd + 12, 102);
  assert(eng.handleCommand(cmd, sizeof(cmd), 10000));
  assert(eng.snapshot().state == State::Unloaded);
  eng.tick(11000, {33000, 650, 3000, true});
  eng.tick(12000, {33200, 670, 3000, true});
  assert(eng.snapshot().state == State::Done);
  assert(eng.snapshot().unloadedRpm == 33100);
  assert(eng.snapshot().unloadedCurrentMa == 660);

  cmd[2] = static_cast<uint8_t>(CommandOp::StartLoaded);
  writeU32(cmd + 12, 103);
  assert(eng.handleCommand(cmd, sizeof(cmd), 13000));
  assert(eng.snapshot().state == State::Loaded);
  eng.tick(14000, {27000, 1400, 2998, true});
  eng.tick(15000, {27200, 1420, 3002, true});
  assert(eng.snapshot().state == State::Done);
  assert(eng.snapshot().unloadedRpm == 33100); // preserved!
  assert(eng.snapshot().loadedRpm == 27100);
  assert(eng.snapshot().loadedCurrentMa == 1410);

  std::printf("test_dyno_core: ALL PASSED\n");
  return 0;
}
