const UNLOADED_PULSE_END_S = 2.25;
const UNLOADED_SETTLE_S = 2.4;
const UNLOADED_DURATION_S = 9.0;
const LOADED_MID_SETTLE_S = 0.5;
const LOADED_MID_END_S = 3.0;
const LOADED_HEAVY_SETTLE_S = 3.4;
const LOADED_DURATION_S = 6.0;

function finiteOrNull(value) {
  if (value === "" || value == null) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function median(values) {
  const nums = (values || []).map(Number).filter(Number.isFinite).sort((a, b) => a - b);
  if (!nums.length) return null;
  const mid = Math.floor(nums.length / 2);
  return nums.length % 2 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2;
}

function roundTo(value, digits = 0) {
  if (value == null || !Number.isFinite(Number(value))) return null;
  const factor = Math.pow(10, digits);
  return Math.round(Number(value) * factor) / factor;
}

function windowStats(samples, tMin, tMax) {
  const win = (samples || []).filter((s) => s && s.t >= tMin && s.t <= tMax);
  if (!win.length) return null;
  const rpms = win.map((s) => Number(s.rpm)).filter((v) => Number.isFinite(v) && v >= 0);
  const currents = win.map((s) => Number(s.current)).filter((v) => Number.isFinite(v) && v >= 0);
  const rpmMed = rpms.length ? median(rpms) : null;
  const curMed = currents.length ? median(currents) : null;
  const rpmJitter = rpms.length >= 2 && rpmMed != null
    ? Math.round(Math.max(...rpms.map((v) => Math.abs(v - rpmMed))))
    : null;
  const currentJitter = currents.length >= 2 && curMed != null
    ? roundTo(Math.max(...currents.map((v) => Math.abs(v - curMed))), 2)
    : null;
  const rpmStabilityPct = rpmJitter != null && rpmMed > 0
    ? roundTo(Math.max(0, 100 - (rpmJitter / rpmMed) * 100), 1)
    : null;
  const currentStabilityPct = currentJitter != null && curMed > 0.05
    ? roundTo(Math.max(0, 100 - (currentJitter / curMed) * 100), 1)
    : null;
  return {
    rpmMedian: rpmMed != null ? Math.round(rpmMed) : null,
    rpmPeak: rpms.length ? Math.round(Math.max(...rpms)) : null,
    rpmJitter,
    rpmStabilityPct,
    currentMedian: curMed != null ? roundTo(curMed, 2) : null,
    currentPeak: currents.length ? roundTo(Math.max(...currents), 2) : null,
    currentJitter,
    currentStabilityPct,
  };
}

// Analyze unified Step 1 trace: 0..2.25s 4x pulse start-stop, 2.4..9.0s steady cruise, >=9.0s coast.
function analyzeUnloadedTrace(samples) {
  const list = Array.isArray(samples) ? samples : [];
  const base = windowStats(list, UNLOADED_SETTLE_S, UNLOADED_DURATION_S);
  if (!base) return null;

  const steady = list.filter((s) => s && s.t >= UNLOADED_SETTLE_S && s.t <= UNLOADED_DURATION_S);
  let jitterRpm = null;
  let jitterCurrent = null;
  const glitchPoints = [];

  if (steady.length >= 5) {
    let maxDr = 0;
    let maxDc = 0;
    steady.forEach((pt, idx) => {
      const lo = Math.max(0, idx - 7);
      const hi = Math.min(steady.length - 1, idx + 7);
      const localRpms = [];
      const localCurs = [];
      for (let k = lo; k <= hi; k += 1) {
        if (Number.isFinite(Number(steady[k].rpm))) localRpms.push(Number(steady[k].rpm));
        if (Number.isFinite(Number(steady[k].current))) localCurs.push(Number(steady[k].current));
      }
      const medR = median(localRpms);
      const medC = median(localCurs);
      const dr = medR != null && Number.isFinite(Number(pt.rpm)) ? Math.abs(Number(pt.rpm) - medR) : 0;
      const dc = medC != null && Number.isFinite(Number(pt.current)) ? Math.abs(Number(pt.current) - medC) : 0;
      if (dr > maxDr) maxDr = dr;
      if (dc > maxDc) maxDc = dc;
      if (dr >= 260 || dc >= 0.08) {
        if (!glitchPoints.length || pt.t - glitchPoints[glitchPoints.length - 1].t >= 0.5) {
          glitchPoints.push({ t: roundTo(pt.t, 2), rpm: Math.round(pt.rpm), current: roundTo(pt.current, 2) });
        }
      }
    });
    jitterRpm = Math.round(maxDr);
    jitterCurrent = roundTo(maxDc, 2);
  } else {
    jitterRpm = base.rpmJitter;
    jitterCurrent = base.currentJitter;
  }
  const rpmStabilityPct = jitterRpm != null && base.rpmMedian > 0
    ? roundTo(Math.max(0, 100 - (jitterRpm / base.rpmMedian) * 100), 1)
    : base.rpmStabilityPct;
  const currentStabilityPct = jitterCurrent != null && base.currentMedian > 0.05
    ? roundTo(Math.max(0, 100 - (jitterCurrent / base.currentMedian) * 100), 1)
    : base.currentStabilityPct;

  // Early (2.4..4.5s) vs Late (6.8..9.0s) steady-state drift
  const early = steady.filter((s) => s.t >= UNLOADED_SETTLE_S && s.t <= 4.5);
  const late = steady.filter((s) => s.t >= 6.8 && s.t <= UNLOADED_DURATION_S);
  let driftRpm = null;
  let driftCurrent = null;
  if (early.length >= 3 && late.length >= 3) {
    const eRpm = median(early.map((s) => s.rpm));
    const lRpm = median(late.map((s) => s.rpm));
    const eCur = median(early.map((s) => s.current));
    const lCur = median(late.map((s) => s.current));
    if (eRpm != null && lRpm != null) driftRpm = Math.round(lRpm - eRpm);
    if (eCur != null && lCur != null) driftCurrent = roundTo(lCur - eCur, 2);
  }

  const vibValues = steady.map((s) => finiteOrNull(s.vib)).filter((v) => v != null && v >= 0);
  const vibrationG = vibValues.length ? roundTo(median(vibValues), 2) : null;

  // Power-off coast-down time from 25,000 RPM -> 5,000 RPM (t >= 12.0s)
  const coast = list.filter((s) => s && s.t >= UNLOADED_DURATION_S && Number.isFinite(Number(s.rpm)));
  let t25 = null;
  let t5 = null;
  for (let i = 1; i < coast.length; i += 1) {
    const a = coast[i - 1];
    const b = coast[i];
    if (t25 === null && a.rpm >= 25000 && b.rpm < 25000 && a.rpm !== b.rpm) {
      t25 = a.t + ((25000 - a.rpm) / (b.rpm - a.rpm)) * (b.t - a.t);
    }
    if (t5 === null && a.rpm > 5000 && b.rpm <= 5000 && a.rpm !== b.rpm) {
      t5 = a.t + ((5000 - a.rpm) / (b.rpm - a.rpm)) * (b.t - a.t);
    }
  }
  const coastSeconds = t25 !== null && t5 !== null && t5 > t25 ? roundTo(t5 - t25, 2) : null;
  return {
    ...base,
    jitterRpm,
    jitterCurrent,
    rpmStabilityPct,
    currentStabilityPct,
    driftRpm,
    driftCurrent,
    vibrationG,
    coastSeconds,
    glitchPoints,
  };
}

// Analyze 6s dual-stage loaded trace (0..3s Stage 1 mid load, 3..6s Stage 2 heavy load).
function analyzeLoadedTrace(samples) {
  const list = Array.isArray(samples) ? samples : [];
  const mid = windowStats(list, LOADED_MID_SETTLE_S, LOADED_MID_END_S - 0.01);
  const heavy = windowStats(list, LOADED_HEAVY_SETTLE_S, LOADED_DURATION_S);
  if (!mid && !heavy) return null;
  return {
    loadedRpm: mid ? mid.rpmMedian : null,
    loadedPeakRpm: mid ? mid.rpmPeak : null,
    loadedJitterRpm: mid ? mid.rpmJitter : null,
    loadedRpmStabilityPct: mid ? mid.rpmStabilityPct : null,
    loadedCurrent: mid ? mid.currentMedian : null,
    loadedPeakCurrent: mid ? mid.currentPeak : null,
    loadedJitterCurrent: mid ? mid.currentJitter : null,
    loadedCurrentStabilityPct: mid ? mid.currentStabilityPct : null,
    heavyRpm: heavy ? heavy.rpmMedian : null,
    heavyPeakRpm: heavy ? heavy.rpmPeak : null,
    heavyJitterRpm: heavy ? heavy.rpmJitter : null,
    heavyRpmStabilityPct: heavy ? heavy.rpmStabilityPct : null,
    heavyCurrent: heavy ? heavy.currentMedian : null,
    heavyPeakCurrent: heavy ? heavy.currentPeak : null,
    heavyJitterCurrent: heavy ? heavy.currentJitter : null,
    heavyCurrentStabilityPct: heavy ? heavy.currentStabilityPct : null,
  };
}

function torqueRatio(loadedRpm, unloadedRpm) {
  const u = finiteOrNull(unloadedRpm);
  const l = finiteOrNull(loadedRpm);
  if (!u || u <= 0 || l == null || l < 0) return null;
  return (l / u) * 100;
}

// ---------------------------------------------------------------------------
// Physical exam scores (0..100). Each score has exactly one input source:
//   转速差 = pulseSpreadRpm (⚡ pulse exam), 转速抖 = revJitterRpm (per-revolution),
//   同心度 = vibrationG (75%) + coastSeconds (25%).
// ---------------------------------------------------------------------------
function clampScore(val) {
  return val == null || !Number.isFinite(val) ? null : Math.max(0, Math.min(100, Math.round(val)));
}

function scoreRpmSpread(spreadRpm) {
  const s = finiteOrNull(spreadRpm);
  if (s == null || s < 0) return null;
  return clampScore(s <= 30 ? 100 : 100 - (s - 30) * 0.11);
}

function scoreRpmJitter(revJitterRpm, refRpm) {
  const j = finiteOrNull(revJitterRpm);
  if (j == null || j < 0) return null;
  const r = finiteOrNull(refRpm);
  const relPct = (j / (r != null && r >= 15000 ? r : 25000)) * 100;
  return clampScore(relPct <= 0.1 ? 100 : 100 - (relPct - 0.1) * 30);
}

function scoreConcentricity(vibrationG, coastSeconds) {
  const vib = finiteOrNull(vibrationG);
  const coast = finiteOrNull(coastSeconds);
  const vibScore = vib != null && vib >= 0 ? Math.max(5, vib <= 0.1 ? 100 : 100 - (vib - 0.1) * 112) : null;
  const coastScore = coast != null && coast > 0 ? 35 + 65 * Math.min(1, Math.max(0, (coast - 0.55) / 1.1)) : null;
  if (vibScore != null && coastScore != null) return clampScore(vibScore * 0.75 + coastScore * 0.25);
  return clampScore(vibScore != null ? vibScore : coastScore);
}

// Empirical Ke bands (mV/kRPM) at 3V per category: [weak <=, strong >=]. Categories without a
// calibrated band only show the value. Tune here once real fleet data is available.
const MAGNET_KE_BANDS = { "小红": [83, 92], "大红": [72, 81] };

// Derived electromechanical metrics from measured fields:
//   Ke (mV/kRPM): direct zero-current BEMF from firmware, else solved from [unloaded, mid-load] points
//   Ra (mΩ): (V - Ke·RPM) / I — winding + brush + commutator film
//   shaft power (W) & efficiency (%) at mid/heavy load, minus speed-proportional friction loss
function computeElectromagnetics(motor = {}) {
  const v = finiteOrNull(motor.testVoltage) || 3.0;
  const rUnl = finiteOrNull(motor.unloadedRpm);
  const iUnl = finiteOrNull(motor.current);
  const rMid = finiteOrNull(motor.loadedRpm);
  const iMid = finiteOrNull(motor.loadedCurrent);
  const rHvy = finiteOrNull(motor.heavyRpm);
  const iHvy = finiteOrNull(motor.heavyCurrent);
  let magnetKe = finiteOrNull(motor.magnetKe);
  let raOhm = null;

  const twoPoint = rUnl > 5000 && rMid > 5000 && rUnl > rMid && iUnl != null && iMid != null && iMid > iUnl + 0.25;
  if (twoPoint && iMid * rUnl - iUnl * rMid > 100) {
    raOhm = (v * (rUnl - rMid)) / (iMid * rUnl - iUnl * rMid);
    const solvedKe = ((v - iUnl * raOhm) * 1000) / (rUnl / 1000);
    if (magnetKe == null && solvedKe >= 35 && solvedKe <= 220) magnetKe = roundTo(solvedKe, 1);
  } else if (magnetKe != null && rUnl > 5000 && iUnl >= 0.08) {
    raOhm = (v - (magnetKe * rUnl) / 1e6) / iUnl;
  }
  const internalResMohm = raOhm != null && raOhm >= 0.04 && raOhm <= 2.5 ? Math.round(raOhm * 1000) : null;

  let magnetLabel = "";
  let magnetTone = "idle";
  const band = MAGNET_KE_BANDS[String(motor.category || "").trim()];
  if (magnetKe != null && band) {
    if (magnetKe <= band[0]) { magnetLabel = "弱磁·疑退磁"; magnetTone = "bad"; }
    else { magnetLabel = magnetKe >= band[1] ? "强磁饱满" : "磁力正常"; magnetTone = "ok"; }
  }

  let resLabel = "";
  if (internalResMohm != null) resLabel = internalResMohm <= 260 ? "极低内阻" : internalResMohm <= 420 ? "内阻正常" : "内阻高·待洗";

  let peakPowerW = null;
  let efficiencyPct = null;
  if (magnetKe != null) {
    const emPower = (rpm, amps) => ((magnetKe * rpm) / 1e6) * amps;
    const frictionAt = (rpm) => (rUnl > 0 && iUnl > 0 ? emPower(rUnl, iUnl) * (rpm / rUnl) : 0);
    const shaftPower = (rpm, amps) => (rpm > 0 && amps > 0 ? Math.max(0, emPower(rpm, amps) - frictionAt(rpm)) : null);
    const pMid = shaftPower(rMid, iMid);
    const pHvy = shaftPower(rHvy, iHvy);
    if (pMid != null && v * iMid > 0.1) efficiencyPct = roundTo(Math.min(92, (pMid / (v * iMid)) * 100), 1);
    if (pMid != null || pHvy != null) peakPowerW = roundTo(Math.max(pMid || 0, pHvy || 0), 2);
  }

  return { magnetKe, magnetLabel, magnetTone, internalResMohm, resLabel, peakPowerW, efficiencyPct };
}

function diagnoseMotor(motor = {}, isDue = false) {
  const unloadedRpm = finiteOrNull(motor.unloadedRpm != null ? motor.unloadedRpm : motor.rpmMedian);
  const loadedRpm = finiteOrNull(motor.loadedRpm);
  const current = finiteOrNull(motor.current);
  const loadedCurrent = finiteOrNull(motor.loadedCurrent);
  const jitterRpm = finiteOrNull(motor.jitterRpm);
  const jitterCurrent = finiteOrNull(motor.jitterCurrent);
  const driftRpm = finiteOrNull(motor.driftRpm);
  const driftCurrent = finiteOrNull(motor.driftCurrent);
  const vib = finiteOrNull(motor.vibrationG);
  const coast = finiteOrNull(motor.coastSeconds);

  let stabilityKey = "unknown";
  let stabilityLabel = "稳态未测";
  let stabilityDetail = "完成空载体检自动生成";
  if (jitterRpm != null || driftRpm != null) {
    const isFade = driftRpm != null && ((driftRpm <= -300 && (driftCurrent || 0) >= 0.05) || driftRpm <= -500);
    const isGlitch = (jitterRpm != null && jitterRpm >= 260) || (jitterCurrent != null && jitterCurrent >= 0.08);
    stabilityKey = isFade ? "fade" : isGlitch ? "glitch" : "ok";
    stabilityLabel = isFade ? "掉速爬流" : isGlitch ? "偶发跳变" : "持续平稳";
    const parts = [];
    if (jitterRpm != null) parts.push(`波动±${Math.round(jitterRpm)}`);
    if (driftRpm != null) {
      const cur = driftCurrent != null ? `/${driftCurrent >= 0 ? "+" : ""}${driftCurrent.toFixed(2)}A` : "";
      parts.push(`温漂 ${driftRpm >= 0 ? "+" : ""}${Math.round(driftRpm)}转${cur}`);
    }
    stabilityDetail = parts.join(" · ");
  }

  let concentricityKey = "unknown";
  let concentricityLabel = "同心未测";
  let concentricityDetail = "待测震动与断电滑行";
  if (vib != null || coast != null) {
    const badVib = vib != null && vib > 0.45;
    const badCoast = coast != null && coast < 0.95;
    if (badVib || badCoast) {
      concentricityKey = "bad";
      concentricityLabel = badVib && badCoast ? "震手+轴套紧" : badVib ? "偏心震手" : "轴套偏紧";
    } else if (vib != null && vib > 0.28) {
      concentricityKey = "warn";
      concentricityLabel = "轻微震手";
    } else {
      concentricityKey = "ok";
      concentricityLabel = "顺滑不震手";
    }
    concentricityDetail = [vib != null ? `${vib.toFixed(2)}g` : "", coast != null ? `滑行${coast.toFixed(2)}s` : ""]
      .filter(Boolean).join(" · ");
  }

  const em = computeElectromagnetics(motor);
  const rpmSpreadScore = scoreRpmSpread(motor.pulseSpreadRpm);
  const rpmJitterScore = scoreRpmJitter(motor.revJitterRpm, unloadedRpm);
  const concentricityScore = scoreConcentricity(vib, coast);

  let healthTone = "ok";
  if (stabilityKey === "fade" || concentricityKey === "bad" || em.magnetTone === "bad") healthTone = "bad";
  else if (stabilityKey === "glitch" || concentricityKey === "warn" || em.internalResMohm > 420 || isDue) healthTone = "warn";

  // Physical foolproof: did the user forget to push the top slider to ● Load before running Step 2?
  const loadEngagementSuspect = Boolean(
    unloadedRpm > 15000 && loadedRpm > 15000 && loadedRpm >= unloadedRpm * 0.965 &&
    (loadedCurrent == null || current == null || loadedCurrent <= current + 0.25)
  );

  // Plain-Chinese human verdict & short trait tags ("说人话")
  const midTq = torqueRatio(loadedRpm, unloadedRpm);
  let humanHeadline = "放好马达即可开始自动体检";
  if (unloadedRpm != null || loadedRpm != null) {
    if (em.magnetTone === "bad") {
      humanHeadline = "磁力偏弱（疑似热退磁），带载易掉速，建议仅做练习马达";
    } else if (concentricityKey === "bad") {
      humanHeadline = vib != null && vib > 0.45
        ? `运转偏震手 (${vib.toFixed(2)}g)，轴系偏摆损耗大，不建议上主力车`
        : "断电停转偏快，铜套阻力偏紧，建议点油磨合后复测";
    } else if (stabilityKey === "fade") {
      humanHeadline = "连续运转掉速明显，疑似热衰或铜套干涩，建议降温点油复测";
    } else if (stabilityKey === "glitch" || em.internalResMohm > 420) {
      humanHeadline = "刷头偶有跳变或内阻偏大，建议清洗换向器后再复测";
    } else if (isDue) {
      humanHeadline = "已到保养周期，建议清洗点油恢复最佳状态";
    } else if (concentricityKey === "warn") {
      humanHeadline = "整体可用但有轻微震动，适合日常跑道或备车";
    } else if (midTq != null && !loadEngagementSuspect) {
      humanHeadline = midTq >= 84
        ? `综合体质极佳 · 顺滑磁力足，过弯保速 ${Math.round(midTq)}%，适合主力上赛`
        : midTq >= 79
          ? `状态均衡稳定 · 过弯保速 ${Math.round(midTq)}%，直道与弯道兼顾`
          : `高转轻扭取向 · 运转顺滑，过弯保速 ${Math.round(midTq)}%，更适合高速平跑道`;
    } else {
      humanHeadline = (concentricityScore == null || concentricityScore >= 88)
        ? "空载状态优秀 · 启停一致且顺滑不震手"
        : "空载体检正常 · 可继续测带载扭力或直接入库";
    }
  }

  const humanTraits = [
    em.magnetLabel === "强磁饱满" ? "磁力饱满" : em.magnetLabel === "弱磁·疑退磁" ? "磁力偏弱" : em.magnetLabel === "磁力正常" ? "磁力正常" : (em.magnetKe != null ? `磁力 ${em.magnetKe.toFixed(1)}` : ""),
    em.internalResMohm != null ? (em.internalResMohm <= 260 ? "内阻低·通电猛" : em.internalResMohm <= 420 ? "内阻正常" : "内阻偏大·待洗") : "",
    concentricityKey !== "unknown" ? concentricityLabel : "",
    em.peakPowerW != null ? `爆发力 ${em.peakPowerW.toFixed(2)}W` : (stabilityKey === "ok" ? "连续运转不掉速" : ""),
  ].filter(Boolean);

  return {
    stabilityKey,
    stabilityLabel,
    stabilityDetail,
    concentricityKey,
    concentricityLabel,
    concentricityDetail,
    rpmSpreadScore,
    rpmJitterScore,
    concentricityScore,
    ...em,
    healthTone,
    loadEngagementSuspect,
    humanHeadline,
    humanTraits,
  };
}

function todayDateString(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatMotorAge(activationDate, now = new Date()) {
  const raw = String(activationDate || "").trim();
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return { days: null, shortText: "", fullText: "未记录启用日" };
  const startUtc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const todayStr = todayDateString(now);
  const tMatch = todayStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const nowUtc = Date.UTC(Number(tMatch[1]), Number(tMatch[2]) - 1, Number(tMatch[3]));
  const days = Math.max(0, Math.round((nowUtc - startUtc) / 86400000));
  return {
    days,
    shortText: days === 0 ? "新启用" : `${days}天`,
    fullText: days === 0 ? `${raw} 新启用` : `${raw} 启用 · 已服役 ${days} 天`,
  };
}

// Parse spoken / natural-language Mini 4WD motor finder query into structured constraints + removable chips.
function parseSpokenMotorQuery(rawQuery, dismissed = [], motors = null) {
  const dismissedSet = new Set(Array.isArray(dismissed) ? dismissed : []);
  const original = String(rawQuery || "").trim();
  const parsed = {
    motorId: null,
    rpmTarget: null,
    rpmMin: null,
    rpmMax: null,
    rpmMode: "around", // "around" | "min" | "max" | "range"
    rpmField: "unloadedRpm", // "unloadedRpm" | "loadedRpm"
    maxCurrent: null,
    category: "",
    yearToken: "",
    lowCurrent: false,
    highTorque: false,
    lowTorque: false,
    highSpeed: false,
    highConc: false,
    strongMagnet: false,
    lowRes: false,
    healthyOnly: false,
    markedOnly: false,
    keyword: "",
    keywords: [],
    unmatchedTokens: [],
    chips: [],
  };
  if (!original) return parsed;

  const cnDigits = { "零": 0, "一": 1, "二": 2, "两": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9 };
  let working = original
    .replace(/(\d),(\d{3})(?!\d)/g, "$1$2")
    .replace(/[“”"'‘’（）()【】\[\]]/g, " ")
    .replace(/[，,。；;、！!？?：:]/g, " ");

  // Convert spoken decimal amps like "零点六五安" -> "0.65安"
  working = working.replace(/零点([一二三四五六七八九\d]{1,2})/g, (_, dec) => {
    const digits = String(dec).split("").map((c) => (cnDigits[c] != null ? cnDigits[c] : c)).join("");
    return `0.${digits}`;
  });

  // Convert Chinese spoken thousands/hundreds: e.g. "三万一千五百" -> "31500", "三万二" -> "32000", "两万九" -> "29000"
  working = working.replace(
    /([一二两三四])\s*万(?:\s*零\s*([一二三四五六七八九1-9])\s*百|\s*([一二三四五六七八九1-9])\s*千(?:\s*([一二三四五六七八九1-9])\s*百?)?|\s*([一二三四五六七八九1-9]))?/g,
    (_, w, zeroBai, qian, bai, shortQian) => {
      const valOf = (ch) => (ch == null ? 0 : cnDigits[ch] != null ? cnDigits[ch] : Number(ch));
      const base = valOf(w) * 10000;
      if (zeroBai) return String(base + valOf(zeroBai) * 100);
      if (qian) return String(base + valOf(qian) * 1000 + valOf(bai) * 100);
      if (shortQian) return String(base + valOf(shortQian) * 1000);
      return String(base);
    }
  );
  working = working.replace(/(\d+(?:\.\d+)?)\s*[万wW](\d)?/g, (_, a, b) => {
    return String(Math.round(parseFloat(a) * 10000 + (b ? Number(b) * 1000 : 0)));
  });
  working = working.replace(/(\d+(?:\.\d+)?)\s*[kK]\b/g, (_, a) => String(Math.round(parseFloat(a) * 1000)));

  // 0. Explicit motor ID (e.g. "#12", "编号12", "12号马达", avoiding 4-digit years)
  const idMatch = working.match(/(?:#|编号\s*)([1-9]\d{0,2})(?!\d)|(?:^|\s)([1-9]\d{0,2})\s*号(?:马达|电机)?/);
  if (idMatch) {
    if (!dismissedSet.has("motorId")) parsed.motorId = Number(idMatch[1] || idMatch[2]);
    working = working.replace(idMatch[0], " ");
  }

  // 1. Year / batch version (works without spaces in Chinese: e.g. "找颗24年小红", "2020马达", "jc2025", "韩国大红")
  const namedVer = working.match(/(韩国大红|老大红|新大红|老hd)/i);
  const yearMatch = working.match(/(?:jc|tmac)?\s*(201[3-9]|202[0-9])\s*(?:年|款|版)?|(?:jc|tmac)?(1[3-9]|2[0-9])\s*(?:年|款|版)/i);
  if (namedVer) {
    if (!dismissedSet.has("year")) parsed.yearToken = namedVer[1].toLowerCase();
    working = working.replace(namedVer[0], " ");
  } else if (yearMatch) {
    const y = yearMatch[1] || ("20" + yearMatch[2]);
    if (!dismissedSet.has("year")) parsed.yearToken = y.toLowerCase();
    working = working.replace(yearMatch[0], " ");
  }

  // 2. RPM Range ("30000到32000", "31000~32500") or Single Target RPM (15,000 .. 50,000)
  const isLoadedTarget = /负载|带载|过弯转速|弯道转速/.test(working);
  const rangeMatch = working.match(/([1-4]\d{4}|50000)\s*(?:转|rpm)?\s*(?:到|至|~|～|-|—)\s*([1-4]\d{4}|50000)\s*(?:转|rpm)?/i);
  if (rangeMatch) {
    const a = Number(rangeMatch[1]);
    const b = Number(rangeMatch[2]);
    if (!dismissedSet.has("rpm")) {
      parsed.rpmMin = Math.min(a, b);
      parsed.rpmMax = Math.max(a, b);
      parsed.rpmTarget = Math.round((a + b) / 2);
      parsed.rpmMode = "range";
      if (isLoadedTarget) parsed.rpmField = "loadedRpm";
    }
    working = working.replace(rangeMatch[0], " ");
  } else {
    const rpmMatch = working.match(/(?:高于|大于|超过|至少|不低于|低于|小于|不超过|不到|最多)?\s*([1-4]\d{4}|50000)\s*(?:转|rpm)?\s*(以上|超|出头|以下|以内|不超过|左右|附近|上下|差不多)?/i);
    if (rpmMatch) {
      if (!dismissedSet.has("rpm")) {
        parsed.rpmTarget = Number(rpmMatch[1]);
        if (isLoadedTarget) parsed.rpmField = "loadedRpm";
        const full = rpmMatch[0];
        if (/以上|超|高于|大于|超过|至少|不低于/.test(full)) parsed.rpmMode = "min";
        else if (/以下|以内|不超过|低于|小于|不到|最多/.test(full)) parsed.rpmMode = "max";
        else parsed.rpmMode = "around";
      }
      working = working.replace(rpmMatch[0], " ");
    }
  }

  // 2b. Explicit spoken current bound ("电流0.65以下", "0.6安以内", "<0.65A")
  const curNumMatch = working.match(/(?:空载)?(?:电流|耗电)?\s*(?:低于|小于|不超过|不到|<|<=|≤)?\s*(0\.[3-9]\d?|1\.[0-5]\d?)\s*(?:a|安培|安)\s*(?:以下|以内|左右)?|(?:电流|耗电)\s*(?:低于|小于|不超过|不到|<|<=|≤)\s*(0\.[3-9]\d?|1\.[0-5]\d?)/i);
  if (curNumMatch) {
    if (!dismissedSet.has("maxCurrent")) parsed.maxCurrent = Number(curNumMatch[1] || curNumMatch[2]);
    working = working.replace(curNumMatch[0], " ");
  }

  // 3. Category ("小红" / "大红" / "黄银" / "HD" / "MD")
  const catMatch = working.match(/小红|大红|黄银|hyper\s*dash|mach\s*dash|\bhd[23]?\b|\bmd\b/i);
  if (catMatch) {
    if (!dismissedSet.has("category")) {
      const token = catMatch[0].toLowerCase();
      parsed.category = /^hd|hyper/.test(token) ? "小红" : /^md|mach/.test(token) ? "大红" : catMatch[0];
    }
    working = working.replace(catMatch[0], " ");
  }

  // 4. Rich spoken racer intents (broad synonym coverage so spoken terms never leak into raw note keywords)
  const rules = [
    ["lowCurrent", /电流小|电流低|低电流|低流|省电|不费电|耗电小|耗电低|吃电少|续航好|耐跑/g],
    ["highTorque", /扭力大|高扭力|高扭|扭力高|扭力强|扭力足|扭矩大|高扭矩|扭矩高|扭矩强|扭矩足|有劲|有力|力气大|劲大|爬坡猛|爬坡强|爬坡好|能爬坡|爬坡|上坡|顶坡|大坡|好汉坡|立体道|多弯|弯多|弯道强|过弯猛|过弯好|过弯稳|保速好|保速高|高保速|不掉速|掉速少|掉速小|抗掉速|爆发力强|爆发力高|爆发猛|爆发好|提速猛|出弯快/g],
    ["lowTorque", /扭力小|低扭力|低扭|扭力低|扭矩小|低扭矩|扭矩低|偏柔|柔和|泄力|软一点/g],
    ["highSpeed", /极速高|转速高|高转速|高转|转数高|速度快|快一点|更快|直道快|直道猛|平跑|高速道|冲直道|极速快/g],
    ["highConc", /不震手|不麻手|不震|震动小|震动低|微震|同心度高|同心好|高同心|同心高|同心佳|顺滑|很顺|丝滑|滑行久|滑行长|声音小|声音纯|声音好|声音顺|安静|平顺|不抖|抖动小|轴正/g],
    ["strongMagnet", /磁力强|磁力足|磁力饱满|磁力大|磁力好|强磁|不退磁|满磁/g],
    ["lowRes", /内阻低|内阻小|低内阻|极低内阻|通电猛|启停稳|转速差小/g],
    ["healthyOnly", /状态好|体质好|健康|极品|主力|比赛用|上赛|能比赛|不热衰|不跳火|无跳火|比较稳|稳一点|很稳|稳定|极稳|干净|不用洗|已清洗|刚洗/g],
    ["markedOnly", /临时标记|已标记|星标|收藏|标星/g],
  ];
  for (const [field, re] of rules) {
    if (re.test(working)) {
      if (!dismissedSet.has(field)) parsed[field] = true;
      working = working.replace(re, " ");
    }
  }

  // 5. Strip conversational grammar / filler phrases, then split remaining fragments into discrete tokens
  working = working
    .replace(/(?:帮我|给我|替我|麻烦|请问|我想|我要|想要|需要|能不能|有没有|找一?[颗只个台]?|选一?[颗只个台]?|挑一?[颗只个台]?|来一?[颗只个台]?|拿一?[颗只个台]?|看一?下|看看|推荐|筛选|搜索|匹配|合适|适合|能跑|用来|拿来|今天|现在|目前|库里|车库|里面|最好|尽量|稍微|比较|相对|特别|非常|超级|一点|一些|一下|左右|附近|大概|差不多|上下|以上|以下|以内|而且|并且|同时|以及|或者|还是|还有|负载|带载|空载|转速|转数|电流|扭力|扭矩|同心度|同心|磁力|内阻|马达|电机|四驱车|赛道|跑道)/g, " ")
    .replace(/(?:^|\s)[一两这那哪][颗只个台](?=\s|$)/g, " ")
    .replace(/[的了呢吧啊呀嘛喔哦哈呗]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (working && !dismissedSet.has("keyword")) {
    const rawTokens = working.split(/\s+/).map((t) => t.trim()).filter((t) => t.length >= 1 && !/^[用跑给找选挑拿看很挺更最]$/.test(t));
    if (Array.isArray(motors) && motors.length) {
      const corpus = motors.map((m) => `${m.nickname || ""} ${m.notes || ""} ${m.motorYear || ""} ${m.category || ""}`.toLowerCase());
      for (const tok of rawTokens) {
        const low = tok.toLowerCase();
        if (corpus.some((text) => text.includes(low))) parsed.keywords.push(tok);
        else parsed.unmatchedTokens.push(tok);
      }
      parsed.keyword = parsed.keywords.join(" ");
    } else {
      parsed.keywords = rawTokens;
      parsed.keyword = rawTokens.join(" ");
    }
  }

  // Assemble explainable, one-tap-removable chips
  if (parsed.motorId != null) parsed.chips.push({ key: "motorId", label: `编号 #${parsed.motorId}` });
  if (parsed.rpmMode === "range" && parsed.rpmMin != null && parsed.rpmMax != null) {
    const kind = parsed.rpmField === "loadedRpm" ? "负载" : "空载";
    parsed.chips.push({ key: "rpm", label: `${kind} ${parsed.rpmMin.toLocaleString("zh-CN")}~${parsed.rpmMax.toLocaleString("zh-CN")}转` });
  } else if (parsed.rpmTarget != null) {
    const op = parsed.rpmMode === "min" ? "≥" : parsed.rpmMode === "max" ? "≤" : "≈";
    const kind = parsed.rpmField === "loadedRpm" ? "负载" : "空载";
    parsed.chips.push({ key: "rpm", label: `${kind} ${op} ${parsed.rpmTarget.toLocaleString("zh-CN")} RPM` });
  }
  if (parsed.maxCurrent != null) parsed.chips.push({ key: "maxCurrent", label: `电流 < ${parsed.maxCurrent}A` });
  if (parsed.category) parsed.chips.push({ key: "category", label: `品类: ${parsed.category}` });
  if (parsed.yearToken) parsed.chips.push({ key: "year", label: `版本: ${parsed.yearToken.toUpperCase()}` });
  if (parsed.lowCurrent) parsed.chips.push({ key: "lowCurrent", label: "电流小·省电" });
  if (parsed.highTorque) parsed.chips.push({ key: "highTorque", label: "扭力大·高保速" });
  if (parsed.lowTorque) parsed.chips.push({ key: "lowTorque", label: "扭力偏柔" });
  if (parsed.highSpeed) parsed.chips.push({ key: "highSpeed", label: "极速高·直道快" });
  if (parsed.highConc) parsed.chips.push({ key: "highConc", label: "高同心·不震手" });
  if (parsed.strongMagnet) parsed.chips.push({ key: "strongMagnet", label: "磁力饱满" });
  if (parsed.lowRes) parsed.chips.push({ key: "lowRes", label: "内阻低·通电猛" });
  if (parsed.healthyOnly) parsed.chips.push({ key: "healthyOnly", label: "状态稳·免洗" });
  if (parsed.markedOnly) parsed.chips.push({ key: "markedOnly", label: "★ 已标记" });
  if (parsed.keyword) parsed.chips.push({ key: "keyword", label: `备注: ${parsed.keyword}` });

  return parsed;
}

function rankMotorsForFinder(motors, options = {}) {
  const {
    query = "",
    notes = "",
    dismissed = [],
    preset = "all", // "all" | "speed" | "corner" | "slope"
    category = "",
    motorYear = "",
    unloadedRpm = null,
    loadedRpm = null,
    maxCurrent = null,
    torquePreference = "any", // "any" | "high" | "low"
    highConcOnly = false,
    excludeBad = false,
    cleanInterval = 10,
    allowFallback = false,
  } = options;

  const list = Array.isArray(motors) ? motors : [];
  const spoken = parseSpokenMotorQuery(query, dismissed, list);
  const explicitNotes = String(notes || "").trim().toLowerCase();
  const effCategory = category || spoken.category;
  const effMaxCurrent = maxCurrent != null ? Number(maxCurrent) : spoken.maxCurrent;
  const effTargetUnl = unloadedRpm != null ? Number(unloadedRpm) : (spoken.rpmField === "unloadedRpm" ? spoken.rpmTarget : null);
  const effTargetLoad = loadedRpm != null ? Number(loadedRpm) : (spoken.rpmField === "loadedRpm" ? spoken.rpmTarget : null);
  const effHighTq = torquePreference === "high" || spoken.highTorque;
  const effLowTq = torquePreference === "low" || spoken.lowTorque;
  const effHighConc = highConcOnly || spoken.highConc;
  const effExcludeBad = excludeBad || spoken.healthyOnly;

  const hasStructuredIntent = Boolean(
    spoken.motorId != null || effCategory || motorYear || spoken.yearToken ||
    effTargetUnl != null || effTargetLoad != null || effMaxCurrent != null ||
    spoken.lowCurrent || effHighTq || effLowTq || spoken.highSpeed ||
    effHighConc || spoken.strongMagnet || spoken.lowRes || effExcludeBad ||
    spoken.markedOnly || preset !== "all" || explicitNotes || spoken.keywords.length
  );

  const allTorques = list.map((m) => torqueRatio(m.loadedRpm, m.unloadedRpm)).filter((v) => v != null);
  const torqueMid = median(allTorques);
  const allCurrents = list.map((m) => finiteOrNull(m.current)).filter((v) => v != null);
  const currentMid = median(allCurrents);

  const scoreMotor = (motor, diag, penalty = 0) => {
    const unl = finiteOrNull(motor.unloadedRpm) || 30000;
    const midPct = torqueRatio(motor.loadedRpm, motor.unloadedRpm);
    const hvyPct = torqueRatio(motor.heavyRpm, motor.unloadedRpm);
    const cur = finiteOrNull(motor.current);
    const vib = finiteOrNull(motor.vibrationG);

    const sSpeed = Math.min(100, Math.max(0, (unl - 28500) / 65));
    const sMid = midPct != null ? Math.min(100, Math.max(0, (midPct - 74) * 7.2)) : 55;
    const sHvy = hvyPct != null ? Math.min(100, Math.max(0, (hvyPct - 62) * 6.5)) : sMid;
    const sTorque = 0.45 * sMid + 0.55 * sHvy;
    const sEff = cur != null ? Math.min(100, Math.max(0, ((0.85 - cur) / 0.32) * 100)) : 55;
    const sConc = vib != null ? Math.min(100, Math.max(0, ((0.55 - vib) / 0.42) * 100)) : (diag.concentricityScore || 65);

    let wTarget = 0;
    let wSpeed = 0.25;
    let wTorque = 0.30;
    let wEff = 0.20;
    let wConc = 0.25;

    if (preset === "speed") { wSpeed = 0.50; wConc = 0.30; wTorque = 0.15; wEff = 0.05; }
    else if (preset === "corner") { wTorque = 0.48; wEff = 0.28; wConc = 0.19; wSpeed = 0.05; }
    else if (preset === "slope") { wTorque = 0.65; wConc = 0.20; wEff = 0.10; wSpeed = 0.05; }

    if (spoken.highSpeed) wSpeed += 0.70;
    if (spoken.lowCurrent) wEff += 0.65;
    if (effHighTq) wTorque += 0.70;
    if (effLowTq) wTorque = 0.05;
    if (effHighConc) wConc += 0.60;

    let sTarget = 100;
    const diffs = [];
    if (effTargetUnl != null && motor.unloadedRpm != null) {
      if (spoken.rpmMode === "range" && unloadedRpm == null) {
        const d = motor.unloadedRpm < spoken.rpmMin ? spoken.rpmMin - motor.unloadedRpm
          : (motor.unloadedRpm > spoken.rpmMax ? motor.unloadedRpm - spoken.rpmMax : 0);
        diffs.push(d);
      } else if (spoken.rpmMode === "min" && unloadedRpm == null) {
        diffs.push(Math.max(0, effTargetUnl - motor.unloadedRpm));
      } else if (spoken.rpmMode === "max" && unloadedRpm == null) {
        diffs.push(Math.max(0, motor.unloadedRpm - effTargetUnl));
      } else {
        diffs.push(Math.abs(motor.unloadedRpm - effTargetUnl));
      }
    }
    if (effTargetLoad != null && motor.loadedRpm != null) {
      diffs.push(Math.abs(motor.loadedRpm - effTargetLoad));
    }

    const reasons = [];
    if (effTargetUnl != null && motor.unloadedRpm != null) {
      const delta = Math.round(motor.unloadedRpm - effTargetUnl);
      reasons.push(Math.abs(delta) <= 150 ? "转速正中目标" : `较目标${delta > 0 ? "+" : ""}${delta}转`);
    }
    if (midPct != null && (effHighTq || preset === "corner" || preset === "slope")) reasons.push(`保速 ${Math.round(midPct)}%`);
    if (cur != null && (spoken.lowCurrent || effMaxCurrent != null)) reasons.push(`耗电 ${cur.toFixed(2)}A`);
    if (diag.concentricityKey === "ok" && (effHighConc || vib != null)) reasons.push("顺滑不震手");
    if (diag.magnetLabel === "强磁饱满") reasons.push("磁力饱满");
    else if (diag.internalResMohm != null && diag.internalResMohm <= 260 && spoken.lowRes) reasons.push("内阻极低");

    if (diffs.length) {
      const meanDiff = diffs.reduce((a, b) => a + b, 0) / diffs.length;
      if (!spoken.lowCurrent && !effHighTq && !effHighConc && !spoken.highSpeed && !spoken.strongMagnet && !spoken.lowRes && preset === "all" && penalty === 0 && spoken.rpmMode === "around") {
        const exactScore = Math.max(0, (1 - meanDiff / 1500) * 100);
        return {
          motor,
          matchValue: exactScore,
          matchPercent: Math.round(exactScore),
          matchReason: reasons.slice(0, 3).join(" · "),
          parsedChips: spoken.chips,
        };
      }
      sTarget = Math.max(0, 100 - meanDiff / 22);
      wTarget = 1.10;
      if (!spoken.highSpeed) wSpeed = 0.05;
    }

    const sumW = wTarget + wSpeed + wTorque + wEff + wConc;
    let score = (wTarget * sTarget + wSpeed * sSpeed + wTorque * sTorque + wEff * sEff + wConc * sConc) / sumW;

    if (spoken.lowCurrent && cur != null && currentMid != null && cur > currentMid) score -= 12;
    if (spoken.strongMagnet) score += diag.magnetLabel === "强磁饱满" ? 8 : (diag.magnetTone === "bad" ? -25 : 0);
    if (spoken.lowRes && diag.internalResMohm != null) score += diag.internalResMohm <= 260 ? 7 : (diag.internalResMohm > 420 ? -16 : 0);
    if (effLowTq && midPct != null) score = 0.6 * (100 - sTorque) + 0.4 * score;
    score -= penalty;

    const clamped = Math.max(1, Math.min(99, score));
    return {
      motor,
      matchValue: clamped,
      matchPercent: Math.round(clamped),
      matchReason: reasons.slice(0, 3).join(" · "),
      parsedChips: spoken.chips,
    };
  };

  // If the user typed a spoken query whose ONLY words matched zero motors and zero intents, strict pass yields []
  const onlyUnmatchedWords = Boolean(String(query || "").trim() && !hasStructuredIntent && spoken.unmatchedTokens.length);

  const strictMatches = onlyUnmatchedWords ? [] : list
    .map((motor) => {
      const usesSinceClean = Math.max(0, (Number(motor.uses) || 0) - (Number(motor.lastCleanedAtUses) || 0));
      const isDue = Boolean(motor.needsCleaning) || usesSinceClean >= cleanInterval;
      const diag = diagnoseMotor(motor, isDue);
      return { motor, isDue, diag };
    })
    .filter(({ motor, isDue, diag }) => {
      if (spoken.motorId != null && motor.id !== spoken.motorId) return false;
      if (spoken.markedOnly && !motor.tempMarked) return false;
      if (effExcludeBad && (isDue || diag.stabilityKey === "fade" || diag.concentricityKey === "bad" || diag.magnetTone === "bad")) return false;
      if (spoken.strongMagnet && diag.magnetTone === "bad") return false;
      if (effCategory && String(motor.category || "") !== effCategory) return false;
      if (motorYear && String(motor.motorYear || "") !== motorYear) return false;
      if (spoken.yearToken && !String(motor.motorYear || "").toLowerCase().includes(spoken.yearToken)) return false;

      const hay = `${motor.nickname || ""} ${motor.notes || ""} ${motor.motorYear || ""} ${motor.category || ""}`.toLowerCase();
      if (explicitNotes && !hay.includes(explicitNotes)) return false;
      if (spoken.keywords.length && !spoken.keywords.every((tok) => hay.includes(tok.toLowerCase()))) return false;

      if (effMaxCurrent != null && (motor.current == null || Number(motor.current) >= Number(effMaxCurrent))) return false;
      if (effHighConc && motor.vibrationG != null && Number(motor.vibrationG) > 0.25) return false;

      if (torquePreference !== "any") {
        const tq = torqueRatio(motor.loadedRpm, motor.unloadedRpm);
        if (tq == null || torqueMid == null) return false;
        if (torquePreference === "high" && tq < torqueMid) return false;
        if (torquePreference === "low" && tq >= torqueMid) return false;
      }

      if (effTargetUnl != null) {
        if (motor.unloadedRpm == null) return false;
        if (spoken.rpmTarget != null && unloadedRpm == null) {
          if (spoken.rpmMode === "range" && (motor.unloadedRpm < spoken.rpmMin - 200 || motor.unloadedRpm > spoken.rpmMax + 200)) return false;
          if (spoken.rpmMode === "min" && motor.unloadedRpm < effTargetUnl - 200) return false;
          if (spoken.rpmMode === "max" && motor.unloadedRpm > effTargetUnl + 200) return false;
          if (spoken.rpmMode === "around" && Math.abs(motor.unloadedRpm - effTargetUnl) > 2200) return false;
        } else if (Math.abs(motor.unloadedRpm - effTargetUnl) > 1500) {
          return false;
        }
      }

      if (effTargetLoad != null) {
        if (motor.loadedRpm == null) return false;
        if (spoken.rpmTarget != null && loadedRpm == null) {
          if (spoken.rpmMode === "range" && (motor.loadedRpm < spoken.rpmMin - 200 || motor.loadedRpm > spoken.rpmMax + 200)) return false;
          if (spoken.rpmMode === "min" && motor.loadedRpm < effTargetLoad - 200) return false;
          if (spoken.rpmMode === "max" && motor.loadedRpm > effTargetLoad + 200) return false;
          if (spoken.rpmMode === "around" && Math.abs(motor.loadedRpm - effTargetLoad) > 2000) return false;
        } else if (Math.abs(motor.loadedRpm - effTargetLoad) > 1800) {
          return false;
        }
      }

      return true;
    })
    .map(({ motor, diag }) => scoreMotor(motor, diag, 0))
    .sort((a, b) => b.matchValue - a.matchValue || a.motor.id - b.motor.id);

  if (strictMatches.length || !allowFallback || !list.length) return strictMatches;

  // Soft-relaxation fallback for voice/spoken search: never hit a 0-result dead end when garage is non-empty!
  const hasCategoryInFleet = Boolean(effCategory && list.some((m) => String(m.category || "") === effCategory));
  return list
    .filter((m) => !hasCategoryInFleet || String(m.category || "") === effCategory)
    .map((motor) => {
      const usesSinceClean = Math.max(0, (Number(motor.uses) || 0) - (Number(motor.lastCleanedAtUses) || 0));
      const isDue = Boolean(motor.needsCleaning) || usesSinceClean >= cleanInterval;
      const diag = diagnoseMotor(motor, isDue);
      let penalty = 8;
      if (effCategory && String(motor.category || "") !== effCategory) penalty += 22;
      if (spoken.yearToken && !String(motor.motorYear || "").toLowerCase().includes(spoken.yearToken)) penalty += 14;
      if (effMaxCurrent != null && (motor.current == null || Number(motor.current) >= Number(effMaxCurrent))) penalty += 14;
      if (effHighConc && motor.vibrationG != null && Number(motor.vibrationG) > 0.25) penalty += 16;
      if (effExcludeBad && (isDue || diag.healthTone === "bad")) penalty += 20;
      const item = scoreMotor(motor, diag, penalty);
      return { ...item, approximate: true };
    })
    .sort((a, b) => b.matchValue - a.matchValue || a.motor.id - b.motor.id)
    .slice(0, 6);
}

module.exports = {
  UNLOADED_PULSE_END_S,
  UNLOADED_SETTLE_S,
  UNLOADED_DURATION_S,
  LOADED_MID_SETTLE_S,
  LOADED_MID_END_S,
  LOADED_HEAVY_SETTLE_S,
  LOADED_DURATION_S,
  median,
  roundTo,
  analyzeUnloadedTrace,
  analyzeLoadedTrace,
  torqueRatio,
  scoreRpmSpread,
  scoreRpmJitter,
  scoreConcentricity,
  computeElectromagnetics,
  diagnoseMotor,
  todayDateString,
  formatMotorAge,
  parseSpokenMotorQuery,
  rankMotorsForFinder,
};
