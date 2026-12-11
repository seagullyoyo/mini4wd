// Analytics, ceiling-lock pair matching, soft-batch warming warning, and motor+battery track coupling
// for MINI4WD dry-cell tournament workflow ("海选挑猛电锁死飞坡上限 → 决赛公发电稳过不飞车").

const { slotToGrid } = require("./battery-protocol");
const motorAnalytics = require("./motor-analytics");

const DEFAULT_SAM_CEILING_V = 1.382; // Empirical 25°C fresh Sam's Club AA P99 @ 2.50A load benchmark
const SOFT_BATCH_GAP_V = 0.025;      // >= 25 mV/cell (50 mV/pair) below historical ceiling -> soft-batch warning
const WARM_GAIN_V_PER_C = 0.0045;    // ~1.8 mOhm/°C alkaline IR drop @ 2.5A ≈ +4.5 mV/°C load voltage gain
const GOLD_TERMINAL_MOHM = 12;       // Gold-plated terminal + rear brake-sponge backing contact resistance

const GRID_PRESETS = [
  { key: "4x6", label: "山姆 24 粒装 (4×6)", rows: 4, cols: 6, bleCode: 0x46 },
  { key: "2x12", label: "长排 24 粒装 (2×12)", rows: 2, cols: 12, bleCode: 0x2c },
  { key: "2x6", label: "四驱车 12 格盒 (2×6)", rows: 2, cols: 6, bleCode: 0x26 },
  { key: "4x5", label: "四驱车 20 格盒 (4×5)", rows: 4, cols: 5, bleCode: 0x45 },
];

function roundTo(val, digits = 3) {
  const n = Number(val);
  if (!Number.isFinite(n)) return null;
  const f = Math.pow(10, digits);
  return Math.round(n * f) / f;
}

function getGridPreset(key) {
  return GRID_PRESETS.find((p) => p.key === key) || GRID_PRESETS[0];
}

function compareCellsStrongFirst(a, b) {
  if (b.vLoad2500 !== a.vLoad2500) return b.vLoad2500 - a.vLoad2500;
  const rA = Number.isFinite(a.rHoldMohm) ? a.rHoldMohm : 9999;
  const rB = Number.isFinite(b.rHoldMohm) ? b.rHoldMohm : 9999;
  if (rA !== rB) return rA - rB;
  return (a.index || 0) - (b.index || 0);
}

function normalizeCell(raw, idxFallback = 1, rows = 4, cols = 6) {
  const index = Number(raw.index || raw.cellIndex || idxFallback);
  const voc = Number.isFinite(Number(raw.voc)) ? Number(raw.voc) : 1.63;
  const rHoldMohm = Number.isFinite(Number(raw.rHoldMohm)) ? Number(raw.rHoldMohm) : 112.0;
  const rBurstMohm = Number.isFinite(Number(raw.rBurstMohm)) ? Number(raw.rBurstMohm) : roundTo(rHoldMohm * 0.88, 1);
  const vLoad2500 = Number.isFinite(Number(raw.vLoad2500))
    ? Number(raw.vLoad2500)
    : roundTo(voc - 2.5 * (rHoldMohm / 1000), 4);
  const sagMv = Number.isFinite(Number(raw.sagMv)) ? Number(raw.sagMv) : roundTo((rHoldMohm - rBurstMohm) * 2.0, 1);
  const recMv = Number.isFinite(Number(raw.recMv)) ? Number(raw.recMv) : 195.0;
  const ambientC = Number.isFinite(Number(raw.ambientC)) ? Number(raw.ambientC) : 25.0;
  const grid = slotToGrid(index, rows, cols);
  const isUsedOrDud = voc < 1.605 || rHoldMohm > 142 || vLoad2500 < 1.285;
  return {
    index,
    numTag: "#" + String(index).padStart(2, "0"),
    grid,
    voc: roundTo(voc, 3),
    vLoad2500: roundTo(vLoad2500, 3),
    vLoad2500Exact: roundTo(vLoad2500, 4),
    rBurstMohm: roundTo(rBurstMohm, 1),
    rHoldMohm: roundTo(rHoldMohm, 1),
    sagMv: roundTo(sagMv, 1),
    recMv: roundTo(recMv, 1),
    ambientC: roundTo(ambientC, 1),
    isUsedOrDud,
  };
}

