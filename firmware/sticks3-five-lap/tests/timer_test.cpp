#include <cassert>
#include "../include/RaceTimer.h"
int main() {
  RaceTimer t; t.reset(42);
  assert(!t.lap(0)); assert(!t.finish(0)); assert(t.start(100)); assert(!t.start(200));
  for (unsigned i = 1; i <= 5; ++i) assert(t.lap(100 + 1234 * i));
  assert(t.state == RaceTimer::Finished && t.count == 5 && t.elapsed(999999) == 6170);
  for (auto lap : t.laps) assert(lap == 1234);
  assert(!t.lap(8000)); assert(t.revision == 6);
  t.reset(43); assert(t.state == RaceTimer::Idle && t.count == 0 && t.revision == 0);
  t.start(0xfffffff0u); assert(t.lap(0x20u)); assert(t.laps[0] == 48);
  assert(t.finish(0x40u)); assert(t.total == 80 && t.count == 1);
  t.reset(44); t.start(1); t.finish(2); assert(t.total == 1 && t.count == 0);
}
