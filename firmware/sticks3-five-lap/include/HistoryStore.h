#pragma once
#include <Preferences.h>
#include "RaceTimer.h"

// Separate NVS namespace: each record is one atomic, checksummed blob.
// No filesystem formatting and no clearing unrelated device settings.
class HistoryStore {
 public:
  static constexpr unsigned Capacity = 50;
  bool ready = false;
  uint16_t count = 0;
  uint8_t device[6] = {};
  Preferences outbox;
  static uint32_t get32(const uint8_t* b) { return uint32_t(b[0]) | uint32_t(b[1])<<8 | uint32_t(b[2])<<16 | uint32_t(b[3])<<24; }
  static void put32(uint8_t* b,uint32_t v) { for(int i=0;i<4;++i)b[i]=(v>>(8*i))&255; }
  static uint32_t checksum(const uint8_t* bytes, size_t length) {
    uint32_t crc=0xffffffff;
    for(size_t i=0;i<length;++i) { crc^=bytes[i]; for(int j=0;j<8;++j)crc=(crc>>1)^((crc&1)?0xedb88320:0); }
    return ~crc;
  }
  static void key(unsigned slot,char* text) { snprintf(text,8,"r%02u",slot); }
  bool begin(uint64_t mac) {
    for(int i=0;i<6;++i)device[i]=(mac>>(i*8))&255;
    ready=outbox.begin("race-outbox",false);if(ready)recount();return ready;
  }
  void recount() {
    count=0;char name[8];for(unsigned i=0;i<Capacity;++i){key(i,name);if(outbox.isKey(name))++count;}
  }
  bool valid(const uint8_t* b) const {
    if(b[0]!=1 || b[1]>5 || b[2]>63 || memcmp(b+32,device,6)!=0 || get32(b+124)!=checksum(b,124))return false;
    uint64_t sum=0;for(int i=0;i<5;++i){uint32_t lap=get32(b+12+i*4);if(i>=b[1] && lap)return false;sum+=lap;}
    return sum<=get32(b+8) && (b[1]!=5 || sum==get32(b+8));
  }
  bool readSlot(unsigned slot,uint8_t* b) {
    char name[8];key(slot,name);
    return outbox.getBytesLength(name)==128 && outbox.getBytes(name,b,128)==128 && valid(b);
  }
  int find(uint32_t id,uint8_t* b) {
    if(!ready)return -1;
    for(unsigned i=0;i<Capacity;++i)if(readSlot(i,b) && get32(b+4)==id)return i;
    return -1;
  }
  bool read(uint32_t id,uint8_t* b) {return find(id,b)>=0;}
  bool contains(uint32_t id) {uint8_t b[128];return read(id,b);}
  bool save(const RaceTimer& race,const char* label="") {
    if(!ready || race.state!=RaceTimer::Finished)return false;
    if(contains(race.raceId))return true;
    if(count>=Capacity)return false;
    char name[8];unsigned slot=0;
    for(;slot<Capacity;++slot){key(slot,name);if(!outbox.isKey(name))break;}
    if(slot==Capacity)return false;
    uint8_t b[128]={};b[0]=1;b[1]=race.count;b[2]=strnlen(label,63);
    put32(b+4,race.raceId);put32(b+8,race.total);
    for(int i=0;i<5;++i)put32(b+12+i*4,race.laps[i]);
    memcpy(b+32,device,6);memcpy(b+48,label,b[2]);put32(b+124,checksum(b,124));
    if(outbox.putBytes(name,b,128)!=128)return false;
    uint8_t verified[128];if(!readSlot(slot,verified) || memcmp(b,verified,128))return false;
    recount();return true;
  }
  bool next(uint8_t* b) {
    memset(b,0,128);if(!ready){b[0]=2;return false;}
    uint8_t candidate[128];char name[8];bool found=false;uint32_t lowest=UINT32_MAX;
    for(unsigned i=0;i<Capacity;++i){
      key(i,name);if(!outbox.isKey(name))continue;
      if(!readSlot(i,candidate)){memset(b,0,128);b[0]=2;return false;}
      uint32_t id=get32(candidate+4);if(!found || id<lowest){memcpy(b,candidate,128);lowest=id;found=true;}
    }
    return true;
  }
  bool acknowledge(uint32_t id,uint32_t crc) {
    if(!ready)return false;
    uint8_t b[128];int slot=find(id,b);
    if(slot<0)return true; // ACK may be repeated after a lost reply.
    if(get32(b+124)!=crc)return false;
    char name[8];key(slot,name);if(!outbox.remove(name))return false;
    recount();return true;
  }
};
