// BLE protocol for MINI4WD Batt Studio v3.0. Mirrors firmware/battery-tester/include/batt_core.h.
const SERVICE = "8d53dc3d-1db7-4cd3-868b-8a527460aa84";
const TX = "8d53dc3e-1db7-4cd3-868b-8a527460aa84";
const RX = "8d53dc3f-1db7-4cd3-868b-8a527460aa84";
const MAGIC = 0x42; // 'B'
const VERSION = 1;
const SNAPSHOT_BYTES = 64;
const PACKETS = SNAPSHOT_BYTES / 16;

const OPS = { sync: 0, resetBatch: 1, undoLast: 2, abort: 3, setGrid: 4 };
const STATES = ["idle", "settling", "ocv", "preload", "heavy", "recover", "done", "error"];
const ERRORS = [
  "none",
  "reversePolarity",
  "overVoltage",
  "openLoadFault",
  "earlyRemoval",
  "watchdogCutoff",
  "sensorFault",
];

const ERROR_LABELS = {
  none: "",
  reversePolarity: "电池正负极放反保护拦截",
  overVoltage: "检测到 >1.95V（严禁测 14500 锂电池）",
  openLoadFault: "外圈大电流探针未接触良好，请重放",
  earlyRemoval: "脉冲未结束提前取出了电池，请重放",
  watchdogCutoff: "硬件超时保护切断，请取下电池重试",
  sensorFault: "ADS1220 / INA226 传感器总线通信异常",
};

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const b of bytes) {
    crc ^= b;
    for (let i = 0; i < 8; i += 1) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (~crc) >>> 0;
}

function slotToGrid(slotIndex, rows = 4, cols = 6) {
  const idx = Math.max(1, Number(slotIndex) || 1);
  const r = Math.max(1, Number(rows) || 4);
  const c = Math.max(1, Number(cols) || 6);
  const zero = (idx - 1) % (r * c);
  const row = Math.floor(zero / c) + 1;
  const col = (zero % c) + 1;
  return { row, col, code: `R${row}-C${col}`, label: `${row}排${col}列` };
}

function command(op, state, id, arg0 = 0) {
  if (!Object.prototype.hasOwnProperty.call(OPS, op)) throw new Error("未知分选仪命令");
  const bytes = new Uint8Array(16);
  const view = new DataView(bytes.buffer);
  bytes[0] = MAGIC;
  bytes[1] = VERSION;
  bytes[2] = OPS[op];
  bytes[3] = arg0 & 0xff;
  view.setUint32(4, state ? state.batchId : 0, true);
  view.setUint32(8, state ? state.revision : 0, true);
  view.setUint32(12, id >>> 0, true);
  return bytes.buffer;
}

function decode(buffer) {
  if (!buffer || buffer.byteLength !== SNAPSHOT_BYTES) throw new Error("分选仪数据长度异常");
  const bytes = new Uint8Array(buffer);
  const v = new DataView(buffer);
  if (crc32(bytes.slice(0, 60)) !== v.getUint32(60, true)) throw new Error("分选仪数据校验失败");

  const state = STATES[bytes[0]];
  const result = bytes[1];
  const flags = bytes[2];
  const progress = bytes[3];
  if (!state || result > 2 || progress > 100) throw new Error("分选仪状态异常");

  const u16 = (off) => v.getUint16(off, true);
  const i16 = (off) => v.getInt16(off, true);

  const cellIndex = bytes[16];
  const cellCount = bytes[17];
  const gridRows = bytes[18] || 4;
  const gridCols = bytes[19] || 6;
  const errKey = ERRORS[bytes[47]] || "sensorFault";
  const vocDeci = u16(24);
  const vLoadDeci = u16(26);
  const rBurstDeci = u16(28);
  const rHoldDeci = u16(30);
  const sagDeci = u16(32);
  const recDeci = u16(34);
  const topPairLoadMv = u16(48);

  return {
    state,
    result,
    progress,
    adsOk: Boolean(flags & 0x01),
    inaOk: Boolean(flags & 0x02),
    mos1Active: Boolean(flags & 0x04),
    mos2Active: Boolean(flags & 0x08),
    newRecord: Boolean(flags & 0x10),
    fault: Boolean(flags & 0x20),
    lowDriveWarn: Boolean(flags & 0x40),
    batchId: v.getUint32(4, true),
    revision: v.getUint32(8, true),
    commandId: v.getUint32(12, true),
    cellIndex,
    cellCount,
    gridRows,
    gridCols,
    grid: cellIndex > 0 ? slotToGrid(cellIndex, gridRows, gridCols) : null,
    liveVoltage: Number((i16(20) / 1000).toFixed(3)),
    liveCurrent: Number((u16(22) / 1000).toFixed(3)),
    voc: vocDeci ? Number((vocDeci / 10000).toFixed(4)) : null,
    vLoad2500: vLoadDeci ? Number((vLoadDeci / 10000).toFixed(4)) : null,
    rBurstMohm: rBurstDeci ? Number((rBurstDeci / 10).toFixed(1)) : null,
    rHoldMohm: rHoldDeci ? Number((rHoldDeci / 10).toFixed(1)) : null,
    sagMv: Number((sagDeci / 10).toFixed(1)),
    recMv: Number((recDeci / 10).toFixed(1)),
    i1Amp: u16(36) ? Number((u16(36) / 1000).toFixed(2)) : null,
    i2HoldAmp: u16(38) ? Number((u16(38) / 1000).toFixed(2)) : null,
    ambientC: Number((i16(40) / 10).toFixed(1)),
    rankInBatch: bytes[42],
    topPairA: bytes[43],
    topPairB: bytes[44],
    secondPairA: bytes[45],
    secondPairB: bytes[46],
    errorCode: errKey,
    errorText: ERROR_LABELS[errKey] || "",
    topPairLoadV: topPairLoadMv ? Number((topPairLoadMv / 1000).toFixed(3)) : null,
    topPairSpreadMohm: Number((u16(50) / 10).toFixed(1)),
    settleRippleMv: Number((u16(52) / 10).toFixed(1)),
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

module.exports = {
  SERVICE,
  TX,
  RX,
  MAGIC,
  VERSION,
  OPS,
  STATES,
  ERRORS,
  ERROR_LABELS,
  crc32,
  slotToGrid,
  command,
  decode,
  Assembler,
};
