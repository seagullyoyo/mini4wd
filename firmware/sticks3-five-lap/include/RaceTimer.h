#pragma once
#include <stdint.h>

// All timing is owned by the device. uint32 subtraction handles millis wrap.
struct RaceTimer {
  enum State : uint8_t { Idle, Running, Finished };
  State state = Idle;
  uint32_t raceId = 0, revision = 0, startedAt = 0, total = 0;
  uint32_t laps[5] = {};
  uint8_t count = 0;
  uint32_t elapsed(uint32_t now) const { return state == Running ? now - startedAt : total; }
  void reset(uint32_t id) { *this = RaceTimer(); raceId = id; }
  bool start(uint32_t now) {
    if (state != Idle) return false;
    state = Running; startedAt = now; ++revision; return true;
  }
  bool lap(uint32_t now) {
    if (state != Running || count >= 5) return false;
    uint32_t previous = 0;
    for (uint8_t i = 0; i < count; ++i) previous += laps[i];
    total = elapsed(now);
    laps[count++] = total - previous;
    if (count == 5) state = Finished;
    ++revision; return true;
  }
  bool finish(uint32_t now) {
    if (state != Running) return false;
    total = elapsed(now); state = Finished; ++revision; return true;
  }
};