function makePairSummary(a, b, roleKey, roleTitle, tacticTip) {
  if (!a || !b) return null;
  const pairLoadV = roundTo(a.vLoad2500Exact + b.vLoad2500Exact, 3);
  const pairVocV = roundTo(a.voc + b.voc, 3);
  const pairRHoldMohm = roundTo(a.rHoldMohm + b.rHoldMohm, 1);
  const spreadMv = Math.round(Math.abs(a.vLoad2500Exact - b.vLoad2500Exact) * 1000);
  const spreadMohm = roundTo(Math.abs(a.rHoldMohm - b.rHoldMohm), 1);
  return {
    roleKey,
    roleTitle,
    tacticTip,
    cellA: a,
    cellB: b,
    titleText: `${a.numTag} (${a.grid.label}) + ${b.numTag} (${b.grid.label})`,
    pairLoadV,
    pairLoadText: pairLoadV.toFixed(3),
    pairVocV,
    pairRHoldMohm,
    spreadMv,
    spreadMohm,
  };
}

function computeHistoricalCeiling(historyBatches = [], customCeilingV = null) {
  const manual = Number(customCeilingV);
  if (Number.isFinite(manual) && manual >= 1.25 && manual <= 1.55) {
    return { ceilingV: roundTo(manual, 3), source: "custom", sampleCount: historyBatches.length };
  }
  const peaks = (historyBatches || [])
    .map((b) => Number(b && b.maxVLoad2500))
    .filter((v) => Number.isFinite(v) && v >= 1.25 && v <= 1.55)
    .sort((a, b) => a - b);
  if (!peaks.length) {
    return { ceilingV: DEFAULT_SAM_CEILING_V, source: "default", sampleCount: 0 };
  }
  const p95Idx = Math.min(peaks.length - 1, Math.floor(peaks.length * 0.95));
  return {
    ceilingV: roundTo(Math.max(peaks[p95Idx], peaks[peaks.length - 1]), 3),
    source: "history",
    sampleCount: peaks.length,
  };
}

