// BLE protocol for the motor dyno. Mirrors firmware/motor-dyno/include/dyno_core.h (v3 unified SOP).
const SERVICE = "8d53dc2d-1db7-4cd3-868b-8a527460aa84";
const TX = "8d53dc2e-1db7-4cd3-868b-8a527460aa84";
const RX = "8d53dc2f-1db7-4cd3-868b-8a527460aa84";
const MAGIC = 0x44;
const VERSION = 3;
const SNAPSHOT_BYTES = 64;
const PACKETS = SNAPSHOT_BYTES / 16;
const OPS = { sync: 0, stop: 2, reset: 3, startUnloaded: 4, startLoaded: 5 };
const STATES = ["idle", "unloaded", "coast", "loaded", "done", "error"];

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
  bytes[0] = MAGIC;
  bytes[1] = VERSION;
  bytes[2] = OPS[op];
  view.setUint32(4, state ? state.runId : 0, true);
  view.setUint32(8, state ? state.revision : 0, true);
  view.setUint32(12, id >>> 0, true);
  return bytes.buffer;
}

const amps = (ma) => (ma ? Number((ma / 1000).toFixed(2)) : null);
const positive = (value) => (value > 0 ? value : null);

function decode(buffer) {
  if (!buffer || buffer.byteLength !== SNAPSHOT_BYTES) throw new Error("测速台数据长度异常");
  const bytes = new Uint8Array(buffer);
  const v = new DataView(buffer);
  if (crc32(bytes.slice(0, 60)) !== v.getUint32(60, true)) throw new Error("测速台数据校验失败");
  const state = STATES[bytes[0]];
  const result = bytes[1];
  const flags = bytes[2];
  const progress = bytes[3];
  if (!state || result > 2 || progress > 100) throw new Error("测速台状态异常");
  const u16 = (offset) => v.getUint16(offset, true);
  const imuOk = Boolean(flags & 0x10);
  const voltageMv = u16(40);
  const coastMs = u16(36);
  const steadyVibCg = u16(38);
  const keDeci = u16(48);
  const pulseCyclesDone = bytes[43];
  return {
    state,
    result,
    progress,
    inaOk: Boolean(flags & 0x01),
    loadActive: Boolean(flags & 0x02),
    motorActive: Boolean(flags & 0x04),
    heavyStage: Boolean(flags & 0x08),
    imuOk,
    runId: v.getUint32(4, true),
    revision: v.getUint32(8, true),
    commandId: v.getUint32(12, true),
    elapsedSeconds: Number((u16(16) / 100).toFixed(2)),
    liveRpm: u16(18),
    liveCurrent: Number((u16(20) / 1000).toFixed(2)),
    liveVibrationG: imuOk ? Number((u16(22) / 100).toFixed(2)) : null,
    unloadedRpm: positive(u16(24)),
    unloadedCurrent: amps(u16(26)),
    loadedRpm: positive(u16(28)),
    loadedCurrent: amps(u16(30)),
    heavyRpm: positive(u16(32)),
    heavyCurrent: amps(u16(34)),
    coastSeconds: coastMs ? Number((coastMs / 1000).toFixed(2)) : null,
    vibrationG: imuOk && steadyVibCg ? Number((steadyVibCg / 100).toFixed(2)) : null,
    voltage: voltageMv ? Number((voltageMv / 1000).toFixed(2)) : null,
    loadPwmPct: bytes[42],
    pulseCyclesDone,
    pulseSpreadRpm: pulseCyclesDone >= 2 ? u16(44) : positive(u16(44)),
    revJitterRpm: positive(u16(46)),
    magnetKe: keDeci ? Number((keDeci / 10).toFixed(1)) : null,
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
    if (b.length !== 20 || b[0] !== MAGIC || b[1] !== VERSION || b[3] >= PACKETS) return null;
    if (this.frame !== b[2] || now - this.at > 2000) {
      this.frame = b[2];
      this.parts = [];
    }
    this.at = now;
    this.parts[b[3]] = b.slice(4);
    for (let i = 0; i < PACKETS; i += 1) if (!this.parts[i]) return null;
    const joined = new Uint8Array(SNAPSHOT_BYTES);
    this.parts.forEach((part, i) => joined.set(part, i * 16));
    this.parts = [];
    return decode(joined.buffer);
  }
}

const SUMMARY_FIELDS = {
  unloadedRpm: (s) => s.unloadedRpm,
  current: (s) => s.unloadedCurrent,
  loadedRpm: (s) => s.loadedRpm,
  loadedCurrent: (s) => s.loadedCurrent,
  heavyRpm: (s) => s.heavyRpm,
  heavyCurrent: (s) => s.heavyCurrent,
  testVoltage: (s) => s.voltage,
  vibrationG: (s) => s.vibrationG,
  coastSeconds: (s) => s.coastSeconds,
  pulseSpreadRpm: (s) => s.pulseSpreadRpm,
  revJitterRpm: (s) => s.revJitterRpm,
  magnetKe: (s) => s.magnetKe,
};
const DECIMALS = { current: 2, loadedCurrent: 2, heavyCurrent: 2, testVoltage: 2, vibrationG: 2, coastSeconds: 2, magnetKe: 1 };

function toFormFields(snapshot) {
  const out = {};
  for (const [key, pick] of Object.entries(SUMMARY_FIELDS)) {
    const value = pick(snapshot);
    if (value == null) continue;
    out[key] = DECIMALS[key] != null ? Number(value).toFixed(DECIMALS[key]) : String(value);
  }
  return out;
}

module.exports = { SERVICE, TX, RX, VERSION, OPS, STATES, crc32, command, decode, Assembler, toFormFields };
