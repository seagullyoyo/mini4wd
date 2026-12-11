const RampSim = require("../../utils/ramp-sim-core");
const storage = require("../../utils/storage");

const WHEEL_PRESETS = ["22.5", "22.8", "23.0", "23.5", "24.0"];
const THICK_OPTIONS = [1, 2, 3];
const FROG_SPECS = [
  { preset: "8", diameter: 8, label: "830·8mm" },
  { preset: "6", diameter: 6, label: "620·6mm" },
  { preset: "5", diameter: 5, label: "520·5mm" },
];

const RAMP_OPTIONS = [
  { key: "super-ba", label: "超级BA" },
  { key: "bank-45", label: "45°坡弯" },
  { key: "custom", label: "自定义弧度" },
];

const EMPTY_PLAN_VM = {
  rank: 1,
  tag: "",
  leftStrength: "0.0",
  rightStrength: "0.0",
  leftRatioText: "0%",
  rightRatioText: "0%",
  leftFeel: "未擦刹",
  rightFeel: "完全不蹭",
  leftArea: 0,
  leftLen: 0,
  leftAngle: "0.0",
  rightSub: "",
  flatGapText: "—",
  brakes: [],
  frogs: [],
  setupRows: [],
  offSummaryText: "",
};

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const round1 = (v) => Math.round(v * 10) / 10;
const round2 = (v) => Math.round(v * 100) / 100;
const fmt = (v, n = 1) => Number(v).toFixed(n).replace(/\.?0+$/, "");

function formatKappaStr(k) {
  const kv = clamp(Number(k) || 0, 0, 1);
  return kv <= 1e-7 ? "0" : Number(kv.toFixed(5)).toString();
}

function radiusTextFromKappa(k) {
  const kv = Number(k) || 0;
  if (kv <= 1e-7) return "平地 R = ∞";
  return "R = " + (1 / kv).toFixed(1) + " mm";
}

function sliderFromKappa(k) {
  const kv = clamp(Number(k) || 0, 0, 0.006);
  return Math.round(kv * 100000);
}

function normalizeSavedRamp(rawKey, savedKappa, legacyRadius, fallbackKey, fallbackKappa) {
  if (rawKey === "super-ba" || rawKey === "bank-45") {
    return { key: rawKey, kappa: formatKappaStr(savedKappa ?? fallbackKappa) };
  }
  if (rawKey === "r480") return { key: "custom", kappa: formatKappaStr(1 / 480) };
  if (rawKey === "r300") return { key: "custom", kappa: formatKappaStr(1 / 300) };
  if (rawKey === "r800") return { key: "custom", kappa: formatKappaStr(1 / 800) };
  if (rawKey === "flat") return { key: "custom", kappa: "0" };
  if (rawKey === "custom") {
    if (savedKappa != null && savedKappa !== "") {
      return { key: "custom", kappa: formatKappaStr(savedKappa) };
    }
    const r = Number(legacyRadius);
    return { key: "custom", kappa: r > 0 ? formatKappaStr(1 / clamp(r, 60, 5000)) : "0" };
  }
  return { key: fallbackKey, kappa: formatKappaStr(fallbackKappa) };
}

function resolveRampSpec(key, customKappaStr) {
  if (key === "super-ba") {
    return { terrainId: "super-ba", curvature: 0, name: "超级BA", desc: "-2°下坡12cm → +14°上坡20cm" };
  }
  if (key === "bank-45") {
    return { terrainId: "bank-45", curvature: 0, name: "45°坡弯", desc: "R≈643mm · +16.93° (高2.79cm)" };
  }
  const kv = clamp(Number(customKappaStr) || 0, 0, 1);
  if (kv <= 1e-7) {
    return { terrainId: "curve", curvature: 0, name: "平地(κ=0)", desc: "自定义弧度 · κ=0 (平地 R=∞)" };
  }
  const R = 1 / kv;
  return {
    terrainId: "curve",
    curvature: kv,
    name: "弧度 R" + Math.round(R),
    desc: "κ=" + kv.toFixed(5) + " · R=" + R.toFixed(1) + "mm",
  };
}

function defaultVehicleCfg() {
  const base = RampSim.clone(RampSim.DEFAULTS);
  base.mounts[0].lift = 0;
  base.mounts[0].length = 35;
  base.mounts[1].lift = 0;
  base.mounts[1].length = 50;
  return base;
}

function formFromCfg(cfg) {
  const fm = (cfg.mounts || []).find((m) => m.id === "front") || { lift: 0, length: 35 };
  const rm = (cfg.mounts || []).find((m) => m.id === "rear") || { lift: 0, length: 50 };
  return {
    wheelDiameter: fmt(cfg.wheelDiameter, 1),
    wheelbase: fmt(cfg.wheelbase, 1),
    frameDrop: fmt(cfg.frameDrop, 2),
    frontLift: fmt(fm.lift, 1),
    frontLength: fmt(fm.length, 1),
    rearLift: fmt(rm.lift, 1),
    rearLength: fmt(rm.length, 1),
  };
}

function computeClearanceSummary(cfg) {
  const r = cfg.wheelDiameter / 2;
  const trs = RampSim.trays(cfg);
  const fTray = trs.find((t) => t.id === "front");
  const rTray = trs.find((t) => t.id === "rear");
  return {
    chassis: (r - cfg.frameDrop).toFixed(2),
    frontTray: (r + (fTray ? fTray.bottom : 0)).toFixed(2),
    rearTray: (r + (rTray ? rTray.bottom : 0)).toFixed(2),
  };
}

function formatPlanViewModel(plan) {
  const mL = plan.metrics.left;
  const mR = plan.metrics.right;
  const safeNum = (v) => (Number.isFinite(v) ? v : 0);
  const pct = (v) => Math.round(safeNum(v) * 100) + "%";
  const sL = safeNum(mL.strength);
  const sR = safeNum(mR.strength);
  const leftFeel = sL >= 25 ? "强力重刹" : sL >= 8 ? "适中制动" : safeNum(mL.ratio) > 0 ? "轻蹭微刹" : "未擦刹";
  const rightFeel = mR.ratio === 0 ? "完全不蹭" : sR < 5 ? "轻微扫擦" : "明显拖刹";
  const rightSub = mR.ratio === 0
    ? "零蹭放行" + (Number.isFinite(mR.minGap) ? " · 最小间隙 " + mR.minGap.toFixed(2) + "mm" : "")
    : "擦地面积 " + Math.round(safeNum(mR.avgContactArea)) + "mm² · 行程 " + Math.round(safeNum(mR.contactLength)) + "mm";
  const cleanItems = (arr) => (arr || []).map((item) => ({
    id: String(item.id || ""),
    name: String(item.name || ""),
    enabled: Boolean(item.enabled),
    summary: String(item.summary || ""),
  }));
  const setupRows = [];
  const offParts = [];
  for (const b of (plan.structured && plan.structured.brakes) || []) {
    const shortName = b.id === "front" ? "前海绵" : "后海绵";
    if (!b.enabled) {
      offParts.push(shortName);
      continue;
    }
    const isFlat = Math.abs((Number(b.thickness) || 0) - (Number(b.thin) || 0)) < 1e-6;
    const specText = isFlat
      ? "平贴 " + fmt(b.thickness, 1) + "mm"
      : fmt(b.thickness, 1) + "→" + fmt(b.thin, 1) + "mm " + (b.id === "front" ? "前薄" : "尾薄");
    const ed = Number(b.edgeDist) || 0;
    const edgeText = ed < 0.05
      ? (b.id === "front" ? "齐前边" : "齐尾边")
      : (b.id === "front" ? "退" : "缩") + fmt(ed, 1) + "mm";
    const posText = "长" + fmt(b.length, 1) + " · " + edgeText;
    const checkText = Number.isFinite(b.flatGapMm) ? "离地 " + Number(b.flatGapMm).toFixed(2) + "mm" : "—";
    setupRows.push({
      key: "brake-" + String(b.id || ""),
      kind: "brake",
      name: shortName,
      specText,
      posText,
      checkText,
    });
  }
  for (const f of (plan.structured && plan.structured.frogs) || []) {
    const shortName = f.id === "front" ? "前蛙腿" : f.id === "waist" ? "腰蛙腿" : "后蛙腿";
    if (!f.enabled) {
      offParts.push(shortName);
      continue;
    }
    const bearingCode = f.preset === "8" ? "830" : f.preset === "6" ? "620" : f.preset === "5" ? "520" : "";
    const specText = bearingCode ? bearingCode + " · Ø" + fmt(f.diameter, 1) + "mm" : "Ø" + fmt(f.diameter, 1) + "mm";
    const posText = "距" + (f.id === "front" ? "前轴 " : "后轴 ") + fmt(f.axleDist, 1) + "mm";
    const checkText = f.id === "front" ? "齐前托板" : "齐后托板";
    setupRows.push({
      key: "frog-" + String(f.id || ""),
      kind: "frog",
      name: shortName,
      specText,
      posText,
      checkText,
    });
  }
  return {
    rank: Number(plan.rank) || 0,
    tag: String(plan.tag || ""),
    leftStrength: sL.toFixed(1),
    rightStrength: sR.toFixed(1),
    leftRatioText: pct(mL.ratio),
    rightRatioText: mR.ratio === 0 ? "0%零蹭" : pct(mR.ratio),
    leftFeel,
    rightFeel,
    leftArea: Math.round(safeNum(mL.avgContactArea)),
    leftLen: Math.round(safeNum(mL.contactLength)),
    leftAngle: safeNum(mL.avgEntryAngleDeg).toFixed(1),
    rightSub,
    flatGapText: Number.isFinite(plan.flatMinGap) ? plan.flatMinGap.toFixed(2) + " mm" : "充裕",
    brakes: cleanItems(plan.structured && plan.structured.brakes),
    frogs: cleanItems(plan.structured && plan.structured.frogs),
    setupRows,
    offSummaryText: offParts.join(" · "),
  };
}

