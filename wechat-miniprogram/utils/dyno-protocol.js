const SERVICE = "8d53dc2d-1db7-4cd3-868b-8a527460aa84";
const TX = "8d53dc2e-1db7-4cd3-868b-8a527460aa84";
const RX = "8d53dc2f-1db7-4cd3-868b-8a527460aa84";
const OPS = { sync: 0, start: 1, stop: 2, reset: 3, startUnloaded: 4, startLoaded: 5 };
const STATES = ["idle", "unloaded", "loaded", "done", "error"];

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const b of bytes) {
    crc ^= b;
    for (let i = 0; i < 8; i += 1) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (~crc) >>> 0;
}

function command(op, state, id) {
  if (!Object.prototype.hasOwnProperty.call(OPS, op)) throw new Error("未知测速台命令");
  const bytes = new Uint8Array(16);
  const view = new DataView(bytes.buffer);
  bytes[0] = 0x44;
  bytes[1] = 1;
  bytes[2] = OPS[op];
  view.setUint32(4, state ? state.runId : 0, true);
  view.setUint32(8, state ? state.revision : 0, true);
  view.setUint32(12, id >>> 0, true);
  return bytes.buffer;
}

function decode(buffer) {
  if (!buffer || buffer.byteLength !== 32) throw new Error("测速台数据长度异常");
  const bytes = new Uint8Array(buffer);
  const v = new DataView(buffer);
  const checksum = v.getUint32(28, true);
  if (crc32(bytes.slice(0, 28)) !== checksum) throw new Error("测速台数据校验失败");
  const state = STATES[bytes[0]];
  const result = bytes[1];
  const flags = bytes[2];
  const progress = bytes[3];
  if (!state || result > 2 || progress > 100) throw new Error("测速台状态异常");
  const unloadedRpm = v.getUint16(18, true);
  const loadedRpm = v.getUint16(20, true);
  const unloadedCurrentMa = v.getUint16(22, true);
  const loadedCurrentMa = v.getUint16(24, true);
  const voltageMv = v.getUint16(26, true);
  return {
    state,
    result,
    inaOk: Boolean(flags & 0x01),
    loadActive: Boolean(flags & 0x02),
    motorActive: Boolean(flags & 0x04),
    progress,
    runId: v.getUint32(4, true),
    revision: v.getUint32(8, true),
    commandId: v.getUint32(12, true),
    liveRpm: v.getUint16(16, true),
    unloadedRpm,
    loadedRpm,
    unloadedCurrentMa,
    loadedCurrentMa,
    voltageMv,
    unloadedCurrent: unloadedCurrentMa ? Number((unloadedCurrentMa / 1000).toFixed(2)) : null,
    loadedCurrent: loadedCurrentMa ? Number((loadedCurrentMa / 1000).toFixed(2)) : null,
    voltage: voltageMv ? Number((voltageMv / 1000).toFixed(2)) : null,
    torqueRatio: unloadedRpm > 0 && loadedRpm > 0 ? Number((loadedRpm / unloadedRpm * 100).toFixed(1)) : null,
  };
}

class Assembler {
  constructor() {
    this.frame = null;
    this.parts = [];
    this.at = 0;
  }

  push(buffer, now = Date.now()) {
    const b = new Uint8Array(buffer);
    if (b.length !== 20 || b[0] !== 0x44 || b[1] !== 1 || b[3] > 1) return null;
    if (this.frame !== b[2] || now - this.at > 2000) {
      this.frame = b[2];
      this.parts = [];
    }
    this.at = now;
    this.parts[b[3]] = b.slice(4);
    if (!this.parts[0] || !this.parts[1]) return null;
    const joined = new Uint8Array(32);
    joined.set(this.parts[0], 0);
    joined.set(this.parts[1], 16);
    this.parts = [];
    return decode(joined.buffer);
  }
}

function toFormFields(snapshot, existingNotes = "", currentForm = null) {
  const tag = snapshot.voltage != null ? `测速台 ${snapshot.voltage.toFixed(2)}V 实测` : "测速台实测";
  const baseNotes = String(existingNotes || "").trim();
  const notes = baseNotes
    ? (baseNotes.includes("测速台") ? baseNotes : `${baseNotes}；${tag}`)
    : tag;
  const keep = (val, fallback) => (val !== "" ? val : (fallback == null ? "" : String(fallback)));
  return {
    unloadedRpm: keep(snapshot.unloadedRpm > 0 ? String(snapshot.unloadedRpm) : "", currentForm && currentForm.unloadedRpm),
    current: keep(snapshot.unloadedCurrent != null ? snapshot.unloadedCurrent.toFixed(2) : "", currentForm && currentForm.current),
    loadedRpm: keep(snapshot.loadedRpm > 0 ? String(snapshot.loadedRpm) : "", currentForm && currentForm.loadedRpm),
    loadedCurrent: keep(snapshot.loadedCurrent != null ? snapshot.loadedCurrent.toFixed(2) : "", currentForm && currentForm.loadedCurrent),
    notes,
  };
}

module.exports = { SERVICE, TX, RX, OPS, STATES, crc32, command, decode, Assembler, toFormFields };
