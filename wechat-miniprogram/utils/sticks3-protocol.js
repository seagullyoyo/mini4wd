const SERVICE = "8d53dc1d-1db7-4cd3-868b-8a527460aa84";
const TX = "8d53dc1e-1db7-4cd3-868b-8a527460aa84";
const RX = "8d53dc1f-1db7-4cd3-868b-8a527460aa84";
const OPS = { sync: 0, start: 1, lap: 2, finish: 3, reset: 4, historyNext: 5, historyAck: 6 };

function command(op, state, id) {
  if (!Object.prototype.hasOwnProperty.call(OPS, op)) throw new Error("未知设备命令");
  const bytes = new Uint8Array(16), view = new DataView(bytes.buffer);
  bytes[0] = 0x35; bytes[1] = 1; bytes[2] = OPS[op];
  view.setUint32(4, state ? state.raceId : 0, true);
  view.setUint32(8, state ? state.revision : 0, true);
  view.setUint32(12, id, true);
  return bytes.buffer;
}

function decode(buffer) {
  if (buffer.byteLength !== 40) throw new Error("设备数据长度异常");
  const v = new DataView(buffer), statuses = ["idle", "running", "finished"];
  const status = statuses[v.getUint8(0)], count = v.getUint8(1);
  if (!status || count > 5 || v.getUint8(2) > 100 || v.getUint8(3) > 2) throw new Error("设备数据异常");
  const elapsedMs = v.getUint32(12, true), laps = [];
  for (let i = 0; i < 5; i += 1) {
    const ms = v.getUint32(16 + i * 4, true);
    if (i < count) laps.push(ms);
    else if (ms) throw new Error("设备圈数异常");
  }
  const sum = laps.reduce((a, b) => a + b, 0);
  if (sum > elapsedMs || (status === "idle" && (count || elapsedMs)) || (status === "running" && count === 5) || (count === 5 && sum !== elapsedMs)) throw new Error("设备时间异常");
  return { status, count, battery: v.getUint8(2), result: v.getUint8(3), raceId: v.getUint32(4, true), revision: v.getUint32(8, true), elapsedMs, laps, commandId: v.getUint32(36, true) };
}

class Assembler {
  constructor() { this.frame = null; this.parts = []; this.at = 0; }
  push(buffer, now = Date.now()) {
    const b = new Uint8Array(buffer);
    if (b[0] !== 0x35 || b[1] !== 1 || b[3] > 2 || b.length !== (b[3] === 2 ? 12 : 20)) return null;
    if (this.frame !== b[2] || now - this.at > 2000) { this.frame = b[2]; this.parts = []; }
    this.at = now; this.parts[b[3]] = b.slice(4);
    if (!this.parts[0] || !this.parts[1] || !this.parts[2]) return null;
    const joined = new Uint8Array(40);
    this.parts.forEach((part, index) => joined.set(part, index * 16));
    this.parts = [];
    return decode(joined.buffer);
  }
}

function toTimer(state, deviceId, now = Date.now()) {
  let cumulative = 0;
  return {
    status: state.status, elapsedMs: state.elapsedMs, startedAt: state.status === "running" ? now : 0,
    finishedAt: state.status === "finished" ? new Date(now).toISOString() : "",
    source: "sticks3", deviceId, hardwareRaceId: state.raceId,
    laps: state.laps.map((ms) => {
      cumulative += ms;
      return { durationMs: ms, durationTenths: Math.floor(cumulative / 100) - Math.floor((cumulative - ms) / 100), at: "" };
    }),
  };
}
module.exports = { SERVICE, TX, RX, OPS, command, decode, Assembler, toTimer };

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const b of bytes) { crc ^= b; for (let i=0;i<8;i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0); }
  return (~crc) >>> 0;
}
function decodeHistory(buffer) {
  if(buffer.byteLength !== 128) throw new Error("历史记录长度异常");
  const bytes = new Uint8Array(buffer.slice(0)), v = new DataView(bytes.buffer);
  const type=bytes[0], commandId=v.getUint32(40,true), pendingCount=v.getUint16(38,true);
  if(type===0)return { type:"end", commandId, pendingCount };
  if(type===2)throw new Error("设备缓存读取失败，请保留设备数据并重试");
  if(type!==1 || bytes[1]>5 || bytes[2]>63)throw new Error("历史记录格式异常");
  bytes.fill(0,38,44);
  const checksum=v.getUint32(124,true);
  if(crc32(bytes.slice(0,124))!==checksum)throw new Error("历史记录校验失败，请重新导入");
  const deviceUid=Array.from(bytes.slice(32,38),b=>b.toString(16).padStart(2,"0")).join("");
  const raceId=v.getUint32(4,true), elapsedMs=v.getUint32(8,true), laps=[];
  let sum=0;
  for(let i=0;i<5;i++) { const ms=v.getUint32(12+i*4,true); if(i<bytes[1]){laps.push(ms);sum+=ms;}else if(ms)throw new Error("缓存圈数异常"); }
  if(sum>elapsedMs || (laps.length===5 && sum!==elapsedMs))throw new Error("缓存时间异常");
  const encoded=Array.from(bytes.slice(48,48+bytes[2]),b=>"%"+b.toString(16).padStart(2,"0")).join("");
  let label;try{label=decodeURIComponent(encoded);}catch(_){throw new Error("车辆名称编码异常");}
  return { type:"record", status:"finished", commandId, pendingCount, deviceUid, raceId, elapsedMs, laps, checksum, label };
}
class HistoryAssembler {
  constructor(){this.parts=[];this.frame=null;this.at=0;}
  push(buffer, now=Date.now()) {
    const b=new Uint8Array(buffer);
    if(b.length!==20 || b[0]!==0x36 || b[1]!==1 || b[3]>7)return null;
    if(this.frame!==b[2] || now-this.at>3000){this.parts=[];this.frame=b[2];}
    this.at=now;this.parts[b[3]]=b.slice(4);
    if(Array.from({length:8},(_,i)=>this.parts[i]).some(p=>!p))return null;
    const bytes=new Uint8Array(128);this.parts.forEach((p,i)=>bytes.set(p,i*16));this.parts=[];
    return decodeHistory(bytes.buffer);
  }
}
module.exports.crc32=crc32;
module.exports.decodeHistory=decodeHistory;
module.exports.HistoryAssembler=HistoryAssembler;
