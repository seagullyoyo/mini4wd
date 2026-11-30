#pragma once
#include <cstdint>
#include <cstring>
#include <cstdio>
#include <map>
#include <string>
#include <vector>
class Preferences {
  std::string ns;
 public:
  static inline std::map<std::string,std::vector<uint8_t>> values;
  static inline bool failWrite=false;
  bool begin(const char* name,bool){ns=std::string(name)+":";return true;}
  bool isKey(const char* k){return values.count(ns+k);}
  size_t getBytesLength(const char* k){auto it=values.find(ns+k);return it==values.end()?0:it->second.size();}
  size_t getBytes(const char* k,void* b,size_t n){auto it=values.find(ns+k);if(it==values.end() || it->second.size()!=n)return 0;memcpy(b,it->second.data(),n);return n;}
  size_t putBytes(const char* k,const void* b,size_t n){if(failWrite)return 0;values[ns+k]=std::vector<uint8_t>((const uint8_t*)b,(const uint8_t*)b+n);return n;}
  bool remove(const char* k){return values.erase(ns+k);}
};
