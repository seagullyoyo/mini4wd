#include <cassert>
#include "../include/HistoryStore.h"
int main(){
  HistoryStore store;assert(store.begin(0x010203040506));assert(store.count==0);
  RaceTimer t;t.reset(4);t.start(100);t.lap(1100);t.finish(1600);
  assert(store.save(t));assert(store.save(t));assert(store.count==1);
  uint8_t b[128];assert(store.next(b));assert(b[0]==1 && b[1]==1);
  uint32_t oldCRC=HistoryStore::get32(b+124);
  assert(!store.acknowledge(4,oldCRC^1));assert(store.count==1);
  HistoryStore rebooted;assert(rebooted.begin(0x010203040506));assert(rebooted.count==1);
  assert(rebooted.acknowledge(4,HistoryStore::get32(b+124)));assert(rebooted.count==0);
  assert(rebooted.acknowledge(4,0)); // Retried ACK after deletion.
  for(unsigned i=1;i<=HistoryStore::Capacity;++i){t.reset(i);t.start(0);t.finish(1234);assert(rebooted.save(t));}
  t.reset(999);t.start(0);t.finish(1234);assert(!rebooted.save(t));assert(rebooted.count==HistoryStore::Capacity);
  assert(rebooted.next(b));assert(HistoryStore::get32(b+4)==1);
  assert(rebooted.acknowledge(1,HistoryStore::get32(b+124)));
  Preferences::failWrite=true;assert(!rebooted.save(t));assert(!rebooted.contains(999));
  Preferences::failWrite=false;assert(rebooted.save(t));
  Preferences::values["race-outbox:r00"][8]^=1;
  assert(!rebooted.next(b));assert(b[0]==2); // Corruption cannot be imported or silently discarded.
}