Page({
  data: {
    stage: "setup",
    wheelPresets: WHEEL_PRESETS,
    thickOptions: THICK_OPTIONS,
    frogSpecs: FROG_SPECS,
    rampOptions: RAMP_OPTIONS,
    showAdvancedGeo: false,

    form: formFromCfg(defaultVehicleCfg()),
    clearanceSummary: computeClearanceSummary(defaultVehicleCfg()),
    rampAKey: "super-ba",
    rampBKey: "bank-45",
    customKappaA: "0.00208",
    customKappaB: "0.00125",
    customRadiusTextA: "R = 480.8 mm",
    customRadiusTextB: "R = 800.0 mm",
    customSliderA: 208,
    customSliderB: 125,
    rampAName: "超级BA",
    rampBName: "45°坡弯",
    rampADesc: "-2°下坡12cm → +14°上坡20cm",
    rampBDesc: "R≈643mm · +16.93° (高2.79cm)",
    validationError: "",

    computing: false,
    computePct: 0,
    hasSuggestion: false,
    suggestionFeasible: true,
    identicalTerrains: false,
    infeasibleReason: "",
    searchStatsText: "",
    selectedRank: 1,
    topPlans: [],
    activePlan: EMPTY_PLAN_VM,
    blueprintZoom: "full",

    demoView: "split",
    progressPermille: 350,
    progressMmText: "0.0 mm",
    playing: false,
    playSpeed: 1,
    liveA: { pitch: "0.0", status: "主轮接地" },
    liveB: { pitch: "0.0", status: "主轮接地" },
    compareRows: [],

    tunerOpen: false,
    tunerTab: "brakes",
    activeBrakeCount: 0,
    activeFrogCount: 0,
    flatBrakeWarn: "",
    flatFrogWarn: "",
    tunerBrakes: [],
    tunerFrogs: [],
  },

  onLoad() {
    this._unloaded = false;
    this._optJobId = 0;
    this._userId = null;
    this._cfg = defaultVehicleCfg();
    this._suggestionResult = null;
    this._playTimer = null;
    this._lastTickAt = 0;
    this._loupe = null;
    this._canvasRect = null;
    this._demoCanvas = null;
    this.restoreFromStorage();
  },

  onShow() {
    this._unloaded = false;
    this._demoCanvas = null;
    const user = storage.getCurrentUser();
    if (this._userId && this._userId !== user.id) {
      this._optJobId += 1;
      this.stopPlay();
      this.restoreFromStorage();
    }
    this._userId = user.id;
    this.scheduleRender();
  },

  onHide() {
    this.stopPlay();
    this.persistState();
  },

  onUnload() {
    this._unloaded = true;
    this._optJobId += 1;
    this._demoCanvas = null;
    this.stopPlay();
    this.persistState();
  },

  noop() {},

  restoreFromStorage() {
    const user = storage.getCurrentUser();
    this._userId = user.id;
    this._demoCanvas = null;
    const saved = storage.getBrakeSimState(user.id);
    if (saved && saved.cfg) {
      const candidate = RampSim.clone(saved.cfg);
      candidate.terrainId = "curve";
      candidate.curvature = RampSim.DEFAULTS.curvature;
      candidate.position = 0;
      if (RampSim.validate(candidate).length === 0) {
        this._cfg = candidate;
      }
      const normA = normalizeSavedRamp(saved.rampAKey, saved.customKappaA, saved.customRadiusA, "super-ba", 0.00208);
      const normB = normalizeSavedRamp(saved.rampBKey, saved.customKappaB, saved.customRadiusB, "bank-45", 0.00125);
      this.setData({
        computing: false,
        form: formFromCfg(this._cfg),
        rampAKey: normA.key,
        rampBKey: normB.key,
        customKappaA: normA.kappa,
        customKappaB: normB.kappa,
      });
    } else {
      this._cfg = defaultVehicleCfg();
      this.setData({
        computing: false,
        form: formFromCfg(this._cfg),
        rampAKey: "super-ba",
        rampBKey: "bank-45",
        customKappaA: "0.00208",
        customKappaB: "0.00125",
      });
    }
    this._suggestionResult = null;
    this.syncDerivedState(false);
  },

  persistState() {
    if (!this._userId) return;
    storage.saveBrakeSimState({
      cfg: this._cfg,
      rampAKey: this.data.rampAKey,
      rampBKey: this.data.rampBKey,
      customKappaA: this.data.customKappaA,
      customKappaB: this.data.customKappaB,
    }, this._userId);
  },

  buildSlotConfigs() {
    const specA = resolveRampSpec(this.data.rampAKey, this.data.customKappaA);
    const specB = resolveRampSpec(this.data.rampBKey, this.data.customKappaB);
    const cfgA = RampSim.clone(this._cfg);
    cfgA.terrainId = specA.terrainId;
    cfgA.curvature = specA.curvature;
    const cfgB = RampSim.clone(this._cfg);
    cfgB.terrainId = specB.terrainId;
    cfgB.curvature = specB.curvature;
    const ranges = RampSim.comparePlayRanges(cfgA, cfgB);
    const t = clamp(this.data.progressPermille / 1000, 0, 1);
    cfgA.position = ranges.A.min + (ranges.A.max - ranges.A.min) * t;
    cfgB.position = ranges.B.min + (ranges.B.max - ranges.B.min) * t;
    return { specA, specB, cfgA, cfgB, ranges };
  },

  buildManualPlanPatch(cfgA, cfgB, ranges) {
    const mA = RampSim.measureBrakeContact(cfgA, ranges.A);
    const mB = RampSim.measureBrakeContact(cfgB, ranges.B);
    const flatState = RampSim.solve({
      ...RampSim.clone(this._cfg),
      terrainId: "curve",
      curvature: 0,
      position: 0,
    });
    const flatBrakes = (flatState && flatState.polygons || []).filter((p) => p.type === "brake");
    const flatMinGap = flatBrakes.length ? Math.min(...flatBrakes.map((b) => b.gap)) : Infinity;
    const structured = RampSim.describeSetupStructured(this._cfg, mA, mB, flatMinGap);
    return {
      hasSuggestion: true,
      suggestionFeasible: true,
      selectedRank: 0,
      activePlan: formatPlanViewModel({
        rank: 0,
        tag: "手动微调 · 当前生效",
        metrics: { left: mA, right: mB },
        flatMinGap,
        structured,
      }),
    };
  },

  syncLiveFrameOnly() {
    const { cfgA, cfgB } = this.buildSlotConfigs();
    const sA = RampSim.solve(cfgA);
    const sB = RampSim.solve(cfgB);
    this._stateA = sA;
    this._stateB = sB;
    if (sA.errors.length || sB.errors.length) return;
    this.setData({
      progressMmText: (cfgA.position * cfgA.wheelbase).toFixed(1) + " mm",
      liveA: this.summarizeLiveState(sA),
      liveB: this.summarizeLiveState(sB),
      compareRows: this.buildCompareRows(sA, sB),
    }, () => {
      this.scheduleRender();
    });
  },

  syncDerivedState(invalidateSuggestion = false, opts = {}) {
    const { specA, specB, cfgA, cfgB, ranges } = this.buildSlotConfigs();
    const sA = RampSim.solve(cfgA);
    const sB = RampSim.solve(cfgB);
    this._stateA = sA;
    this._stateB = sB;

    const tunerVm = this.buildTunerViewModel();
    const patch = {
      form: formFromCfg(this._cfg),
      clearanceSummary: computeClearanceSummary(this._cfg),
      rampAName: specA.name,
      rampBName: specB.name,
      rampADesc: specA.desc,
      rampBDesc: specB.desc,
      customRadiusTextA: radiusTextFromKappa(this.data.customKappaA),
      customRadiusTextB: radiusTextFromKappa(this.data.customKappaB),
      customSliderA: sliderFromKappa(this.data.customKappaA),
      customSliderB: sliderFromKappa(this.data.customKappaB),
      validationError: "",
      ...tunerVm,
    };

    if (!sA.errors.length && !sB.errors.length) {
      patch.progressMmText = (cfgA.position * cfgA.wheelbase).toFixed(1) + " mm";
      patch.liveA = this.summarizeLiveState(sA);
      patch.liveB = this.summarizeLiveState(sB);
      patch.compareRows = this.buildCompareRows(sA, sB);
    }

    if (invalidateSuggestion) {
      this._suggestionResult = null;
      patch.hasSuggestion = false;
    } else if (opts.refreshManual) {
      Object.assign(patch, this.buildManualPlanPatch(cfgA, cfgB, ranges));
    }

    this.persistState();
    this.setData(patch, () => {
      this.scheduleRender();
    });
  },

  summarizeLiveState(s) {
    const pitch = (s.pose.theta * 180 / Math.PI).toFixed(1);
    const brakeTouch = s.polygons.filter((p) => p.type === "brake" && p.touching).map((p) => p.side === "front" ? "前刹" : "后刹");
    if (brakeTouch.length) {
      return { pitch, status: brakeTouch.join("+") + "擦地" };
    }
    const trayTouch = s.polygons.filter((p) => p.type === "tray" && p.touching);
    if (trayTouch.length) {
      return { pitch, status: "托板擦地" };
    }
    if (s.activeFrogs && s.activeFrogs.length) {
      return { pitch, status: s.activeFrogs.map((w) => w.name.replace("蛙腿", "蛙")).join("+") + "支撑" };
    }
    return { pitch, status: "主轮 " + s.mainGrounded + "/2" };
  },

  buildCompareRows(sA, sB) {
    const collect = (s) => {
      const map = new Map();
      for (const p of s.polygons.filter((x) => x.type === "brake")) {
        map.set(p.id, { name: p.name, touching: p.touching, gap: p.gap });
      }
      for (const w of s.wheels.filter((x) => x.kind === "frog")) {
        map.set("frog-" + w.id, { name: w.name, touching: w.touching, gap: w.gap });
      }
      for (const p of s.polygons.filter((x) => x.type === "tray")) {
        map.set("tray-" + p.id, { name: p.name, touching: p.touching, gap: p.gap });
      }
      for (const w of s.wheels.filter((x) => x.kind === "main")) {
        map.set("main-" + w.id, { name: w.name, touching: w.touching, gap: w.gap });
      }
      const frameSegs = s.segments.filter((x) => x.type === "frame");
      map.set("frame", {
        name: "底盘最低处",
        touching: frameSegs.some((x) => x.touching),
        gap: Math.min(...frameSegs.map((x) => x.gap)),
      });
      return map;
    };
    const mA = collect(sA);
    const mB = collect(sB);
    const fmtCell = (item) => {
      if (!item) return "—";
      if (item.touching) return "接地";
      return item.gap < 0.01 ? "<0.01mm" : item.gap.toFixed(2) + "mm";
    };
    const rows = [];
    for (const [key, a] of mA.entries()) {
      const b = mB.get(key);
      const isMain = key.startsWith("main-");
      const touchA = Boolean(a && a.touching);
      const touchB = Boolean(b && b.touching);
      rows.push({
        key,
        name: a.name,
        isMain,
        touchA,
        touchB,
        warnB: isMain ? !touchB : touchB,
        textA: fmtCell(a),
        textB: fmtCell(b),
        highlight: Boolean(a && b && a.touching !== b.touching),
      });
    }
    return rows;
  },

  buildTunerViewModel() {
    const cfg = this._cfg;
    const rMain = cfg.wheelDiameter / 2;
    const trs = RampSim.trays(cfg);
    let flatBrakeWarn = "";
    const tunerBrakes = (cfg.brakes || []).map((b) => {
      const eb = RampSim.brakeEdgeDistBounds(b.id, b.length, cfg);
      const ed = Math.max(0, round1(RampSim.brakeEdgeDist(b, cfg)));
      const tr = trs.find((t) => t.id === b.id);
      const flatGapMm = rMain + (tr ? tr.bottom : 0) - b.thickness;
      if (b.enabled && flatGapMm < 0.05) {
        flatBrakeWarn = b.name + "厚端平地离地仅 " + flatGapMm.toFixed(2) + "mm，平跑也会一直拖刹掉速；建议减薄海绵或抬高托板。";
      }
      return {
        id: b.id,
        name: b.name,
        enabled: Boolean(b.enabled),
        thickness: b.thickness,
        thin: fmt(b.thin, 1),
        length: fmt(b.length, 1),
        edgeDist: fmt(ed, 1),
        maxEdge: fmt(Math.max(0, round1(eb.maxEdge || 0)), 1),
        flatGapText: flatGapMm.toFixed(2) + "mm",
        flatDragging: Boolean(b.enabled && flatGapMm < 0.05),
        edgeLabel: b.id === "front" ? "前沿距前托板最前边" : "后沿距尾托板最后边",
        bevelHint: b.id === "front" ? "前薄后厚 · 紧贴前托板底面" : "前厚后薄 · 紧贴后托板底面",
      };
    });

    let flatFrogWarn = "";
    const tunerFrogs = (cfg.frogs || []).map((f) => {
      const fb = RampSim.frogAxleDistBounds(f.id, f.diameter, cfg);
      const tr = trs.find((t) => t.id === RampSim.trayIdForFrog(f.id));
      const flatGapMm = rMain + (tr ? tr.z : 0) - f.diameter / 2;
      if (f.enabled && tr && (f.diameter / 2 - tr.z) > rMain + 0.002) {
        flatFrogWarn = f.name + "最低点低于主轮，平地也会架起车体；建议换小直径轴承或抬高托板。";
      }
      return {
        id: f.id,
        name: f.name,
        enabled: Boolean(f.enabled),
        preset: String(f.preset || f.diameter),
        axleDist: fmt(f.axleDist, 1),
        minDist: fb.valid ? fb.min.toFixed(1) : "—",
        maxDist: fb.valid ? fb.max.toFixed(1) : "—",
        flatGapText: flatGapMm.toFixed(2) + "mm",
        trayName: f.id === "front" ? "前托板" : "后托板",
        axleName: f.id === "front" ? "前轴" : "后轴",
      };
    });

    return {
      tunerBrakes,
      tunerFrogs,
      activeBrakeCount: tunerBrakes.filter((b) => b.enabled).length,
      activeFrogCount: tunerFrogs.filter((f) => f.enabled).length,
      flatBrakeWarn,
      flatFrogWarn,
    };
  },

  reclampAttachments() {
    const cfg = this._cfg;
    for (const f of cfg.frogs || []) {
      const fb = RampSim.frogAxleDistBounds(f.id, f.diameter, cfg);
      if (!fb.valid) {
        f.enabled = false;
      } else {
        f.axleDist = round1(clamp(f.axleDist, fb.min, fb.max));
      }
    }
    const waist = cfg.frogs.find((f) => f.id === "waist");
    const rear = cfg.frogs.find((f) => f.id === "rear");
    if (waist && rear && waist.enabled && rear.enabled) {
      const minSep = (waist.diameter + rear.diameter) / 2;
      if (Math.abs(rear.axleDist - waist.axleDist) < minSep) {
        const fbR = RampSim.frogAxleDistBounds("rear", rear.diameter, cfg);
        if (fbR.valid && waist.axleDist + minSep <= fbR.max) {
          rear.axleDist = round1(waist.axleDist + minSep);
        } else {
          rear.enabled = false;
        }
      }
    }
    for (const b of cfg.brakes || []) {
      const bb = RampSim.brakeBounds(b.id, cfg);
      if (bb.span < 1.2) {
        b.enabled = false;
        continue;
      }
      b.length = round1(clamp(b.length, 1, Math.floor(bb.span * 2) / 2));
      const bx = RampSim.brakeDxBounds(b.id, b.length, cfg);
      if (bx.valid) {
        b.dx = round2(clamp(b.dx, bx.min, bx.max));
      } else {
        b.enabled = false;
      }
    }
  },

  switchStage(event) {
    const next = event.currentTarget.dataset.stage;
    if (!next || next === this.data.stage) return;
    if (next !== "demo") this.stopPlay();
    this._loupe = null;
    this._demoCanvas = null;
    this._canvasRect = null;
    this.setData({ stage: next }, () => this.scheduleRender());
  },

  toggleAdvancedGeo() {
    this.setData({ showAdvancedGeo: !this.data.showAdvancedGeo });
  },

  selectWheelPreset(event) {
    const val = Number(event.currentTarget.dataset.val);
    if (!Number.isFinite(val)) return;
    this._cfg.wheelDiameter = round1(clamp(val, 5, 60));
    this.reclampAttachments();
    this.syncDerivedState(true);
  },

  stepBaseField(event) {
    const { field, delta } = event.currentTarget.dataset;
    const d = Number(delta);
    if (!Number.isFinite(d)) return;
    const bounds = field === "wheelDiameter" ? [5, 60] : field === "wheelbase" ? [40, 200] : [0, 40];
    this._cfg[field] = round2(clamp(Number(this._cfg[field]) + d, bounds[0], bounds[1]));
    this.reclampAttachments();
    this.syncDerivedState(true);
  },

  onBaseFieldBlur(event) {
    const field = event.currentTarget.dataset.field;
    const raw = Number(event.detail.value);
    const bounds = field === "wheelDiameter" ? [5, 60] : field === "wheelbase" ? [40, 200] : [0, 40];
    if (!Number.isFinite(raw) || raw < bounds[0] || raw > bounds[1]) {
      this.setData({
        form: formFromCfg(this._cfg),
        validationError: (field === "wheelDiameter" ? "主轮外径" : field === "wheelbase" ? "轴距" : "底盘距轴") + "须在 " + bounds[0] + "–" + bounds[1] + " mm 之间",
      });
      return;
    }
    this._cfg[field] = round2(raw);
    this.reclampAttachments();
    this.syncDerivedState(true);
  },

  stepMountField(event) {
    const { side, field, delta } = event.currentTarget.dataset;
    const mount = (this._cfg.mounts || []).find((m) => m.id === side);
    if (!mount) return;
    const bounds = field === "lift" ? [-20, 40] : [8, 120];
    mount[field] = round1(clamp(Number(mount[field]) + Number(delta), bounds[0], bounds[1]));
    this.reclampAttachments();
    this.syncDerivedState(true);
  },

  onMountFieldBlur(event) {
    const { side, field } = event.currentTarget.dataset;
    const mount = (this._cfg.mounts || []).find((m) => m.id === side);
    if (!mount) return;
    const raw = Number(event.detail.value);
    const bounds = field === "lift" ? [-20, 40] : [8, 120];
    if (!Number.isFinite(raw) || raw < bounds[0] || raw > bounds[1]) {
      this.setData({
        form: formFromCfg(this._cfg),
        validationError: mount.name + (field === "lift" ? "抬高" : "长度") + "须在 " + bounds[0] + "–" + bounds[1] + " mm 之间",
      });
      return;
    }
    mount[field] = round1(raw);
    this.reclampAttachments();
    this.syncDerivedState(true);
  },

  selectRampPreset(event) {
    const { slot, key } = event.currentTarget.dataset;
    if (slot === "A") this.setData({ rampAKey: key }, () => this.syncDerivedState(true));
    else this.setData({ rampBKey: key }, () => this.syncDerivedState(true));
  },

  stepCustomKappa(event) {
    const { slot, delta } = event.currentTarget.dataset;
    const cur = Number(slot === "A" ? this.data.customKappaA : this.data.customKappaB) || 0;
    const next = formatKappaStr(clamp(cur + Number(delta), 0, 1));
    if (slot === "A") this.setData({ customKappaA: next }, () => this.syncDerivedState(true));
    else this.setData({ customKappaB: next }, () => this.syncDerivedState(true));
  },

  onCustomKappaBlur(event) {
    const slot = event.currentTarget.dataset.slot;
    const raw = Number(event.detail.value);
    const next = Number.isFinite(raw) && raw > 0 ? formatKappaStr(clamp(raw, 0, 1)) : "0";
    if (slot === "A") this.setData({ customKappaA: next }, () => this.syncDerivedState(true));
    else this.setData({ customKappaB: next }, () => this.syncDerivedState(true));
  },

  onCustomSliderChanging(event) {
    const slot = event.currentTarget.dataset.slot;
    const next = formatKappaStr((Number(event.detail.value) || 0) / 100000);
    if (slot === "A") this.setData({ customKappaA: next }, () => this.syncDerivedState(true));
    else this.setData({ customKappaB: next }, () => this.syncDerivedState(true));
  },

  onCustomSliderChange(event) {
    const slot = event.currentTarget.dataset.slot;
    const next = formatKappaStr((Number(event.detail.value) || 0) / 100000);
    if (slot === "A") this.setData({ customKappaA: next }, () => this.syncDerivedState(true));
    else this.setData({ customKappaB: next }, () => this.syncDerivedState(true));
  },

  swapRamps() {
    this.setData({
      rampAKey: this.data.rampBKey,
      rampBKey: this.data.rampAKey,
      customKappaA: this.data.customKappaB,
      customKappaB: this.data.customKappaA,
    }, () => this.syncDerivedState(true));
  },

  swapAndReoptimize() {
    this.setData({
      rampAKey: this.data.rampBKey,
      rampBKey: this.data.rampAKey,
      customKappaA: this.data.customKappaB,
      customKappaB: this.data.customKappaA,
    }, () => {
      this.syncDerivedState(true);
      this.runOptimize();
    });
  },

  goDemoDirect() {
    this.stopPlay();
    this.setData({ stage: "demo" }, () => this.scheduleRender());
  },

  resetAll() {
    this.stopPlay();
    this._optJobId += 1;
    this._cfg = defaultVehicleCfg();
    this._suggestionResult = null;
    this.setData({
      computing: false,
      computePct: 0,
      stage: "setup",
      rampAKey: "super-ba",
      rampBKey: "bank-45",
      customKappaA: "0.00208",
      customKappaB: "0.00125",
      hasSuggestion: false,
      progressPermille: 350,
    }, () => this.syncDerivedState(false));
  },

  runOptimize() {
    if (this.data.computing) return;
    this.stopPlay();
    const jobId = (this._optJobId || 0) + 1;
    this._optJobId = jobId;
    const { cfgA, cfgB } = this.buildSlotConfigs();
    this.setData({ computing: true, computePct: 5, tunerOpen: false, validationError: "" });

    RampSim.suggestBrakeFrogSetupAsync(cfgA, cfgB, {
      sliceMs: 16,
      shouldAbort: () => Boolean(this._unloaded) || this._optJobId !== jobId,
      onProgress: (pct) => {
        if (this._unloaded || this._optJobId !== jobId) return;
        this.setData({ computePct: pct });
      },
    }).then((res) => {
      if (!res || this._unloaded || this._optJobId !== jobId) return;
      this._suggestionResult = res;
      const topPlans = (res.top3 || []).map(formatPlanViewModel);
      const top1 = res.top3 && res.top3[0];
      if (top1 && top1.cfg) {
        this._cfg.frogs = RampSim.clone(top1.cfg.frogs);
        this._cfg.brakes = RampSim.clone(top1.cfg.brakes);
      }
      const stats = res.searchStats
        ? "已对比 " + res.searchStats.topologiesEvaluated + " 种装法 / " + res.searchStats.candidatesEvaluated + " 组尺寸"
        : "";
      this.setData({
        computing: false,
        computePct: 100,
        stage: "suggest",
        hasSuggestion: true,
        suggestionFeasible: res.feasible !== false,
        identicalTerrains: Boolean(res.identicalTerrains),
        infeasibleReason: String(res.infeasibleReason || ""),
        searchStatsText: stats,
        selectedRank: 1,
        topPlans,
        activePlan: topPlans[0] || EMPTY_PLAN_VM,
        blueprintZoom: "full",
      }, () => {
        this.syncDerivedState(false);
        setTimeout(() => {
          if (!this._unloaded && this.data.stage === "suggest") {
            this.scheduleRender();
          }
        }, 40);
      });
    }).catch((err) => {
      if (this._unloaded || this._optJobId !== jobId) return;
      this.setData({
        computing: false,
        computePct: 0,
        validationError: String((err && err.message) || "计算设定建议时出错"),
      });
    });
  },

  selectPlanRank(event) {
    const rank = Number(event.currentTarget.dataset.rank);
    if (!this._suggestionResult || !Array.isArray(this._suggestionResult.top3)) return;
    const plan = this._suggestionResult.top3.find((p) => p.rank === rank);
    if (!plan) return;
    this._cfg.frogs = RampSim.clone(plan.cfg.frogs);
    this._cfg.brakes = RampSim.clone(plan.cfg.brakes);
    const activePlan = this.data.topPlans.find((p) => p.rank === rank) || this.data.topPlans[0];
    this.setData({
      selectedRank: rank,
      activePlan,
    }, () => this.syncDerivedState(false));
  },

  setBlueprintZoom(event) {
    const zoom = event.currentTarget.dataset.zoom || "full";
    this.setData({ blueprintZoom: zoom }, () => this.scheduleRender());
  },

  setDemoView(event) {
    const view = event.currentTarget.dataset.view || "split";
    this._loupe = null;
    this.setData({ demoView: view }, () => this.scheduleRender());
  },

  onProgressChanging(event) {
    this.stopPlay();
    const permille = clamp(Number(event.detail.value) || 0, 0, 1000);
    this.setData({ progressPermille: permille }, () => this.syncLiveFrameOnly());
  },

  onProgressChange(event) {
    this.stopPlay();
    const permille = clamp(Number(event.detail.value) || 0, 0, 1000);
    this.setData({ progressPermille: permille }, () => {
      this.syncLiveFrameOnly();
      this.persistState();
    });
  },

  jumpToPeakBrake() {
    this.stopPlay();
    const { cfgA, ranges } = this.buildSlotConfigs();
    const samples = 64;
    let bestPermille = 450;
    let bestTouchDepth = -Infinity;
    let minOverallGap = Infinity;
    let minGapPermille = 450;

    for (let i = 0; i <= samples; i += 1) {
      const pm = Math.round((i / samples) * 1000);
      const pos = ranges.A.min + (ranges.A.max - ranges.A.min) * (pm / 1000);
      const s = RampSim.solve({ ...cfgA, position: pos });
      const brakes = (s.polygons || []).filter((p) => p.type === "brake");
      if (brakes.length) {
        const g = Math.min(...brakes.map((b) => b.gap));
        if (g < minOverallGap) {
          minOverallGap = g;
          minGapPermille = pm;
        }
        const touchingBrakes = brakes.filter((b) => b.touching);
        if (touchingBrakes.length) {
          const score = touchingBrakes.length * 10 + Math.abs(s.pose.theta);
          if (score > bestTouchDepth) {
            bestTouchDepth = score;
            bestPermille = pm;
          }
        }
      } else {
        const trays = (s.polygons || []).filter((p) => p.type === "tray");
        const g = trays.length ? Math.min(...trays.map((t) => t.gap)) : Infinity;
        if (g < minOverallGap) {
          minOverallGap = g;
          minGapPermille = pm;
        }
      }
    }

    const target = bestTouchDepth > -Infinity ? bestPermille : minGapPermille;
    if (wx && typeof wx.vibrateShort === "function") {
      try { wx.vibrateShort({ type: "light" }); } catch (e) { /* ignore */ }
    }
    this.setData({ progressPermille: target }, () => this.syncDerivedState(false));
  },

  togglePlay() {
    if (this.data.playing) {
      this.stopPlay();
      return;
    }
    let startPm = this.data.progressPermille;
    if (startPm >= 990) startPm = 0;
    this._lastTickAt = Date.now();
    this.setData({ playing: true, progressPermille: startPm }, () => {
      this.scheduleNextTick();
    });
  },

  stopPlay() {
    if (this._playTimer != null) {
      clearTimeout(this._playTimer);
      this._playTimer = null;
    }
    if (this.data && this.data.playing) {
      this.setData({ playing: false });
      this.persistState();
    }
  },

  scheduleNextTick() {
    if (!this.data.playing) return;
    this._playTimer = setTimeout(() => {
      if (!this.data.playing) return;
      const now = Date.now();
      const dt = Math.min(80, Math.max(16, now - (this._lastTickAt || now))) / 1000;
      this._lastTickAt = now;
      const stepPm = dt * 155 * this.data.playSpeed;
      let nextPm = this.data.progressPermille + stepPm;
      if (nextPm > 1000) nextPm -= 1000;
      this.setData({ progressPermille: Math.round(nextPm) }, () => {
        this.syncLiveFrameOnly();
        this.scheduleNextTick();
      });
    }, 33);
  },

  cycleSpeed() {
    const order = [0.5, 1, 2];
    const idx = order.indexOf(this.data.playSpeed);
    const next = order[(idx + 1) % order.length];
    this.setData({ playSpeed: next });
  },

  openTuner() {
    this.stopPlay();
    this.setData({ tunerOpen: true });
  },

  closeTuner() {
    this.setData({ tunerOpen: false }, () => this.scheduleRender());
  },

  setTunerTab(event) {
    const tab = event.currentTarget.dataset.tab || "brakes";
    this.setData({ tunerTab: tab });
  },

  onToggleBrake(event) {
    const id = event.currentTarget.dataset.id;
    const br = (this._cfg.brakes || []).find((b) => b.id === id);
    if (!br) return;
    br.enabled = Boolean(event.detail.value);
    if (br.enabled) {
      const bb = RampSim.brakeBounds(id, this._cfg);
      if (bb.span >= 1.2) {
        br.length = round1(clamp(br.length || 12, 4, Math.min(18, Math.floor(bb.span * 2) / 2)));
        br.dx = round2(RampSim.brakeDxFromEdgeDist(id, 0, br.length, this._cfg));
      }
    }
    this.reclampAttachments();
    this.syncDerivedState(false, { refreshManual: true });
  },

  onSelectBrakeThick(event) {
    const { id, thick } = event.currentTarget.dataset;
    const br = (this._cfg.brakes || []).find((b) => b.id === id);
    if (!br) return;
    br.thickness = Number(thick);
    if (br.thin > br.thickness) br.thin = br.thickness;
    this.syncDerivedState(false, { refreshManual: true });
  },

  stepBrakeField(event) {
    const { id, field, delta } = event.currentTarget.dataset;
    const br = (this._cfg.brakes || []).find((b) => b.id === id);
    if (!br) return;
    const d = Number(delta);
    if (field === "thin") {
      br.thin = round1(clamp(br.thin + d, 0, br.thickness));
    } else if (field === "length") {
      const curEdge = Math.max(0, RampSim.brakeEdgeDist(br, this._cfg));
      const bb = RampSim.brakeBounds(id, this._cfg);
      br.length = round1(clamp(br.length + d, 4, Math.max(4, Math.floor(bb.span * 2) / 2)));
      const eb = RampSim.brakeEdgeDistBounds(id, br.length, this._cfg);
      const nextEdge = clamp(curEdge, 0, Math.max(0, eb.maxEdge));
      br.dx = round2(RampSim.brakeDxFromEdgeDist(id, nextEdge, br.length, this._cfg));
    } else if (field === "edgeDist") {
      const eb = RampSim.brakeEdgeDistBounds(id, br.length, this._cfg);
      const curEdge = Math.max(0, RampSim.brakeEdgeDist(br, this._cfg));
      const nextEdge = round1(clamp(curEdge + d, 0, Math.max(0, eb.maxEdge)));
      br.dx = round2(RampSim.brakeDxFromEdgeDist(id, nextEdge, br.length, this._cfg));
    }
    this.reclampAttachments();
    this.syncDerivedState(false, { refreshManual: true });
  },

  onToggleFrog(event) {
    const id = event.currentTarget.dataset.id;
    const fg = (this._cfg.frogs || []).find((f) => f.id === id);
    if (!fg) return;
    fg.enabled = Boolean(event.detail.value);
    this.reclampAttachments();
    this.syncDerivedState(false, { refreshManual: true });
  },

  onSelectFrogPreset(event) {
    const { id, preset } = event.currentTarget.dataset;
    const fg = (this._cfg.frogs || []).find((f) => f.id === id);
    if (!fg) return;
    fg.preset = String(preset);
    fg.diameter = Number(preset);
    this.reclampAttachments();
    this.syncDerivedState(false, { refreshManual: true });
  },

  stepFrogDist(event) {
    const { id, delta } = event.currentTarget.dataset;
    const fg = (this._cfg.frogs || []).find((f) => f.id === id);
    if (!fg) return;
    const fb = RampSim.frogAxleDistBounds(id, fg.diameter, this._cfg);
    if (!fb.valid) return;
    fg.axleDist = round1(clamp(fg.axleDist + Number(delta), fb.min, fb.max));
    this.reclampAttachments();
    this.syncDerivedState(false, { refreshManual: true });
  },

  // --- Touch 2.8x Offset Loupe on Demo Canvas ---
  extractCanvasLocalPoint(touch, rect) {
    if (!touch) return null;
    const maxW = (this._demoCanvasSize && this._demoCanvasSize.w) || (rect && rect.width) || 340;
    const maxH = (this._demoCanvasSize && this._demoCanvasSize.h) || (rect && rect.height) || 300;
    if (touch.x != null && touch.y != null && Number.isFinite(Number(touch.x)) && Number.isFinite(Number(touch.y))) {
      return {
        x: clamp(Number(touch.x), 2, maxW - 2),
        y: clamp(Number(touch.y), 2, maxH - 2),
      };
    }
    if (rect && touch.clientX != null && touch.clientY != null) {
      return {
        x: clamp(Number(touch.clientX) - rect.left, 2, rect.width - 2),
        y: clamp(Number(touch.clientY) - rect.top, 2, rect.height - 2),
      };
    }
    return null;
  },

  onCanvasTouchStart(event) {
    const touch = (event.touches && event.touches[0]) || (event.changedTouches && event.changedTouches[0]);
    if (!touch) return;
    // Fast path: WeChat <canvas> provides exact canvas-local { x, y } synchronously
    const directPt = this.extractCanvasLocalPoint(touch, this._canvasRect);
    if (directPt && touch.x != null && touch.y != null) {
      this._loupe = directPt;
      this.drawDemoCanvas();
      return;
    }
    if (!wx || typeof wx.createSelectorQuery !== "function") return;
    wx.createSelectorQuery().in(this).select("#brake-sim-canvas").boundingClientRect((rect) => {
      if (!rect || !rect.width || !rect.height) return;
      this._canvasRect = rect;
      this._demoCanvasSize = { w: rect.width, h: rect.height };
      const pt = this.extractCanvasLocalPoint(touch, rect);
      if (pt) {
        this._loupe = pt;
        this.drawDemoCanvas();
      }
    }).exec();
  },

  onCanvasTouchMove(event) {
    const touch = (event.touches && event.touches[0]) || (event.changedTouches && event.changedTouches[0]);
    if (!touch) return;
    const pt = this.extractCanvasLocalPoint(touch, this._canvasRect);
    if (pt) {
      this._loupe = pt;
      this.drawDemoCanvas();
      return;
    }
    this.onCanvasTouchStart(event);
  },

  onCanvasTouchEnd() {
    if (!this._loupe) return;
    this._loupe = null;
    this.drawDemoCanvas();
  },

  // --- High-DPI 2D Canvas Rendering ---
  scheduleRender() {
    if (!wx || typeof wx.createSelectorQuery !== "function") return;
    if (this.data.stage === "suggest" && this.data.hasSuggestion && this.data.suggestionFeasible) {
      this.drawBlueprintCanvas();
    } else if (this.data.stage === "demo") {
      this.drawDemoCanvas();
    }
  },

  getPixelRatio() {
    if (wx && typeof wx.getWindowInfo === "function") {
      return wx.getWindowInfo().pixelRatio || 2;
    }
    if (wx && typeof wx.getSystemInfoSync === "function") {
      return wx.getSystemInfoSync().pixelRatio || 2;
    }
    return 2;
  },

  drawBlueprintCanvas() {
    if (!wx || typeof wx.createSelectorQuery !== "function") return;
    wx.createSelectorQuery().in(this).select("#blueprint-canvas").fields({ node: true, size: true }).exec((res) => {
      const field = res && res[0];
      if (!field || !field.node || !field.width || !field.height) return;
      const flatState = RampSim.solve({
        ...RampSim.clone(this._cfg),
        terrainId: "curve",
        curvature: 0,
        position: 0,
      });
      if (!flatState || flatState.errors.length) return;

      const canvas = field.node;
      const ctx = canvas.getContext("2d");
      const dpr = this.getPixelRatio();
      const W = field.width;
      const H = field.height;
      if (canvas.width !== W * dpr || canvas.height !== H * dpr) {
        canvas.width = W * dpr;
        canvas.height = H * dpr;
      }
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, W, H);

      const zoom = this.data.blueprintZoom;
      const reaches = RampSim.vehicleReaches(this._cfg);
      let xMin = -reaches.rear - 10;
      let xMax = reaches.front + 10;
      let zMax = this._cfg.wheelDiameter * 1.15;
      if (zoom === "front") {
        xMin = this._cfg.wheelbase / 2 - 14;
        xMax = reaches.front + 8;
        zMax = this._cfg.wheelDiameter * 0.92;
      } else if (zoom === "rear") {
        xMin = -reaches.rear - 8;
        xMax = -this._cfg.wheelbase / 2 + 14;
        zMax = this._cfg.wheelDiameter * 0.92;
      }
      const padX = 16;
      const groundY = H - 18;
      const availW = Math.max(40, W - padX * 2);
      const availH = Math.max(40, groundY - 14);
      const scale = Math.min(availW / Math.max(10, xMax - xMin), availH / Math.max(8, zMax));
      const xOffset = padX + (availW - (xMax - xMin) * scale) / 2;
      const P = (wxVal, wzVal) => ({
        x: xOffset + (wxVal - flatState.pose.x - xMin) * scale,
        y: groundY - wzVal * scale,
      });

      // Background & subtle 10mm grid
      ctx.fillStyle = "#0b1217";
      ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = "rgba(198,221,221,0.06)";
      ctx.lineWidth = 1;
      for (let gx = Math.ceil(xMin / 10) * 10; gx <= xMax; gx += 10) {
        const px = P(flatState.pose.x + gx, 0).x;
        ctx.beginPath();
        ctx.moveTo(px, 10);
        ctx.lineTo(px, groundY);
        ctx.stroke();
      }

      // True-surface flat ground (0.00px upward bleed)
      ctx.fillStyle = "#16262e";
      ctx.fillRect(10, groundY, W - 20, H - groundY - 4);
      ctx.fillStyle = "#6ca4b0";
      ctx.fillRect(10, groundY, W - 20, 1.8);

      // Draw vehicle cleanly without any floating text or overlapping capsules
      this.paintVehicle2D(ctx, flatState, P, scale, { ghost: false, uiScale: 1 });
      ctx.restore();
    });
  },

  paintDemoCanvasNode(canvas, ctx, W, H) {
    const sA = this._stateA;
    const sB = this._stateB;
    if (!sA || !sB || sA.errors.length || sB.errors.length) return;

    const dpr = this.getPixelRatio();
    this._demoCanvasSize = { w: W, h: H };
    if (canvas.width !== W * dpr || canvas.height !== H * dpr) {
      canvas.width = W * dpr;
      canvas.height = H * dpr;
    }
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, W, H);

    ctx.fillStyle = "#0a1115";
    ctx.fillRect(0, 0, W, H);

    const isSplit = this.data.demoView === "split";
    const bandA = isSplit ? { x: 0, y: 0, w: W, h: Math.floor(H / 2) - 1 } : { x: 0, y: 0, w: W, h: H };
    const bandB = { x: 0, y: Math.ceil(H / 2) + 1, w: W, h: H - Math.ceil(H / 2) - 1 };

    const camBounds = this.computeSharedCameraBounds([sA, sB]);
    if (isSplit) {
      this.renderBandScene(ctx, bandA, sA, camBounds, {
        slot: "A",
        badgeText: "坡 A · " + this.data.rampAName,
        badgeBg: "rgba(194,242,121,0.18)",
        badgeFg: "#d5f69c",
        statusText: "俯仰 " + this.data.liveA.pitch + "° · " + this.data.liveA.status,
        uiScale: 1,
      });
      ctx.strokeStyle = "rgba(198,221,221,0.16)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(8, Math.floor(H / 2));
      ctx.lineTo(W - 8, Math.floor(H / 2));
      ctx.stroke();

      this.renderBandScene(ctx, bandB, sB, camBounds, {
        slot: "B",
        badgeText: "坡 B · " + this.data.rampBName,
        badgeBg: "rgba(149,166,255,0.18)",
        badgeFg: "#c9d3ff",
        statusText: "俯仰 " + this.data.liveB.pitch + "° · " + this.data.liveB.status,
        uiScale: 1,
      });
    } else {
      this.renderBandScene(ctx, bandA, sA, camBounds, {
        slot: "A",
        ghostState: sB,
        badgeText: "实线 A(" + this.data.rampAName + ") · 虚线 B(" + this.data.rampBName + ")",
        badgeBg: "rgba(115,217,208,0.16)",
        badgeFg: "#b8efe6",
        statusText: "A " + this.data.liveA.pitch + "° / B " + this.data.liveB.pitch + "°",
        uiScale: 1,
      });
    }

    if (this._loupe) {
      this.renderTouchLoupe(ctx, W, H, isSplit, bandA, bandB, sA, sB, camBounds);
    }
    ctx.restore();
  },

  drawDemoCanvas() {
    if (this._demoCanvas && this._demoCanvas.node && this._demoCanvas.ctx) {
      this.paintDemoCanvasNode(this._demoCanvas.node, this._demoCanvas.ctx, this._demoCanvas.w, this._demoCanvas.h);
      return;
    }
    if (!wx || typeof wx.createSelectorQuery !== "function") return;
    wx.createSelectorQuery().in(this).select("#brake-sim-canvas").fields({ node: true, size: true }).exec((res) => {
      const field = res && res[0];
      if (!field || !field.node || !field.width || !field.height) return;
      const canvas = field.node;
      const ctx = canvas.getContext("2d");
      this._demoCanvas = { node: canvas, ctx, w: field.width, h: field.height };
      this.paintDemoCanvasNode(canvas, ctx, field.width, field.height);
    });
  },

  computeSharedCameraBounds(states) {
    const cfg = states[0].cfg;
    const reaches = RampSim.vehicleReaches(cfg);
    const xmin = -reaches.rear - 18;
    const xmax = reaches.front + 22;
    const zmin = -cfg.wheelDiameter * 0.72;
    const zmax = cfg.wheelDiameter * 1.48;
    return { xmin, xmax, zmin, zmax };
  },

  renderBandScene(ctx, band, s, camBounds, opts) {
    const padX = 12;
    // Keep padTop identical whether HUD is shown or hidden so 2.8x loupe coordinates match 1:1!
    const padTop = 26;
    const padBot = 10;
    const plotW = Math.max(40, band.w - padX * 2);
    const plotH = Math.max(30, band.h - padTop - padBot);
    const { xmin, xmax, zmin, zmax } = camBounds;
    const scale = Math.min(plotW / (xmax - xmin), plotH / (zmax - zmin));
    const left = band.x + padX + (plotW - (xmax - xmin) * scale) / 2;
    const top = band.y + padTop + (plotH - (zmax - zmin) * scale) / 2;
    const P = (wxVal, wzVal) => ({
      x: left + (wxVal - s.pose.x - xmin) * scale,
      y: top + (zmax - (wzVal - s.pose.z)) * scale,
    });
    const uiScale = opts.uiScale || 1;

    ctx.save();
    ctx.beginPath();
    ctx.rect(band.x, band.y, band.w, band.h);
    ctx.clip();

    // Terrain fill + strictly inner-clipped surface stroke (0.00px upward bleed!)
    const worldMin = s.pose.x + xmin - 20;
    const worldMax = s.pose.x + xmax + 20;
    const steps = 180;
    const pts = [];
    for (let i = 0; i <= steps; i += 1) {
      const x = worldMin + ((worldMax - worldMin) * i) / steps;
      pts.push(P(x, RampSim.ground(x, s.terrain)));
    }
    const baseY = band.y + band.h + 20;

    ctx.save();
    ctx.beginPath();
    pts.forEach((p, idx) => {
      if (idx === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.lineTo(pts[pts.length - 1].x, baseY);
    ctx.lineTo(pts[0].x, baseY);
    ctx.closePath();
    ctx.fillStyle = "#15242c";
    ctx.fill();

    // Clip surface stroke strictly inside terrain polygon!
    ctx.clip();
    ctx.beginPath();
    pts.forEach((p, idx) => {
      if (idx === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.strokeStyle = "#6ca4b0";
    ctx.lineWidth = 3.0 * uiScale;
    ctx.stroke();

    // Subtle 10mm ground hatch marks inside ground
    ctx.strokeStyle = "rgba(156,196,204,0.22)";
    ctx.lineWidth = 1 * uiScale;
    for (let gx = Math.ceil(worldMin / 10) * 10; gx <= worldMax; gx += 10) {
      const gp = P(gx, RampSim.ground(gx, s.terrain));
      ctx.beginPath();
      ctx.moveTo(gp.x - 1.5, gp.y + 3);
      ctx.lineTo(gp.x + 1.5, gp.y + 8);
      ctx.stroke();
    }
    ctx.restore();

    // Ghost terrain & vehicle in overlay mode
    if (opts.ghostState) {
      const gs = opts.ghostState;
      const PG = (wxVal, wzVal) => ({
        x: left + (wxVal - gs.pose.x - xmin) * scale,
        y: top + (zmax - (wzVal - gs.pose.z)) * scale,
      });
      ctx.save();
      ctx.setLineDash([4 * uiScale, 3 * uiScale]);
      ctx.strokeStyle = "rgba(162,146,246,0.72)";
      ctx.lineWidth = 1.4 * uiScale;
      ctx.beginPath();
      const gMin = gs.pose.x + xmin - 10;
      const gMax = gs.pose.x + xmax + 10;
      for (let i = 0; i <= 120; i += 1) {
        const x = gMin + ((gMax - gMin) * i) / 120;
        const gp = PG(x, RampSim.ground(x, gs.terrain));
        if (i === 0) ctx.moveTo(gp.x, gp.y);
        else ctx.lineTo(gp.x, gp.y);
      }
      ctx.stroke();
      ctx.restore();
      this.paintVehicle2D(ctx, gs, PG, scale, { ghost: true, uiScale });
    }

    // Active vehicle
    this.paintVehicle2D(ctx, s, P, scale, { ghost: false, uiScale });

    if (!opts.hideHud) {
      this.drawCanvasPillLeft(ctx, band.x + 8, band.y + 13, opts.badgeText, opts.badgeBg, opts.badgeFg);
      ctx.font = "10px monospace";
      ctx.fillStyle = "#9fb6b8";
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      ctx.fillText(opts.statusText, band.x + band.w - 10, band.y + 13);
    }

    ctx.restore();
  },

  paintVehicle2D(ctx, s, P, scale, opts) {
    const ghost = Boolean(opts.ghost);
    const uiScale = opts.uiScale || 1;
    const ghostColor = "rgba(162,146,246,0.75)";

    // 1. Chassis & bracket segments
    for (const seg of s.segments) {
      const a = P(seg.wa.x, seg.wa.z);
      const b = P(seg.wb.x, seg.wb.z);
      ctx.save();
      if (ghost) ctx.setLineDash([3 * uiScale, 2 * uiScale]);
      ctx.strokeStyle = ghost
        ? ghostColor
        : (seg.touching ? "#3ce09f" : seg.type === "frame" ? "#8ca4ac" : "#567480");
      ctx.lineWidth = Math.max(1.4 * uiScale, seg.r * 2 * scale);
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.restore();
    }

    // 2. Brake sponges & Trays (strictly inner-clipped strokes -> 0.00px outward bleed!)
    for (const type of ["brake", "tray"]) {
      for (const poly of s.polygons.filter((p) => p.type === type)) {
        const pts = poly.worldVertices.map((v) => P(v.x, v.z));
        if (!pts.length) continue;
        ctx.save();
        ctx.beginPath();
        pts.forEach((pt, idx) => {
          if (idx === 0) ctx.moveTo(pt.x, pt.y);
          else ctx.lineTo(pt.x, pt.y);
        });
        ctx.closePath();
        if (ghost) {
          ctx.fillStyle = type === "tray" ? "rgba(224,96,158,0.22)" : "rgba(162,146,246,0.28)";
          ctx.fill();
          ctx.setLineDash([3 * uiScale, 2 * uiScale]);
          ctx.strokeStyle = ghostColor;
          ctx.lineWidth = 1.0 * uiScale;
          ctx.stroke();
        } else {
          ctx.fillStyle = type === "tray" ? "#d44b8e" : (poly.touching ? "#276855" : "#8970a6");
          ctx.fill();
          ctx.clip();
          ctx.strokeStyle = poly.touching ? "#4ef2b1" : (type === "tray" ? "#f480b8" : "#baa3d6");
          ctx.lineWidth = (poly.touching ? 2.8 : 1.6) * uiScale;
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    // 3. Main wheels & Frog rollers (drawR = r - strokeW/2 -> exact outer radius!)
    for (const w of s.wheels) {
      const c = P(w.cx, w.cz);
      const rPx = w.r * scale;
      const strokeW = (ghost ? 1.3 : 1.8) * uiScale;
      const drawR = Math.max(0.8, rPx - strokeW / 2);
      ctx.save();
      if (ghost) ctx.setLineDash([3 * uiScale, 2 * uiScale]);
      ctx.beginPath();
      ctx.arc(c.x, c.y, drawR, 0, Math.PI * 2);
      if (!ghost) {
        ctx.fillStyle = w.kind === "frog" ? "#2980a8" : "rgba(18,32,39,0.88)";
        ctx.fill();
      }
      ctx.strokeStyle = ghost
        ? ghostColor
        : (w.kind === "frog" ? "#63c7f0" : (w.touching ? "#3ce09f" : "#ee9b54"));
      ctx.lineWidth = strokeW;
      ctx.stroke();

      if (!ghost) {
        ctx.beginPath();
        ctx.arc(c.x, c.y, Math.max(1, rPx * (w.kind === "frog" ? 0.34 : 0.2)), 0, Math.PI * 2);
        if (w.kind === "frog") {
          ctx.fillStyle = "#a8e3fa";
          ctx.fill();
        } else {
          ctx.strokeStyle = "rgba(180,204,210,0.45)";
          ctx.lineWidth = 1 * uiScale;
          ctx.stroke();
        }
      }
      ctx.restore();

      if (!ghost && w.touching) {
        const q = P(w.contact.x, w.contact.z);
        this.drawContactDot(ctx, q.x, q.y, 3.2 * uiScale);
      }
    }

    // 4. Body / brake contact dots
    if (!ghost) {
      for (const b of s.bodyContacts) {
        const q = P(b.closest.contact.x, b.closest.contact.z);
        this.drawContactDot(ctx, q.x, q.y, 3.5 * uiScale);
      }
    }
  },

  drawContactDot(ctx, x, y, r) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = "#3ce09f";
    ctx.fill();
    ctx.strokeStyle = "#0a1115";
    ctx.lineWidth = Math.max(0.8, r * 0.35);
    ctx.stroke();
    ctx.restore();
  },

  drawCanvasPill(ctx, cx, cy, text, bg, fg) {
    ctx.save();
    ctx.font = "10px sans-serif";
    const tw = ctx.measureText(text).width;
    const pw = tw + 12;
    const ph = 16;
    ctx.fillStyle = bg;
    ctx.fillRect(cx - pw / 2, cy - ph / 2, pw, ph);
    ctx.fillStyle = fg;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, cx, cy);
    ctx.restore();
  },

  drawCanvasPillLeft(ctx, leftX, cy, text, bg, fg) {
    ctx.save();
    ctx.font = "bold 10px sans-serif";
    const tw = ctx.measureText(text).width;
    const pw = tw + 12;
    const ph = 17;
    ctx.fillStyle = bg;
    ctx.fillRect(leftX, cy - ph / 2, pw, ph);
    ctx.fillStyle = fg;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(text, leftX + 6, cy);
    ctx.restore();
  },

  renderTouchLoupe(ctx, W, H, isSplit, bandA, bandB, sA, sB, camBounds) {
    const { x, y } = this._loupe;
    const R = 56;
    const ZOOM = 2.8;
    const cx = clamp(x, R + 8, W - R - 8);
    const cy = y > R * 2 + 34 ? y - R - 28 : Math.min(H - R - 8, y + R + 28);

    const onBottom = isSplit && y > H / 2;
    const srcBand = onBottom ? bandB : bandA;
    const srcState = onBottom ? sB : sA;

    // 1. Tether line & precision target reticle at exact fingertip point (x, y)
    const dx = cx - x;
    const dy = cy - y;
    const dist = Math.hypot(dx, dy);
    ctx.save();
    if (dist > R + 6) {
      const rimX = cx - (dx / dist) * R;
      const rimY = cy - (dy / dist) * R;
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = "rgba(115,217,208,0.65)";
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(rimX, rimY);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.strokeStyle = "#c2f279";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(x, y, 5.5, 0, Math.PI * 2);
    ctx.moveTo(x - 9, y); ctx.lineTo(x - 3, y);
    ctx.moveTo(x + 3, y); ctx.lineTo(x + 9, y);
    ctx.moveTo(x, y - 9); ctx.lineTo(x, y - 3);
    ctx.moveTo(x, y + 3); ctx.lineTo(x, y + 9);
    ctx.stroke();
    ctx.restore();

    // 2. Circular optical 2.8x vector lens centered on exact (x, y) scene coordinates
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.fillStyle = "#0b1318";
    ctx.fill();
    ctx.clip();

    ctx.save();
    ctx.translate(cx - x * ZOOM, cy - y * ZOOM);
    ctx.scale(ZOOM, ZOOM);
    this.renderBandScene(ctx, srcBand, srcState, camBounds, {
      slot: onBottom ? "B" : "A",
      ghostState: !isSplit ? sB : null,
      hideHud: true,
      uiScale: 0.48,
    });
    ctx.restore();

    // 3. Gapped center crosshair at (cx, cy) — exact magnified image of (x, y) without covering gap
    ctx.strokeStyle = "rgba(194,242,121,0.72)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx - 14, cy); ctx.lineTo(cx - 5, cy);
    ctx.moveTo(cx + 5, cy); ctx.lineTo(cx + 14, cy);
    ctx.moveTo(cx, cy - 14); ctx.lineTo(cx, cy - 5);
    ctx.moveTo(cx, cy + 5); ctx.lineTo(cx, cy + 14);
    ctx.stroke();

    // 2.8x pill at bottom of lens
    this.drawCanvasPill(ctx, cx, cy + R - 11, (onBottom ? "坡B " : "坡A ") + "2.8×", "rgba(12,22,27,0.88)", "#c2f279");
    ctx.restore();

    // Outer optical rim
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.strokeStyle = "#73d9d0";
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.restore();
  },
});