function analyzeBatch(rawCells = [], options = {}) {
  const preset = getGridPreset(options.gridKey || "4x6");
  const rows = options.rows || preset.rows;
  const cols = options.cols || preset.cols;
  const cells = (rawCells || []).map((c, idx) => normalizeCell(c, idx + 1, rows, cols));
  const sorted = [...cells].sort(compareCellsStrongFirst);

  const rankByIndex = new Map();
  sorted.forEach((c, idx) => rankByIndex.set(c.index, idx + 1));

  const ceilingPair = sorted.length >= 2
    ? makePairSummary(
        sorted[0],
        sorted[1],
        "ceiling1",
        "红标锁车 1 号对（全盒火力天花板）",
        "海选最后 1 轮装此对做极限防飞验收；此对不飞车，同批次公发电 99% 稳过"
      )
    : null;

  const backupCeilingPair = sorted.length >= 4
    ? makePairSummary(
        sorted[2],
        sorted[3],
        "ceiling2",
        "橙标锁车 2 号对（复验备选猛电）",
        "用于微调刹车后的二次上限复核，或淘汰赛抢极速轮次使用"
      )
    : null;

  // Pair remaining non-dud cells cleanly in adjacent rank order for balanced qualifying runs
  const practicePairs = [];
  const rest = sorted.slice(4).filter((c) => !c.isUsedOrDud);
  for (let i = 0; i + 1 < rest.length; i += 2) {
    practicePairs.push(
      makePairSummary(
        rest[i],
        rest[i + 1],
        "practice",
        `海选常规组 #${practicePairs.length + 1}`,
        "两节带载特性高度对称，适合海选前中期摸路线与刷完赛成绩"
      )
    );
  }

  const dudCells = sorted.filter((c) => c.isUsedOrDud);

  // Build 2D box grid view (so racer picks straight from the physical box without a marker pen!)
  const bySlot = new Map();
  cells.forEach((c) => bySlot.set(c.index, c));
  const gridMatrix = [];
  for (let r = 1; r <= rows; r += 1) {
    const rowItems = [];
    for (let c = 1; c <= cols; c += 1) {
      const slotIndex = (r - 1) * cols + c;
      const cell = bySlot.get(slotIndex) || null;
      const rk = cell ? rankByIndex.get(cell.index) : null;
      let role = "empty";
      let badge = "";
      if (cell) {
        if (rk === 1 || rk === 2) { role = "top1"; badge = "锁1"; }
        else if (rk === 3 || rk === 4) { role = "top2"; badge = "锁2"; }
        else if (cell.isUsedOrDud) { role = "dud"; badge = "弱/旧"; }
        else { role = "normal"; badge = `#${rk}`; }
      }
      rowItems.push({
        slotIndex,
        slotTag: "#" + String(slotIndex).padStart(2, "0"),
        coordLabel: `${r}-${c}`,
        cell,
        rank: rk,
        role,
        badge,
        vText: cell ? cell.vLoad2500.toFixed(3) : "--",
        irText: cell ? `${cell.rHoldMohm.toFixed(1)}mΩ` : "待测",
      });
    }
    gridMatrix.push(rowItems);
  }

  // Cross-batch historical ceiling check & soft-batch warming target
  const baseline = computeHistoricalCeiling(options.historyBatches, options.customCeilingV);
  const maxVLoad2500 = sorted.length ? sorted[0].vLoad2500 : null;
  const medianVLoad2500 = sorted.length ? sorted[Math.floor(sorted.length / 2)].vLoad2500 : null;
  const minVLoad2500 = sorted.length ? sorted[sorted.length - 1].vLoad2500 : null;
  const gapToCeilingV = maxVLoad2500 != null ? roundTo(baseline.ceilingV - maxVLoad2500, 3) : null;
  const softBatchWarn = gapToCeilingV != null && sorted.length >= 4 && gapToCeilingV >= SOFT_BATCH_GAP_V;
  const warmDeltaC = softBatchWarn ? Math.min(14, Math.max(3, Math.ceil(gapToCeilingV / WARM_GAIN_V_PER_C))) : 0;
  const baseTemp = sorted.length ? sorted[0].ambientC : 24;
  const warmTargetC = softBatchWarn ? Math.round(baseTemp + warmDeltaC) : null;

  let batchVerdict = "放入 5 号干电池（1.2 秒无损脉冲），自动定位全盒火力上限";
  let batchTone = "idle";
  if (sorted.length >= 2) {
    if (softBatchWarn) {
      batchTone = "warn";
      batchVerdict =
        `⚠️ 本板最高仅 ${maxVLoad2500.toFixed(3)}V，比山姆巅峰基线 (${baseline.ceilingV.toFixed(3)}V) 偏软 ` +
        `${Math.round(gapToCeilingV * 1000)}mV/节（双电差 ${Math.round(gapToCeilingV * 2000)}mV）！` +
        `海选锁车验收前，建议将红标对放手心捂温约 +${warmDeltaC}°C（至约 ${warmTargetC}°C），` +
        `复测 @2.5A 顶到 ${baseline.ceilingV.toFixed(3)}V 再下场试飞坡，严防决赛遇新鲜公发电超速飞车。`;
    } else {
      batchTone = "healthy";
      batchVerdict =
        `✅ 本板批次火力饱满（最高 ${maxVLoad2500.toFixed(3)}V / 中位 ${medianVLoad2500.toFixed(3)}V，` +
        `已达山姆巅峰基线 ${baseline.ceilingV.toFixed(3)}V 水准）。直接用「红标锁车 1 号对」跑完不飞车，决赛公发电即可稳拿把掐！`;
    }
  }

  return {
    rows,
    cols,
    presetKey: preset.key,
    presetLabel: preset.label,
    totalScanned: cells.length,
    cells,
    sortedCells: sorted.map((c, idx) => ({ ...c, rank: idx + 1 })),
    gridMatrix,
    ceilingPair,
    backupCeilingPair,
    practicePairs,
    dudCells,
    maxVLoad2500,
    medianVLoad2500,
    minVLoad2500,
    spreadBoxMv: maxVLoad2500 != null && minVLoad2500 != null ? Math.round((maxVLoad2500 - minVLoad2500) * 1000) : 0,
    baselineCeilingV: baseline.ceilingV,
    baselineSource: baseline.source,
    gapToCeilingMv: gapToCeilingV != null ? Math.round(gapToCeilingV * 1000) : 0,
    softBatchWarn,
    warmDeltaC,
    warmTargetC,
    batchVerdict,
    batchTone,
  };
}

// Predict real on-track motor voltage & RPM shift when coupling a 2-cell battery pair with a dyno-profiled motor
function predictTrackCoupling(pair, motor) {
  if (!pair || !motor) return null;
  const em = motorAnalytics.computeElectromagnetics(motor);
  const ke = em.magnetKe || 82.0; // mV / kRPM
  const raOhm = (em.internalResMohm || 310) / 1000;
  const rBattOhm = (pair.pairRHoldMohm + GOLD_TERMINAL_MOHM) / 1000;

  // Heavy climb / cornering current ~2.2A vs straight cruise ~0.9A
  const iClimb = 2.2;
  const iCruise = 0.9;
  const vMotorClimb = roundTo(pair.pairVocV - iClimb * rBattOhm, 3);
  const vMotorCruise = roundTo(pair.pairVocV - iCruise * rBattOhm, 3);
  const rpmClimb = Math.max(0, Math.round(((vMotorClimb - iClimb * raOhm) * 1000 / ke) * 1000));
  const rpmCruise = Math.max(0, Math.round(((vMotorCruise - iCruise * raOhm) * 1000 / ke) * 1000));

  // Compare against a 3.00V zero-impedance bench dyno at the same 2.2A load
  const rpmBench3V = Math.max(0, Math.round(((3.0 - iClimb * raOhm) * 1000 / ke) * 1000));

  return {
    motorName: motor.nickname || motor.code || "已选马达",
    category: motor.category || "",
    ke: roundTo(ke, 1),
    raMohm: Math.round(raOhm * 1000),
    vMotorClimb,
    vMotorCruise,
    rpmClimb,
    rpmCruise,
    deltaVsBench3VRpm: rpmClimb - rpmBench3V,
  };
}

// Deterministic realistic 24-cell Sam's Club blister pack sample (including 2 top outliers & 1 weak edge cell)
function generateDemoSam24Pack() {
  const profile = [
    [1.631, 111.4], [1.630, 113.2], [1.632, 108.8], [1.634, 99.6],  [1.629, 115.0], [1.631, 112.1],
    [1.630, 114.3], [1.633, 103.5], [1.628, 117.8], [1.631, 110.9], [1.632, 104.2], [1.630, 113.6],
    [1.629, 116.4], [1.631, 111.8], [1.624, 146.5], [1.630, 112.9], [1.631, 109.7], [1.629, 115.2],
    [1.634, 100.4], [1.630, 113.0], [1.631, 111.2], [1.629, 114.8], [1.632, 107.9], [1.630, 112.5],
  ];
  return profile.map(([voc, rHoldMohm], i) => {
    const rBurstMohm = roundTo(rHoldMohm * 0.87, 1);
    const vLoad2500 = roundTo(voc - 0.68 * (rBurstMohm / 1000) - 1.82 * (rHoldMohm / 1000), 4);
    return {
      index: i + 1,
      voc,
      vLoad2500,
      rBurstMohm,
      rHoldMohm,
      sagMv: roundTo((rHoldMohm - rBurstMohm) * 2.0, 1),
      recMv: 196.0,
      ambientC: 24.6,
    };
  });
}

module.exports = {
  DEFAULT_SAM_CEILING_V,
  SOFT_BATCH_GAP_V,
  GRID_PRESETS,
  getGridPreset,
  normalizeCell,
  analyzeBatch,
  computeHistoricalCeiling,
  predictTrackCoupling,
  generateDemoSam24Pack,
};
