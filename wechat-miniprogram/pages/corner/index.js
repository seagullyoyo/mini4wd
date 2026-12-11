const CornerSim = require("../../utils/corner-sim-core");
const storage = require("../../utils/storage");

const R2D = 180 / Math.PI;
const DIAM_BANDS = [
  { id: "13", short: "13mm规", label: "13mm规 (12.7~13.2)", minExclusive: 12.6, maxInclusive: 13.2, nominal: 13.0 },
  { id: "17", short: "17mm规", label: "17mm规 (16.7~17.2)", minExclusive: 16.6, maxInclusive: 17.2, nominal: 17.0 },
  { id: "19", short: "19mm规", label: "19mm规 (18.7~19.2)", minExclusive: 18.6, maxInclusive: 19.2, nominal: 19.0 },
];
const SIM_LANE_OPTIONS = [
  { id: "lane-1", short: "1道" },
  { id: "lane-2", short: "2道" },
  { id: "lane-3", short: "3道" },
  { id: "lane-4", short: "4道" },
  { id: "lane-5", short: "5道" },
  { id: "flat", short: "直道" },
];

const POS_MIN = -0.85;
const POS_MAX = 1.15;

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}
function round1(v) {
  return Math.round(v * 10) / 10;
}
function round2(v) {
  return Math.round(v * 100) / 100;
}
function fmt(v, digits = 1) {
  const n = Number(v);
  if (!Number.isFinite(n)) return "0";
  return n.toFixed(digits).replace(/\.0$/, "");
}
function fmtDiam(v) {
  const n = round2(Number(v) || 13);
  return Number.isInteger(n) ? n.toFixed(1) : String(n);
}
function stepDiameterInBand(curDiam, delta) {
  const band = CornerSim.bandForRollerDiameter(curDiam);
  const lo = round1(band.minExclusive + 0.1); // e.g. 12.7, 16.7, 18.7
  const hi = round1(band.maxInclusive);       // e.g. 13.2, 17.2, 19.2
  return round1(clamp(round1(Number(curDiam) + delta), lo, hi));
}
function worldToTrack(wxVal, wyVal, cl) {
  const dx = wxVal - cl.x;
  const dy = wyVal - cl.y;
  const c = Math.cos(-cl.heading);
  const s = Math.sin(-cl.heading);
  return { x: c * dx - s * dy, y: s * dx + c * dy };
}

function defaultBaseCfg() {
  const cfg = CornerSim.clone(CornerSim.DEFAULTS);
  cfg.wheelbase = 80;
  cfg.frontMainY = 65;
  cfg.rearMainY = -65;
  cfg.rollerBase = 130;
  cfg.frontMainWidth = 104;
  cfg.rearMainWidth = 104;
  cfg.frontMainDiameter = 13.0;
  cfg.rearMainDiameter = 19.0;
  cfg.frontCollapse = 0;
  cfg.rearCollapse = 0;
  cfg.auxSymmetric = true;
  cfg.turnDir = "left";
  return cfg;
}

function clampMainGeometry(cfg, priorityEnd) {
  return CornerSim.clampToRegulation(cfg, {
    minWheelbase: 50,
    maxWheelbase: 110,
    priorityEnd,
  });
}

function formFromCfg(cfg) {
  const mp = CornerSim.resolveMainPositions(cfg);
  const fCol = Number(cfg.frontCollapse) || 0;
  const rCol = Number(cfg.rearCollapse) || 0;
  return {
    wheelbase: fmt(mp.wheelbase, 1),
    halfWheelbase: fmt(mp.frontAxleY, 1),
    rollerBase: fmt(mp.rollerSpan, 1),
    frontMainY: fmt(mp.frontMainY, 1),
    rearMainY: fmt(mp.rearMainY, 1),
    frontMainWidth: fmt(cfg.frontMainWidth, 1),
    rearMainWidth: fmt(cfg.rearMainWidth, 1),
    frontMainDiameter: fmtDiam(cfg.frontMainDiameter),
    rearMainDiameter: fmtDiam(cfg.rearMainDiameter),
    frontBand: CornerSim.bandForRollerDiameter(cfg.frontMainDiameter).id,
    rearBand: CornerSim.bandForRollerDiameter(cfg.rearMainDiameter).id,
    frontCollapseOn: Boolean(fCol > 0),
    rearCollapseOn: Boolean(rCol > 0),
    frontCollapse: fCol > 0 ? fCol.toFixed(1) : "0",
    rearCollapse: rCol > 0 ? rCol.toFixed(1) : "0",
    collapseBrief: (fCol > 0 || rCol > 0)
      ? ("滑板≤" + (fCol > 0 ? fCol.toFixed(1) : "0") + "/" + (rCol > 0 ? rCol.toFixed(1) : "0"))
      : "刚性0mm",
  };
}

function formatEndVm(summary, symmetric, turnDir) {
  if (!summary || !summary.enabled) {
    return {
      enabled: false,
      syncCollapse: true,
      syncText: "—",
      statusText: "不安装",
      widthLabel: "—",
      offsetLabel: "无需安装",
      xText: "—",
      yText: "—",
    };
  }
  const xPrefix = symmetric ? "±" : (turnDir === "right" ? "-" : "+");
  const absX = Number(summary.absX || 0);
  const xStr = Math.abs(absX - round1(absX)) < 1e-6 ? absX.toFixed(1) : absX.toFixed(2);
  return {
    enabled: true,
    syncCollapse: summary.syncCollapse !== false,
    syncText: String(summary.syncText || "—"),
    statusText: String(summary.statusText || ""),
    widthLabel: String(summary.widthLabel || ""),
    offsetLabel: String(summary.offsetLabel || ""),
    xText: xPrefix + xStr + " mm",
    yText: (summary.y >= 0 ? "+" : "") + Number(summary.y || 0).toFixed(1) + " mm",
  };
}

function formatPlanVm(plan, symmetric, turnDir) {
  if (!plan) {
    return {
      rank: 1,
      shortTitle: "不装辅助导轮",
      tag: "默认",
      maxWidth: "104",
      maxLength: "146",
      straightText: "不触壁",
      marginText: "",
      mainChanged: false,
      hasCollapse: false,
      collapseChanged: false,
      collapseText: "",
      mainFrontText: "",
      mainRearText: "",
      front: formatEndVm(null, symmetric, turnDir),
      rear: formatEndVm(null, symmetric, turnDir),
    };
  }
  const fDiamTxt = plan.front && plan.front.diameterText ? plan.front.diameterText : fmtDiam(plan.front && plan.front.diameter);
  const rDiamTxt = plan.rear && plan.rear.diameterText ? plan.rear.diameterText : fmtDiam(plan.rear && plan.rear.diameter);
  const shortTitle = plan.pairCount === 0
    ? "不装辅轮"
    : plan.topology === "front"
      ? "仅前辅 Ø" + fDiamTxt
      : plan.topology === "rear"
        ? "仅后辅 Ø" + rDiamTxt
        : "前Ø" + fDiamTxt + "/后Ø" + rDiamTxt;
  const sr = plan.straightResult;
  const straightText = !sr || !sr.auxTouching
    ? (sr && Number.isFinite(sr.minAuxOuterGap) ? "不擦壁 (余 " + sr.minAuxOuterGap.toFixed(2) + "mm)" : "无辅轮零阻力")
    : "直道亦触壁";
  const marginText = plan.pairCount > 0 && plan.balancedMargin > 0
    ? "安装容差 ±" + Number(plan.balancedMargin).toFixed(2) + "mm"
    : "";
  const mainChanged = Boolean(plan.main && plan.main.changed);
  const hasCollapse = Boolean(plan.main && plan.main.hasCollapse);
  const collapseChanged = Boolean(plan.main && plan.main.collapseChanged);
  return {
    rank: Number.isFinite(Number(plan.rank)) ? Number(plan.rank) : 1,
    shortTitle,
    tag: String(plan.tag || ""),
    maxWidth: fmt(plan.maxWidth, 1),
    maxLength: fmt(plan.maxLength, 1),
    straightText,
    marginText,
    mainChanged,
    hasCollapse,
    collapseChanged,
    collapseText: hasCollapse ? String((plan.main && plan.main.collapseText) || "") : "",
    mainFrontText: mainChanged ? String(plan.main.frontText || "") : "",
    mainRearText: mainChanged ? String(plan.main.rearText || "") : "",
    front: formatEndVm(plan.front, symmetric, turnDir),
    rear: formatEndVm(plan.rear, symmetric, turnDir),
  };
}

function presetById(id) {
  return CornerSim.CURVE_PRESETS.find((p) => p.id === id) || CornerSim.CURVE_PRESETS[0];
}

function permilleToPosition(pm) {
  return POS_MIN + ((POS_MAX - POS_MIN) * clamp(pm, 0, 1000)) / 1000;
}

function stationPhaseLabel(pos) {
  if (pos < -0.15) return "直道进弯前（未入弯）";
  if (pos < 0.65) return "入弯过渡区（车头先入弯）";
  return "弯中稳态区（整车在弯内）";
}

function summarizeLiveState(s, preset) {
  const dF = Number(s.frontCollapseActual) || 0;
  const dR = Number(s.rearCollapseActual) || 0;
  const collapseTag = (dF > 0.02 || dR > 0.02)
    ? ("滑板缩" + dF.toFixed(1) + "/" + dR.toFixed(1))
    : "";
  const yawStr = (s.pose.yaw * R2D >= 0 ? "+" : "") + (s.pose.yaw * R2D).toFixed(2);
  if (s.jammed) {
    return {
      laneName: preset.name,
      auxTouching: false,
      innerRub: true,
      summary: "⚠️ 内外壁同时受挤（卡道）",
      yaw: yawStr,
      collapseTag,
    };
  }
  const innerHit = Boolean((s.innerContacts && s.innerContacts.length > 0) || (s.rollers || []).some((r) => r.touchingInner));
  if (innerHit) {
    return {
      laneName: preset.name,
      auxTouching: false,
      innerRub: true,
      summary: "⚠️ 蹭内壁（掉速风险）",
      yaw: yawStr,
      collapseTag,
    };
  }
  const auxOut = s.outerContacts.filter((r) => r.kind === "aux");
  const auxAll = s.rollers.filter((r) => r.kind === "aux");
  if (auxOut.length > 0) {
    const names = auxOut.map((r) => r.name.replace("辅助导轮", "辅")).join("、");
    return {
      laneName: preset.name,
      auxTouching: true,
      innerRub: false,
      summary: names + " 触外壁 ✓",
      yaw: yawStr,
      collapseTag,
    };
  }
  if (auxAll.length > 0) {
    const minGap = Math.min(...auxAll.map((r) => r.outerGap));
    return {
      laneName: preset.name,
      auxTouching: false,
      innerRub: false,
      summary: "辅轮不触 · 距外壁 " + minGap.toFixed(2) + "mm",
      yaw: yawStr,
      collapseTag,
    };
  }
  return {
    laneName: preset.name,
    auxTouching: false,
    innerRub: false,
    summary: "仅主导轮贴外壁",
    yaw: yawStr,
    collapseTag,
  };
}

Page({
  data: {
    stage: "plan",
    mainEditorOpen: false,
    tuneMain: false,
    diamBands: DIAM_BANDS,
    simLaneOptions: SIM_LANE_OPTIONS,
    form: formFromCfg(defaultBaseCfg()),
    auxSymmetric: true,
    turnDir: "left",
    validationError: "",
    computing: false,
    computePct: 100,
    suggestionFeasible: true,
    infeasibleReason: "",
    feasibleAlts: [],
    selectedRank: 1,
    topPlans: [],
    activePlan: formatPlanVm(null, true, "left"),
    laneMatrix: [],
    slotAId: "lane-1",
    slotBId: "lane-5",
    simView: "split",
    progressPermille: 950, // maps to ~1.05 steady-state in curve
    stationPhaseText: "弯中稳态区（整车在弯内）",
    playing: false,
    liveA: { laneName: "1道", auxTouching: false, innerRub: false, summary: "", yaw: "+0.00", collapseTag: "" },
    liveB: { laneName: "5道", auxTouching: false, innerRub: false, summary: "", yaw: "+0.00", collapseTag: "" },
    tunerOpen: false,
    tuner: {
      maxWidth: "104",
      maxLength: "146",
      atLengthCap: false,
      frontCollapseOn: false,
      frontCollapse: "0",
      rearCollapseOn: false,
      rearCollapse: "0",
      frontEnabled: false,
      frontSync: true,
      frontBand: "13",
      frontDiam: "13.0",
      frontAbsX: "43.5",
      frontY: "+74.0",
      frontOuterWidth: "100.0",
      frontOffsetLabel: "比前主轮靠前",
      frontOffsetVal: "+9.0",
      rearEnabled: false,
      rearSync: true,
      rearBand: "13",
      rearDiam: "13.0",
      rearAbsX: "43.3",
      rearY: "-74.0",
      rearOuterWidth: "99.6",
      rearOffsetLabel: "比后主轮靠后",
      rearOffsetVal: "+9.0",
    },
  },

  onLoad() {
    this._unloaded = false;
    this._optJobId = 0;
    this._playTimer = null;
    this._renderTimer = null;
    this._loupe = null;
    this._canvasRect = null;
    this._activeUserId = storage.getCurrentUser().id;
    this.loadUserState();
  },

  onShow() {
    const uid = storage.getCurrentUser().id;
    if (this._activeUserId && uid !== this._activeUserId) {
      this.stopPlay();
      this._activeUserId = uid;
      this.loadUserState();
    } else {
      this.scheduleRender();
    }
  },

  onHide() {
    this.stopPlay();
  },

  onUnload() {
    this._unloaded = true;
    this._optJobId += 1;
    this.stopPlay();
    if (this._renderTimer) {
      clearTimeout(this._renderTimer);
      this._renderTimer = null;
    }
  },

  noop() {},

  applyPlanConfigToState(planCfg) {
    if (!planCfg) return;
    const mp = CornerSim.resolveMainPositions(planCfg);
    this._cfg.wheelbase = mp.wheelbase;
    this._cfg.frontMainY = mp.frontMainY;
    this._cfg.rearMainY = mp.rearMainY;
    this._cfg.rollerBase = mp.rollerSpan;
    this._cfg.frontMainWidth = planCfg.frontMainWidth;
    this._cfg.rearMainWidth = planCfg.rearMainWidth;
    this._cfg.frontMainDiameter = planCfg.frontMainDiameter;
    this._cfg.rearMainDiameter = planCfg.rearMainDiameter;
    this._cfg.frontCollapse = CornerSim.snapStayCollapse(planCfg.frontCollapse);
    this._cfg.rearCollapse = CornerSim.snapStayCollapse(planCfg.rearCollapse);
    this._cfg.auxRollers = CornerSim.clone(planCfg.auxRollers);
  },

  loadUserState() {
    const saved = storage.getCornerSimState(this._activeUserId);
    this._cfg = defaultBaseCfg();
    this._userMainBase = CornerSim.clone(this._cfg);
    this._laneWantTouch = [true, true, false, false, false];
    let tuneMain = false;
    let slotAId = "lane-1";
    let slotBId = "lane-5";
    let restoredCustomAux = false;

    if (saved && typeof saved === "object") {
      if (Number.isFinite(Number(saved.wheelbase))) this._cfg.wheelbase = Number(saved.wheelbase);
      if (Number.isFinite(Number(saved.frontMainY)) && Number.isFinite(Number(saved.rearMainY))) {
        this._cfg.frontMainY = Number(saved.frontMainY);
        this._cfg.rearMainY = Number(saved.rearMainY);
      } else if (Number.isFinite(Number(saved.rollerBase))) {
        this._cfg.frontMainY = Number(saved.rollerBase) / 2;
        this._cfg.rearMainY = -Number(saved.rollerBase) / 2;
      }
      if (Number.isFinite(Number(saved.frontMainWidth))) this._cfg.frontMainWidth = Number(saved.frontMainWidth);
      if (Number.isFinite(Number(saved.rearMainWidth))) this._cfg.rearMainWidth = Number(saved.rearMainWidth);
      if (Number.isFinite(Number(saved.frontMainDiameter))) this._cfg.frontMainDiameter = Number(saved.frontMainDiameter);
      if (Number.isFinite(Number(saved.rearMainDiameter))) this._cfg.rearMainDiameter = Number(saved.rearMainDiameter);
      if (Number.isFinite(Number(saved.frontCollapse))) this._cfg.frontCollapse = Number(saved.frontCollapse);
      if (Number.isFinite(Number(saved.rearCollapse))) this._cfg.rearCollapse = Number(saved.rearCollapse);
      clampMainGeometry(this._cfg);
      this._userMainBase = CornerSim.clone(this._cfg);

      if (typeof saved.tuneMain === "boolean") tuneMain = saved.tuneMain;
      if (typeof saved.auxSymmetric === "boolean") this._cfg.auxSymmetric = saved.auxSymmetric;
      if (saved.turnDir === "left" || saved.turnDir === "right") this._cfg.turnDir = saved.turnDir;
      if (Array.isArray(saved.laneWantTouch) && saved.laneWantTouch.length === 5) {
        this._laneWantTouch = saved.laneWantTouch.map(Boolean);
      }
      if (saved.slotAId) slotAId = String(saved.slotAId);
      if (saved.slotBId) slotBId = String(saved.slotBId);
      if (Array.isArray(saved.auxRollers) && saved.auxRollers.length === 4) {
        this._cfg.auxRollers = CornerSim.clone(saved.auxRollers);
        restoredCustomAux = Boolean(saved.manualOverride);
        if (restoredCustomAux) {
          if (Number.isFinite(Number(saved.cfgFrontCollapse))) this._cfg.frontCollapse = CornerSim.snapStayCollapse(saved.cfgFrontCollapse);
          if (Number.isFinite(Number(saved.cfgRearCollapse))) this._cfg.rearCollapse = CornerSim.snapStayCollapse(saved.cfgRearCollapse);
        }
        clampMainGeometry(this._cfg);
      }
    }

    this._manualOverride = restoredCustomAux;
    const { targets, passes } = this.currentTargetPassArrays();
    const res = CornerSim.suggestAuxRollerSetup(this._userMainBase, targets, passes, {
      symmetric: this._cfg.auxSymmetric,
      tuneMain,
    });
    this._suggestionResult = res;
    if (!restoredCustomAux && res.top3 && res.top3[0]) {
      this.applyPlanConfigToState(res.top3[0].cfg);
    }

    if (!saved) {
      const autoPair = this.pickContrastLanePair();
      slotAId = autoPair.slotAId;
      slotBId = autoPair.slotBId;
    }

    const topPlans = (res.top3 || []).map((p) => formatPlanVm(p, this._cfg.auxSymmetric, this._cfg.turnDir));
    const feasibleAlts = (res.alternatives || []).map((a) => ({
      id: String(a.id || ""),
      label: String(a.label || ""),
      targetLanes: Array.isArray(a.targetLanes) ? a.targetLanes.map(Number) : [],
    }));
    this.setData({
      stage: "plan",
      mainEditorOpen: false,
      tuneMain,
      form: formFromCfg(this._cfg),
      auxSymmetric: Boolean(this._cfg.auxSymmetric),
      turnDir: this._cfg.turnDir,
      validationError: "",
      computing: false,
      computePct: 100,
      suggestionFeasible: res.feasible !== false,
      infeasibleReason: String(res.infeasibleReason || ""),
      feasibleAlts,
      selectedRank: 1,
      topPlans,
      activePlan: topPlans[0] || formatPlanVm(null, this._cfg.auxSymmetric, this._cfg.turnDir),
      slotAId,
      slotBId,
      progressPermille: 950,
    }, () => {
      this.syncLiveAndMatrix(false);
    });
  },

  persistState() {
    storage.saveCornerSimState({
      wheelbase: this._userMainBase.wheelbase,
      frontMainY: this._userMainBase.frontMainY,
      rearMainY: this._userMainBase.rearMainY,
      rollerBase: this._userMainBase.rollerBase,
      frontMainWidth: this._userMainBase.frontMainWidth,
      rearMainWidth: this._userMainBase.rearMainWidth,
      frontMainDiameter: this._userMainBase.frontMainDiameter,
      rearMainDiameter: this._userMainBase.rearMainDiameter,
      frontCollapse: this._userMainBase.frontCollapse || 0,
      rearCollapse: this._userMainBase.rearCollapse || 0,
      cfgFrontCollapse: this._cfg.frontCollapse || 0,
      cfgRearCollapse: this._cfg.rearCollapse || 0,
      tuneMain: Boolean(this.data.tuneMain),
      auxSymmetric: this._cfg.auxSymmetric,
      turnDir: this._cfg.turnDir,
      laneWantTouch: this._laneWantTouch.slice(),
      slotAId: this.data.slotAId,
      slotBId: this.data.slotBId,
      auxRollers: CornerSim.clone(this._cfg.auxRollers),
      manualOverride: Boolean(this._manualOverride),
    }, this._activeUserId);
  },

  currentTargetPassArrays() {
    const targets = [];
    const passes = [];
    for (let i = 0; i < 5; i += 1) {
      if (this._laneWantTouch[i]) targets.push(i + 1);
      else passes.push(i + 1);
    }
    return { targets, passes };
  },

  pickContrastLanePair() {
    const { targets, passes } = this.currentTargetPassArrays();
    const a = targets.length ? "lane-" + targets[0] : "lane-1";
    const b = passes.length ? "lane-" + passes[passes.length - 1] : (a === "lane-5" ? "flat" : "lane-5");
    return { slotAId: a, slotBId: b };
  },

  buildTunerVm() {
    const cfg = this._cfg;
    const mp = CornerSim.resolveMainPositions(cfg);
    const fRight = (cfg.auxRollers || []).find((a) => a.id === "front-aux-r") || {};
    const fLeft = (cfg.auxRollers || []).find((a) => a.id === "front-aux-l") || {};
    const rRight = (cfg.auxRollers || []).find((a) => a.id === "rear-aux-r") || {};
    const rLeft = (cfg.auxRollers || []).find((a) => a.id === "rear-aux-l") || {};
    const fRef = fRight.enabled ? fRight : fLeft;
    const rRef = rRight.enabled ? rRight : rLeft;
    const fOn = Boolean(fRight.enabled || fLeft.enabled);
    const rOn = Boolean(rRight.enabled || rLeft.enabled);
    const fAbsX = Math.abs(Number(fRef.x) || 43.5);
    const fY = Number.isFinite(Number(fRef.y)) ? Number(fRef.y) : mp.frontMainY + 15;
    const fD = CornerSim.snapLegalRollerDiameter(Number(fRef.diameter) || 13);
    const rAbsX = Math.abs(Number(rRef.x) || 43.3);
    const rY = Number.isFinite(Number(rRef.y)) ? Number(rRef.y) : mp.rearMainY - 15;
    const rD = CornerSim.snapLegalRollerDiameter(Number(rRef.diameter) || 13);
    const fDy = round1(fY - mp.frontMainY);
    const rDy = round1(mp.rearMainY - rY);
    const fCol = Number(cfg.frontCollapse) || 0;
    const rCol = Number(cfg.rearCollapse) || 0;
    const fmtX = (v) => (Math.abs(v - round1(v)) < 1e-6 ? v.toFixed(1) : v.toFixed(2));
    const geo = CornerSim.geometry(cfg);
    const rawWidth = Math.max(...geo.rollers.map((r) => r.x + r.r)) - Math.min(...geo.rollers.map((r) => r.x - r.r));
    const rawLength = Math.max(...geo.rollers.map((r) => r.y + r.r)) - Math.min(...geo.rollers.map((r) => r.y - r.r));

    return {
      maxWidth: fmt(round1(rawWidth), 1),
      maxLength: fmt(round1(rawLength), 1),
      atLengthCap: Boolean(rawLength >= CornerSim.MAX_REGULATION_LENGTH - 0.15),
      frontCollapseOn: Boolean(fCol > 0),
      frontCollapse: fCol > 0 ? fCol.toFixed(1) : "0",
      rearCollapseOn: Boolean(rCol > 0),
      rearCollapse: rCol > 0 ? rCol.toFixed(1) : "0",
      frontEnabled: fOn,
      frontSync: fRef.syncCollapse !== false,
      frontBand: CornerSim.bandForRollerDiameter(fD).id,
      frontDiam: fmtDiam(fD),
      frontAbsX: fmtX(fAbsX),
      frontY: (fY >= 0 ? "+" : "") + fY.toFixed(1),
      frontOuterWidth: fmtX((fAbsX + fD / 2) * 2),
      frontOffsetLabel: fDy >= 0 ? "比前主轮靠前" : "比前主轮靠后",
      frontOffsetVal: (fDy >= 0 ? "+" : "") + fDy.toFixed(1),
      rearEnabled: rOn,
      rearSync: rRef.syncCollapse !== false,
      rearBand: CornerSim.bandForRollerDiameter(rD).id,
      rearDiam: fmtDiam(rD),
      rearAbsX: fmtX(rAbsX),
      rearY: (rY >= 0 ? "+" : "") + rY.toFixed(1),
      rearOuterWidth: fmtX((rAbsX + rD / 2) * 2),
      rearOffsetLabel: rDy >= 0 ? "比后主轮靠后" : "比后主轮靠前",
      rearOffsetVal: (rDy >= 0 ? "+" : "") + rDy.toFixed(1),
    };
  },

  buildManualPlanVm(ev) {
    const cfg = this._cfg;
    const fRight = (cfg.auxRollers || []).find((a) => a.id === "front-aux-r") || {};
    const fLeft = (cfg.auxRollers || []).find((a) => a.id === "front-aux-l") || {};
    const rRight = (cfg.auxRollers || []).find((a) => a.id === "rear-aux-r") || {};
    const rLeft = (cfg.auxRollers || []).find((a) => a.id === "rear-aux-l") || {};
    const fRef = fRight.enabled ? fRight : fLeft;
    const rRef = rRight.enabled ? rRight : rLeft;
    const fOn = Boolean(fRight.enabled || fLeft.enabled);
    const rOn = Boolean(rRight.enabled || rLeft.enabled);
    const frontSpec = fOn ? {
      enabled: true,
      x: Math.abs(Number(fRef.x) || 43.0),
      y: Number(fRef.y) || 75.0,
      diameter: Number(fRef.diameter) || 13.0,
      syncCollapse: fRef.syncCollapse !== false,
    } : null;
    const rearSpec = rOn ? {
      enabled: true,
      x: Math.abs(Number(rRef.x) || 43.0),
      y: Number(rRef.y) || -75.0,
      diameter: Number(rRef.diameter) || 13.0,
      syncCollapse: rRef.syncCollapse !== false,
    } : null;
    const geo = CornerSim.geometry(cfg);
    const maxWidth = round1(Math.max(...geo.rollers.map((r) => r.x + r.r)) - Math.min(...geo.rollers.map((r) => r.x - r.r)));
    const maxLength = round1(Math.max(...geo.rollers.map((r) => r.y + r.r)) - Math.min(...geo.rollers.map((r) => r.y - r.r)));
    const pairCount = (fOn ? 1 : 0) + (rOn ? 1 : 0);
    const topology = fOn && rOn ? "both" : fOn ? "front" : rOn ? "rear" : "none";
    const main = CornerSim.formatMainRollerSummary(cfg, this._userMainBase);
    const front = CornerSim.formatAuxRollerSummary("front", frontSpec, cfg, cfg.auxSymmetric);
    const rear = CornerSim.formatAuxRollerSummary("rear", rearSpec, cfg, cfg.auxSymmetric);
    return formatPlanVm({
      rank: 0,
      tag: "手动微调 · 当前生效",
      topology,
      pairCount,
      maxWidth,
      maxLength,
      balancedMargin: 0,
      main,
      front,
      rear,
      straightResult: ev ? ev.straightResult : null,
    }, cfg.auxSymmetric, cfg.turnDir);
  },

  syncLiveAndMatrix(shouldPersist = true) {
    const evalKey = JSON.stringify({
      wb: this._cfg.wheelbase,
      fy: this._cfg.frontMainY,
      ry: this._cfg.rearMainY,
      fw: this._cfg.frontMainWidth,
      rw: this._cfg.rearMainWidth,
      fd: this._cfg.frontMainDiameter,
      rd: this._cfg.rearMainDiameter,
      fc: this._cfg.frontCollapse || 0,
      rc: this._cfg.rearCollapse || 0,
      sym: this._cfg.auxSymmetric,
      dir: this._cfg.turnDir,
      aux: this._cfg.auxRollers,
    });
    if (this._cachedEvalKey !== evalKey || !this._cachedEval) {
      this._cachedEval = CornerSim.evaluateAllLanes(this._cfg, null);
      this._cachedEvalKey = evalKey;
    }
    const ev = this._cachedEval;
    const laneMatrix = [];
    for (let i = 0; i < 5; i += 1) {
      const lane = i + 1;
      const wantTouch = Boolean(this._laneWantTouch[i]);
      const lr = ev.laneResults.find((x) => x.lane === lane);
      let met = false;
      let actualShort = "—";
      if (lr) {
        if (lr.jammed || lr.innerTouching) {
          met = false;
          actualShort = "✕ 卡内壁";
        } else if (wantTouch) {
          met = Boolean(!lr.straightStageTouching && lr.steadyTouching);
          if (lr.straightStageTouching) actualShort = "✕ 直道已触";
          else if (lr.steadyTouching) actualShort = "✓ 触壁";
          else actualShort = "✕ 未触壁";
        } else {
          met = Boolean(!lr.anyAuxTouching);
          if (lr.straightStageTouching) actualShort = "✕ 直道已触";
          else if (lr.entryTouching) actualShort = "✕ 入弯擦壁";
          else if (lr.steadyTouching) actualShort = "✕ 弯中触壁";
          else if (Number.isFinite(lr.minAuxOuterGap)) actualShort = "余 " + lr.minAuxOuterGap.toFixed(2);
          else actualShort = "✓ 不触";
        }
      }
      laneMatrix.push({
        lane,
        name: lane + "道",
        wantTouch,
        met: Boolean(met),
        actualShort,
      });
    }

    const pos = permilleToPosition(this.data.progressPermille);
    const pA = presetById(this.data.slotAId);
    const pB = presetById(this.data.slotBId);
    const sA = CornerSim.solve({
      ...this._cfg,
      curvature: Number.isFinite(pA.radius) ? 1 / pA.radius : 0,
      position: pos,
    });
    const sB = CornerSim.solve({
      ...this._cfg,
      curvature: Number.isFinite(pB.radius) ? 1 / pB.radius : 0,
      position: pos,
    });

    this._lastStateA = sA;
    this._lastStateB = sB;

    const patch = {
      form: formFromCfg(this._cfg),
      auxSymmetric: Boolean(this._cfg.auxSymmetric),
      turnDir: this._cfg.turnDir,
      laneMatrix,
      stationPhaseText: stationPhaseLabel(pos),
      liveA: summarizeLiveState(sA, pA),
      liveB: summarizeLiveState(sB, pB),
      tuner: this.buildTunerVm(),
    };
    if (this._manualOverride) {
      const allMet = laneMatrix.every((m) => m.met);
      patch.selectedRank = 0;
      patch.activePlan = this.buildManualPlanVm(ev);
      patch.suggestionFeasible = allMet;
      patch.infeasibleReason = allMet
        ? ""
        : "当前手动微调参数尚未同时满足上方所选的 5 道目标，可继续微调或点击上方推荐方案恢复。";
    }

    this.setData(patch, () => {
      if (shouldPersist) this.persistState();
      this.scheduleRender();
    });
  },

  switchStage(event) {
    const next = event.currentTarget.dataset.stage;
    if (!next || next === this.data.stage) return;
    if (next !== "sim") this.stopPlay();
    this._loupe = null;
    this.setData({ stage: next }, () => this.scheduleRender());
  },

  goSimStage() {
    this.stopPlay();
    this._loupe = null;
    const pair = this._userPickedSimLanes
      ? { slotAId: this.data.slotAId, slotBId: this.data.slotBId }
      : this.pickContrastLanePair();
    if (wx && typeof wx.pageScrollTo === "function") {
      try { wx.pageScrollTo({ scrollTop: 0, duration: 0 }); } catch (e) { /* ignore */ }
    }
    this.setData({
      stage: "sim",
      slotAId: pair.slotAId,
      slotBId: pair.slotBId,
    }, () => this.syncLiveAndMatrix(true));
  },

  toggleMainEditor() {
    this.setData({ mainEditorOpen: !this.data.mainEditorOpen });
  },

  toggleTuneMain() {
    const next = !this.data.tuneMain;
    this.setData({ tuneMain: next }, () => this.runOptimize());
  },

  stepMainField(event) {
    const { field, delta } = event.currentTarget.dataset;
    const d = Number(delta);
    if (!Number.isFinite(d)) return;
    if (field === "rollerBase") {
      const half = clamp((Number(this._userMainBase.rollerBase) + d) / 2, 47, 80);
      this._userMainBase.frontMainY = round1(half);
      this._userMainBase.rearMainY = round1(-half);
    } else {
      this._userMainBase[field] = round1(Number(this._userMainBase[field]) + d);
    }
    clampMainGeometry(this._userMainBase);
    this._cfg = { ...this._cfg, ...CornerSim.clone(this._userMainBase), auxRollers: this._cfg.auxRollers };
    clampMainGeometry(this._cfg);
    this.setData({ validationError: "" });
    this.runOptimize();
  },

  onMainFieldBlur(event) {
    const field = event.currentTarget.dataset.field;
    const raw = Number(event.detail.value);
    if (!Number.isFinite(raw)) {
      this.setData({ form: formFromCfg(this._cfg), validationError: "请输入有效数值" });
      return;
    }
    if ((field === "frontMainWidth" || field === "rearMainWidth") && (raw < 70 || raw > 105.0)) {
      this.setData({ form: formFromCfg(this._cfg), validationError: "主导轮双边外缘总宽须在 70–105.0 mm 之间" });
      return;
    }
    this._userMainBase[field] = round1(raw);
    clampMainGeometry(this._userMainBase);
    this._cfg = { ...this._cfg, ...CornerSim.clone(this._userMainBase), auxRollers: this._cfg.auxRollers };
    clampMainGeometry(this._cfg);
    this.setData({ validationError: "" });
    this.runOptimize();
  },

  selectMainBand(event) {
    const { field, band } = event.currentTarget.dataset;
    const b = DIAM_BANDS.find((x) => x.id === band);
    if (!b) return;
    this._userMainBase[field] = b.nominal;
    clampMainGeometry(this._userMainBase);
    this._cfg = { ...this._cfg, ...CornerSim.clone(this._userMainBase), auxRollers: this._cfg.auxRollers };
    clampMainGeometry(this._cfg);
    this.setData({ validationError: "" });
    this.runOptimize();
  },

  stepMainDiam(event) {
    const { field, delta } = event.currentTarget.dataset;
    const d = Number(delta);
    if (!Number.isFinite(d)) return;
    this._userMainBase[field] = stepDiameterInBand(this._userMainBase[field], d);
    clampMainGeometry(this._userMainBase);
    this._cfg = { ...this._cfg, ...CornerSim.clone(this._userMainBase), auxRollers: this._cfg.auxRollers };
    clampMainGeometry(this._cfg);
    this.setData({ validationError: "" });
    this.runOptimize();
  },

  toggleStayCollapse(event) {
    const end = event.currentTarget.dataset.end;
    const field = end === "rear" ? "rearCollapse" : "frontCollapse";
    const cur = Number(this._userMainBase[field]) || 0;
    this._userMainBase[field] = cur > 0 ? 0 : 2.0;
    clampMainGeometry(this._userMainBase);
    this._cfg = { ...this._cfg, ...CornerSim.clone(this._userMainBase), auxRollers: this._cfg.auxRollers };
    clampMainGeometry(this._cfg);
    this.setData({ validationError: "" });
    this.runOptimize();
  },

  stepStayCollapse(event) {
    const { end, delta } = event.currentTarget.dataset;
    const d = Number(delta);
    if (!Number.isFinite(d)) return;
    const field = end === "rear" ? "rearCollapse" : "frontCollapse";
    const cur = Number(this._userMainBase[field]) || 0;
    const next = cur <= 0 ? (d > 0 ? 1.5 : 0) : round1(clamp(cur + d, 0, CornerSim.COLLAPSE_MAX));
    this._userMainBase[field] = next;
    clampMainGeometry(this._userMainBase);
    this._cfg = { ...this._cfg, ...CornerSim.clone(this._userMainBase), auxRollers: this._cfg.auxRollers };
    clampMainGeometry(this._cfg);
    this.setData({ validationError: "" });
    this.runOptimize();
  },

  toggleSymmetric() {
    this._cfg.auxSymmetric = !this._cfg.auxSymmetric;
    this._userMainBase.auxSymmetric = this._cfg.auxSymmetric;
    this.runOptimize();
  },

  toggleTurnDir() {
    this._cfg.turnDir = this._cfg.turnDir === "right" ? "left" : "right";
    this._userMainBase.turnDir = this._cfg.turnDir;
    if (!this._cfg.auxSymmetric && this.data.stage === "plan") {
      this.runOptimize();
    } else {
      this.syncLiveAndMatrix(true);
    }
  },

  resetDefaults() {
    this.stopPlay();
    this._optJobId += 1;
    this._cfg = defaultBaseCfg();
    this._userMainBase = CornerSim.clone(this._cfg);
    this._laneWantTouch = [true, true, false, false, false];
    this._manualOverride = false;
    this.setData({
      tuneMain: false,
      validationError: "",
      slotAId: "lane-1",
      slotBId: "lane-5",
      progressPermille: 950,
    }, () => this.runOptimize());
  },

  toggleLaneTarget(event) {
    const lane = Number(event.currentTarget.dataset.lane);
    if (lane < 1 || lane > 5) return;
    this._laneWantTouch[lane - 1] = !this._laneWantTouch[lane - 1];
    this._manualOverride = false;
    if (wx && typeof wx.vibrateShort === "function") {
      try { wx.vibrateShort({ type: "light" }); } catch (e) { /* ignore */ }
    }
    this.runOptimize();
  },

  applyFeasibleAlt(event) {
    const id = event.currentTarget.dataset.id;
    const alt = (this.data.feasibleAlts || []).find((a) => a.id === id);
    if (!alt) return;
    const tSet = new Set(alt.targetLanes || []);
    this._laneWantTouch = [1, 2, 3, 4, 5].map((l) => tSet.has(l));
    this._manualOverride = false;
    this.runOptimize();
  },

  runOptimize() {
    const jobId = (this._optJobId || 0) + 1;
    this._optJobId = jobId;
    this._manualOverride = false;
    this._userPickedSimLanes = false;
    const { targets, passes } = this.currentTargetPassArrays();
    const baseInput = {
      ...CornerSim.clone(this._userMainBase),
      auxSymmetric: this._cfg.auxSymmetric,
      turnDir: this._cfg.turnDir,
    };
    this.setData({ computing: true, computePct: 10, validationError: "" });

    CornerSim.suggestAuxRollerSetupAsync(baseInput, targets, passes, {
      symmetric: this._cfg.auxSymmetric,
      tuneMain: Boolean(this.data.tuneMain),
      sliceMs: 16,
      shouldAbort: () => Boolean(this._unloaded) || this._optJobId !== jobId,
      onProgress: (pct) => {
        if (this._unloaded || this._optJobId !== jobId) return;
        this.setData({ computePct: pct });
      },
    }).then((res) => {
      if (!res || this._unloaded || this._optJobId !== jobId) return;
      this._suggestionResult = res;
      const topPlans = (res.top3 || []).map((p) => formatPlanVm(p, this._cfg.auxSymmetric, this._cfg.turnDir));
      const feasibleAlts = (res.alternatives || []).map((a) => ({
        id: String(a.id || ""),
        label: String(a.label || ""),
        targetLanes: Array.isArray(a.targetLanes) ? a.targetLanes.map(Number) : [],
      }));
      const top1 = res.top3 && res.top3[0];
      if (top1 && top1.cfg) {
        this.applyPlanConfigToState(top1.cfg);
      }
      const pair = this.pickContrastLanePair();
      this.setData({
        computing: false,
        computePct: 100,
        suggestionFeasible: res.feasible !== false,
        infeasibleReason: String(res.infeasibleReason || ""),
        feasibleAlts,
        selectedRank: 1,
        topPlans,
        activePlan: topPlans[0] || formatPlanVm(null, this._cfg.auxSymmetric, this._cfg.turnDir),
        slotAId: pair.slotAId,
        slotBId: pair.slotBId,
      }, () => {
        this.syncLiveAndMatrix(true);
      });
    }).catch((err) => {
      if (this._unloaded || this._optJobId !== jobId) return;
      this.setData({
        computing: false,
        computePct: 0,
        validationError: String((err && err.message) || "寻优计算出错"),
      });
    });
  },

  selectPlanRank(event) {
    const rank = Number(event.currentTarget.dataset.rank);
    if (!this._suggestionResult || !Array.isArray(this._suggestionResult.top3)) return;
    const plan = this._suggestionResult.top3.find((p) => p.rank === rank);
    if (!plan) return;
    this._manualOverride = false;
    this.applyPlanConfigToState(plan.cfg);
    const activePlan = this.data.topPlans.find((p) => p.rank === rank) || this.data.topPlans[0];
    this.setData({
      selectedRank: rank,
      activePlan,
    }, () => this.syncLiveAndMatrix(true));
  },

  selectSimLane(event) {
    const { slot, id } = event.currentTarget.dataset;
    if (!id) return;
    this._userPickedSimLanes = true;
    if (slot === "A") this.setData({ slotAId: id }, () => this.syncLiveAndMatrix(true));
    else this.setData({ slotBId: id }, () => this.syncLiveAndMatrix(true));
  },

  setSimView(event) {
    const view = event.currentTarget.dataset.view || "split";
    this._loupe = null;
    this.setData({ simView: view }, () => this.scheduleRender());
  },

  onProgressChanging(event) {
    this.stopPlay();
    const pm = clamp(Number(event.detail.value) || 0, 0, 1000);
    this.setData({ progressPermille: pm }, () => this.syncLiveAndMatrix(false));
  },

  onProgressChange(event) {
    this.stopPlay();
    const pm = clamp(Number(event.detail.value) || 0, 0, 1000);
    this.setData({ progressPermille: pm }, () => this.syncLiveAndMatrix(false));
  },

  jumpSteadyCurve() {
    this.stopPlay();
    this.setData({ progressPermille: 950 }, () => this.syncLiveAndMatrix(false));
  },

  togglePlay() {
    if (this.data.playing) {
      this.stopPlay();
      return;
    }
    const startPm = this.data.progressPermille >= 840 ? 0 : this.data.progressPermille;
    this.setData({ playing: true, progressPermille: startPm }, () => {
      this.syncLiveAndMatrix(false);
      this.tickPlay();
    });
  },

  tickPlay() {
    if (!this.data.playing || this._unloaded) return;
    this._playTimer = setTimeout(() => {
      if (!this.data.playing || this._unloaded) return;
      const next = this.data.progressPermille + 16;
      if (next >= 1000) {
        this.setData({ progressPermille: 1000, playing: false }, () => this.syncLiveAndMatrix(false));
        return;
      }
      this.setData({ progressPermille: next }, () => {
        this.syncLiveAndMatrix(false);
        this.tickPlay();
      });
    }, 45);
  },

  stopPlay() {
    if (this._playTimer) {
      clearTimeout(this._playTimer);
      this._playTimer = null;
    }
    if (this.data.playing) {
      this.setData({ playing: false });
    }
  },

  openTuner() {
    this.stopPlay();
    this.setData({ tunerOpen: true, tuner: this.buildTunerVm() });
  },

  closeTuner() {
    this.setData({ tunerOpen: false });
  },

  applyEndSpec(end, mutator) {
    const mp = CornerSim.resolveMainPositions(this._cfg);
    const left = this._cfg.auxRollers.find((a) => a.id === end + "-aux-l");
    const right = this._cfg.auxRollers.find((a) => a.id === end + "-aux-r");
    if (!left || !right) return;
    const ref = right.enabled ? right : left;
    const spec = {
      enabled: Boolean(right.enabled || left.enabled),
      syncCollapse: ref.syncCollapse !== false,
      absX: Math.abs(Number(ref.x) || 43.0),
      y: Number.isFinite(Number(ref.y)) ? Number(ref.y) : (end === "front" ? mp.frontMainY + 12 : mp.rearMainY - 12),
      diameter: CornerSim.snapLegalRollerDiameter(Number(ref.diameter) || 13),
    };
    mutator(spec);
    spec.diameter = CornerSim.snapLegalRollerDiameter(spec.diameter);
    const r = spec.diameter / 2;
    spec.absX = round2(clamp(spec.absX, 8, Math.floor((52.5 - r + 1e-7) * 100) / 100));

    const outerSide = this._cfg.turnDir === "right" ? "left" : "right";
    left.enabled = spec.enabled && (this._cfg.auxSymmetric || outerSide === "left");
    right.enabled = spec.enabled && (this._cfg.auxSymmetric || outerSide === "right");
    left.syncCollapse = Boolean(spec.syncCollapse);
    right.syncCollapse = Boolean(spec.syncCollapse);
    left.x = -spec.absX;
    right.x = spec.absX;
    left.y = round1(spec.y);
    right.y = round1(spec.y);
    left.diameter = spec.diameter;
    right.diameter = spec.diameter;
    left.preset = CornerSim.bandForRollerDiameter(spec.diameter).id;
    right.preset = CornerSim.bandForRollerDiameter(spec.diameter).id;
    clampMainGeometry(this._cfg, end);
    this._manualOverride = true;
    this.syncLiveAndMatrix(true);
  },

  toggleAuxEnd(event) {
    const end = event.currentTarget.dataset.end;
    this.applyEndSpec(end, (s) => { s.enabled = !s.enabled; });
  },

  toggleAuxSync(event) {
    const end = event.currentTarget.dataset.end;
    this.applyEndSpec(end, (s) => { s.syncCollapse = !s.syncCollapse; });
  },

  toggleTunerStay(event) {
    const end = event.currentTarget.dataset.end;
    const field = end === "rear" ? "rearCollapse" : "frontCollapse";
    const cur = Number(this._cfg[field]) || 0;
    this._cfg[field] = cur > 0 ? 0 : 2.0;
    this._manualOverride = true;
    this.syncLiveAndMatrix(true);
  },

  stepTunerStay(event) {
    const { end, delta } = event.currentTarget.dataset;
    const d = Number(delta);
    if (!Number.isFinite(d)) return;
    const field = end === "rear" ? "rearCollapse" : "frontCollapse";
    const cur = Number(this._cfg[field]) || 0;
    this._cfg[field] = cur <= 0 ? (d > 0 ? 1.5 : 0) : round1(clamp(cur + d, 0, CornerSim.COLLAPSE_MAX));
    this._manualOverride = true;
    this.syncLiveAndMatrix(true);
  },

  selectAuxBand(event) {
    const { end, band } = event.currentTarget.dataset;
    const b = DIAM_BANDS.find((x) => x.id === band);
    if (!b) return;
    this.applyEndSpec(end, (s) => { s.diameter = b.nominal; });
  },

  stepAuxDiam(event) {
    const { end, delta } = event.currentTarget.dataset;
    const d = Number(delta);
    if (!Number.isFinite(d)) return;
    this.applyEndSpec(end, (s) => { s.diameter = stepDiameterInBand(s.diameter, d); });
  },

  stepAuxCoord(event) {
    const { end, axis, delta } = event.currentTarget.dataset;
    const d = Number(delta);
    if (!Number.isFinite(d)) return;
    this.applyEndSpec(end, (s) => {
      if (axis === "x") s.absX += d;
      else s.y += end === "front" ? d : -d;
    });
  },

  // =========================================================================
  // 2.8x Precision Touch Loupe (Synchronous CanvasTouch { x, y } Priority)
  // =========================================================================

  extractCanvasPoint(touch, rect) {
    if (touch && typeof touch.x === "number" && typeof touch.y === "number") {
      const w = (rect && rect.width) || this._cornerW || 340;
      const h = (rect && rect.height) || this._cornerH || 310;
      return { x: clamp(touch.x, 0, w), y: clamp(touch.y, 0, h) };
    }
    if (touch && rect && typeof touch.clientX === "number" && typeof touch.clientY === "number") {
      return {
        x: clamp(touch.clientX - rect.left, 0, rect.width),
        y: clamp(touch.clientY - rect.top, 0, rect.height),
      };
    }
    return null;
  },

  onCanvasTouchStart(event) {
    const touch = (event.touches && event.touches[0]) || (event.changedTouches && event.changedTouches[0]);
    if (!touch) return;
    const direct = this.extractCanvasPoint(touch, this._canvasRect);
    if (direct) {
      this._loupe = direct;
      this.renderSimCanvas();
      return;
    }
    wx.createSelectorQuery().in(this).select("#cornerCanvas").boundingClientRect((rect) => {
      if (!rect) return;
      this._canvasRect = rect;
      const pt = this.extractCanvasPoint(touch, rect);
      if (pt) {
        this._loupe = pt;
        this.renderSimCanvas();
      }
    }).exec();
  },

  onCanvasTouchMove(event) {
    const touch = (event.touches && event.touches[0]) || (event.changedTouches && event.changedTouches[0]);
    if (!touch) return;
    const pt = this.extractCanvasPoint(touch, this._canvasRect);
    if (!pt) return;
    this._loupe = pt;
    this.renderSimCanvas();
  },

  onCanvasTouchEnd() {
    if (!this._loupe) return;
    this._loupe = null;
    this.renderSimCanvas();
  },

  // =========================================================================
  // Canvas 2D Rendering (Blueprint Layout + Dual-Lane Cornering)
  // =========================================================================

  scheduleRender() {
    if (this._renderTimer) clearTimeout(this._renderTimer);
    this._renderTimer = setTimeout(() => {
      this._renderTimer = null;
      if (this._unloaded) return;
      if (this.data.stage === "plan") this.renderLayoutCanvas();
      else if (this.data.stage === "sim") this.renderSimCanvas();
    }, 16);
  },

  withCanvas2D(selector, drawFn) {
    wx.createSelectorQuery()
      .in(this)
      .select(selector)
      .fields({ node: true, size: true })
      .exec((res) => {
        if (this._unloaded || !res || !res[0] || !res[0].node) return;
        const { node, width, height } = res[0];
        if (!width || !height) return;
        const win = wx.getWindowInfo ? wx.getWindowInfo() : { pixelRatio: 2 };
        const dpr = Math.min(3, Math.max(1, Number(win.pixelRatio) || 2));
        const targetW = Math.round(width * dpr);
        const targetH = Math.round(height * dpr);
        if (node.width !== targetW || node.height !== targetH) {
          node.width = targetW;
          node.height = targetH;
        }
        const ctx = node.getContext("2d");
        ctx.save();
        ctx.scale(dpr, dpr);
        ctx.clearRect(0, 0, width, height);
        drawFn(ctx, width, height);
        ctx.restore();
      });
  },

  renderLayoutCanvas() {
    this.withCanvas2D("#layoutCanvas", (ctx, W, H) => {
      const cfg = this._cfg;
      const geo = CornerSim.geometry(cfg);
      ctx.fillStyle = "#0b1318";
      ctx.fillRect(0, 0, W, H);

      const maxPos = Math.max(geo.frontMainY + 14, ...geo.rollers.map((r) => r.y + r.r + 5));
      const minNeg = Math.min(geo.rearMainY - 14, ...geo.rollers.map((r) => r.y - r.r - 5));
      const xmin = -62;
      const xmax = 62;
      const ymin = minNeg;
      const ymax = maxPos;
      const padX = 58;
      const padTop = 22;
      const padBot = 16;
      const scale = Math.min((W - padX * 2) / (xmax - xmin), (H - padTop - padBot) / (ymax - ymin));
      const cx0 = W / 2;
      const cyMid = padTop + (H - padTop - padBot) / 2;
      const yMid = (ymax + ymin) / 2;
      const P = (bx, by) => ({
        x: cx0 + bx * scale,
        y: cyMid - (by - yMid) * scale,
      });

      // 110mm lane walls & 105mm regulation guides
      for (const guide of [
        { half: 55, color: "rgba(116,144,152,0.28)", dash: [] },
        { half: 52.5, color: "rgba(194,242,121,0.24)", dash: [4, 4] },
      ]) {
        const l1 = P(-guide.half, ymax - 1);
        const l2 = P(-guide.half, ymin + 1);
        const r1 = P(guide.half, ymax - 1);
        const r2 = P(guide.half, ymin + 1);
        ctx.save();
        ctx.setLineDash(guide.dash);
        ctx.strokeStyle = guide.color;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(l1.x, l1.y); ctx.lineTo(l2.x, l2.y);
        ctx.moveTo(r1.x, r1.y); ctx.lineTo(r2.x, r2.y);
        ctx.stroke();
        ctx.restore();
      }

      // Front & Rear Wheel Mid-Axle Boundary Lines (前轮中轴 / 后轮中轴)
      for (const axY of [geo.frontAxleY, geo.rearAxleY]) {
        const aL = P(-51, axY);
        const aR = P(51, axY);
        ctx.save();
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = "rgba(242,169,80,0.42)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(aL.x, aL.y);
        ctx.lineTo(aR.x, aR.y);
        ctx.stroke();
        ctx.restore();
      }

      // 4 Tires (top-down rectangles centered on frontAxleY & rearAxleY)
      const tireHalfLen = 11.5 * scale;
      const tireW = 8.5 * scale;
      ctx.fillStyle = "rgba(46,66,76,0.72)";
      ctx.strokeStyle = "rgba(242,169,80,0.55)";
      ctx.lineWidth = 1;
      for (const axY of [geo.frontAxleY, geo.rearAxleY]) {
        for (const side of [-1, 1]) {
          const tc = P(side * 34, axY);
          ctx.fillRect(tc.x - tireW / 2, tc.y - tireHalfLen, tireW, tireHalfLen * 2);
          ctx.strokeRect(tc.x - tireW / 2, tc.y - tireHalfLen, tireW, tireHalfLen * 2);
        }
      }

      // Header with live total car length check (including enabled auxiliary rollers)
      const maxFrontTip = Math.max(...geo.rollers.map((r) => r.y + r.r));
      const minRearTip = Math.min(...geo.rollers.map((r) => r.y - r.r));
      const totalLen = maxFrontTip - minRearTip;
      ctx.font = "10px sans-serif";
      ctx.fillStyle = "#7f999e";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("↑ 车头 · 含辅轮全长 " + totalLen.toFixed(1) + "/165mm · 绿虚线 105mm", W / 2, 11);

      // Chassis box
      const hw = 22;
      const tl = P(-hw, geo.frontAxleY + 10);
      const br = P(hw, geo.rearAxleY - 10);
      ctx.fillStyle = "rgba(32,54,64,0.48)";
      ctx.strokeStyle = "rgba(130,164,174,0.42)";
      ctx.lineWidth = 1;
      ctx.fillRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);
      ctx.strokeRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);

      // T-arms & aux stays (cyan dashed = sync stay, amber solid = rigid chassis bracket)
      for (const arm of geo.arms) {
        const a = P(arm.a.x, arm.a.y);
        const b = P(arm.b.x, arm.b.y);
        ctx.save();
        if (arm.aux && arm.syncCollapse !== false) ctx.setLineDash([3, 2]);
        ctx.strokeStyle = arm.aux
          ? (arm.syncCollapse === false ? "#f5b855" : "#63c7f0")
          : "#8aa6ae";
        ctx.lineWidth = arm.aux ? 1.6 : 2.0;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        ctx.restore();
      }

      // Rollers
      const ordered = [
        ...geo.rollers.filter((r) => r.kind === "main"),
        ...geo.rollers.filter((r) => r.kind === "aux"),
      ];
      for (const r of ordered) {
        const p = P(r.x, r.y);
        const rPx = r.r * scale;
        const strokeW = r.kind === "aux" ? 1.8 : 1.5;
        const drawR = Math.max(1, rPx - strokeW / 2);
        const rigidAux = r.kind === "aux" && r.syncCollapse === false;
        ctx.save();
        ctx.beginPath();
        ctx.arc(p.x, p.y, drawR, 0, Math.PI * 2);
        ctx.fillStyle = r.kind === "aux"
          ? (rigidAux ? "rgba(245,184,85,0.24)" : "rgba(60,224,159,0.22)")
          : "rgba(22,38,46,0.92)";
        ctx.fill();
        ctx.strokeStyle = r.kind === "aux"
          ? (rigidAux ? "#f7c268" : "#4ef2b1")
          : "#c5dadf";
        ctx.lineWidth = strokeW;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(1.4, rPx * 0.22), 0, Math.PI * 2);
        ctx.fillStyle = r.kind === "aux" ? (rigidAux ? "#ffe0a3" : "#c2f279") : "#89a4ac";
        ctx.fill();
        ctx.restore();
      }

      const rightX = P(56, 0).x + 5;
      const leftX = P(-56, 0).x - 5;

      // Left margin: Main rollers + Collapse + Wheel axle labels
      ctx.font = "10px monospace";
      ctx.fillStyle = "#95aeb3";
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      const fCol = Number(cfg.frontCollapse) || 0;
      const rCol = Number(cfg.rearCollapse) || 0;
      ctx.fillText("前主 " + fmt(cfg.frontMainWidth, 1) + "/Ø" + fmtDiam(cfg.frontMainDiameter) + (fCol > 0 ? " 缩" + fCol.toFixed(1) : ""), leftX, P(0, geo.frontMainY).y);
      ctx.fillText("后主 " + fmt(cfg.rearMainWidth, 1) + "/Ø" + fmtDiam(cfg.rearMainDiameter) + (rCol > 0 ? " 缩" + rCol.toFixed(1) : ""), leftX, P(0, geo.rearMainY).y);
      ctx.fillStyle = "rgba(242,169,80,0.75)";
      ctx.fillText("前轮轴+" + fmt(geo.frontAxleY, 0), leftX, P(0, geo.frontAxleY).y);
      ctx.fillText("后轮轴" + fmt(geo.rearAxleY, 0), leftX, P(0, geo.rearAxleY).y);

      // Right margin: Enabled auxiliary rollers
      const fAux = geo.rollers.find((r) => r.kind === "aux" && r.end === "front");
      const rAux = geo.rollers.find((r) => r.kind === "aux" && r.end === "rear");
      const anyCol = fCol > 0 || rCol > 0;
      ctx.textAlign = "left";
      if (fAux) {
        const wF = ((Math.abs(fAux.x) + fAux.r) * 2).toFixed(1);
        const dyF = round1(fAux.y - geo.frontMainY);
        const py = clamp(P(0, fAux.y).y, 24, H - 24);
        const syncTag = anyCol ? (fAux.syncCollapse === false ? "·不缩" : "·随缩") : "";
        ctx.fillStyle = fAux.syncCollapse === false && anyCol ? "#f7c979" : "#8ef2c8";
        ctx.fillText("前辅Ø" + fmtDiam(fAux.diameter) + " 宽" + wF + syncTag, rightX, py - 6);
        ctx.fillStyle = "#c2f279";
        ctx.fillText((dyF >= 0 ? "前移+" : "后移") + Math.abs(dyF).toFixed(1) + "mm", rightX, py + 7);
      }
      if (rAux) {
        const wR = ((Math.abs(rAux.x) + rAux.r) * 2).toFixed(1);
        const dyR = round1(geo.rearMainY - rAux.y);
        const py = clamp(P(0, rAux.y).y, 24, H - 24);
        const syncTag = anyCol ? (rAux.syncCollapse === false ? "·不缩" : "·随缩") : "";
        ctx.fillStyle = rAux.syncCollapse === false && anyCol ? "#f7c979" : "#8ef2c8";
        ctx.fillText("后辅Ø" + fmtDiam(rAux.diameter) + " 宽" + wR + syncTag, rightX, py - 6);
        ctx.fillStyle = "#c2f279";
        ctx.fillText((dyR >= 0 ? "后移+" : "前移") + Math.abs(dyR).toFixed(1) + "mm", rightX, py + 7);
      }
    });
  },

  computeCornerCameraBounds() {
    const geo = CornerSim.geometry(this._cfg);
    const maxY = Math.max(98, ...geo.rollers.map((r) => Math.abs(r.y) + r.r + 12));
    const halfX = 72;
    return { xmin: -halfX, xmax: halfX, ymin: -maxY, ymax: maxY };
  },

  renderSimCanvas() {
    this.withCanvas2D("#cornerCanvas", (ctx, W, H) => {
      this._cornerW = W;
      this._cornerH = H;
      const pos = permilleToPosition(this.data.progressPermille);
      const pA = presetById(this.data.slotAId);
      const pB = presetById(this.data.slotBId);
      const sA = CornerSim.solve({
        ...this._cfg,
        curvature: Number.isFinite(pA.radius) ? 1 / pA.radius : 0,
        position: pos,
      });
      const sB = CornerSim.solve({
        ...this._cfg,
        curvature: Number.isFinite(pB.radius) ? 1 / pB.radius : 0,
        position: pos,
      });
      if (sA.errors.length || sB.errors.length) return;

      ctx.fillStyle = "#0a1217";
      ctx.fillRect(0, 0, W, H);

      const camBounds = this.computeCornerCameraBounds();
      const isSplit = this.data.simView === "split";
      const halfW = Math.floor(W / 2);
      const paneA = isSplit ? { x: 0, y: 0, w: halfW, h: H } : { x: 0, y: 0, w: W, h: H };
      const paneB = { x: halfW, y: 0, w: W - halfW, h: H };

      if (isSplit) {
        this.renderLanePane(ctx, paneA, sA, camBounds, {
          badgeText: "左栏 · " + pA.name,
          badgeBg: "rgba(115,217,208,0.18)",
          badgeFg: "#a6f0e8",
          uiScale: 1,
        });

        ctx.strokeStyle = "rgba(198,221,221,0.16)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(halfW, 8);
        ctx.lineTo(halfW, H - 8);
        ctx.stroke();

        this.renderLanePane(ctx, paneB, sB, camBounds, {
          badgeText: "右栏 · " + pB.name,
          badgeBg: "rgba(178,158,255,0.20)",
          badgeFg: "#dcd3ff",
          uiScale: 1,
        });
      } else {
        this.renderLanePane(ctx, paneA, sA, camBounds, {
          ghostState: sB,
          badgeText: "实线 " + pA.name + " · 虚线 " + pB.name,
          badgeBg: "rgba(115,217,208,0.18)",
          badgeFg: "#b8efe6",
          uiScale: 1,
        });
      }

      if (this._loupe) {
        this.renderCornerLoupe(ctx, W, H, isSplit, paneA, paneB, sA, sB, pA, pB, camBounds);
      }
    });
  },

  renderLanePane(ctx, pane, s, camBounds, opts) {
    // Keep padX / padTop / padBot identical whether HUD is shown or hidden so 2.8x loupe aligns 1:1!
    const padX = 8;
    const padTop = 26;
    const padBot = 10;
    const plotW = Math.max(30, pane.w - padX * 2);
    const plotH = Math.max(40, pane.h - padTop - padBot);
    const { xmin, xmax, ymin, ymax } = camBounds;
    const scale = Math.min(plotW / (xmax - xmin), plotH / (ymax - ymin));
    const left = pane.x + padX + (plotW - (xmax - xmin) * scale) / 2;
    const top = pane.y + padTop + (plotH - (ymax - ymin) * scale) / 2;
    const cl = s.centerline;
    const P = (wxVal, wyVal) => {
      const tr = worldToTrack(wxVal, wyVal, cl);
      return {
        x: left + (tr.x - xmin) * scale,
        y: top + (ymax - tr.y) * scale,
      };
    };
    const uiScale = opts.uiScale || 1;

    ctx.save();
    ctx.beginPath();
    ctx.rect(pane.x, pane.y, pane.w, pane.h);
    ctx.clip();

    const span = Math.max(s.geometry.rollerSpan * 1.9, 240);
    const sMin = s.pose.station - span;
    const sMax = s.pose.station + span;
    const steps = 110;
    const outerPts = [];
    const innerPts = [];
    const centerPts = [];
    for (let i = 0; i <= steps; i += 1) {
      const st = sMin + ((sMax - sMin) * i) / steps;
      const po = CornerSim.wallPointAt(st, "outer", s.track);
      const pi = CornerSim.wallPointAt(st, "inner", s.track);
      const pc = CornerSim.centerlineAt(st, s.track);
      outerPts.push(P(po.x, po.y));
      innerPts.push(P(pi.x, pi.y));
      centerPts.push(P(pc.x, pc.y));
    }

    ctx.save();
    ctx.beginPath();
    outerPts.forEach((p, i) => { if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y); });
    for (let i = innerPts.length - 1; i >= 0; i -= 1) {
      ctx.lineTo(innerPts[i].x, innerPts[i].y);
    }
    ctx.closePath();
    ctx.fillStyle = "#122129";
    ctx.fill();

    for (let st = Math.ceil(sMin / 40) * 40; st <= sMax; st += 40) {
      const po = P(CornerSim.wallPointAt(st, "outer", s.track).x, CornerSim.wallPointAt(st, "outer", s.track).y);
      const pi = P(CornerSim.wallPointAt(st, "inner", s.track).x, CornerSim.wallPointAt(st, "inner", s.track).y);
      ctx.save();
      if (st === 0) ctx.setLineDash([4 * uiScale, 3 * uiScale]);
      ctx.strokeStyle = st === 0 ? "rgba(194,242,121,0.45)" : "rgba(148,184,192,0.12)";
      ctx.lineWidth = (st === 0 ? 1.3 : 0.8) * uiScale;
      ctx.beginPath();
      ctx.moveTo(pi.x, pi.y);
      ctx.lineTo(po.x, po.y);
      ctx.stroke();
      ctx.restore();
    }

    ctx.save();
    ctx.setLineDash([4 * uiScale, 4 * uiScale]);
    ctx.strokeStyle = "rgba(155,190,198,0.22)";
    ctx.lineWidth = 0.9 * uiScale;
    ctx.beginPath();
    centerPts.forEach((p, i) => { if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y); });
    ctx.stroke();
    ctx.restore();
    ctx.restore();

    ctx.strokeStyle = "#6fb3be";
    ctx.lineWidth = 2.0 * uiScale;
    ctx.beginPath();
    outerPts.forEach((p, i) => { if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y); });
    ctx.stroke();

    ctx.strokeStyle = "#516e77";
    ctx.lineWidth = 1.6 * uiScale;
    ctx.beginPath();
    innerPts.forEach((p, i) => { if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y); });
    ctx.stroke();

    if (opts.ghostState) {
      const gs = opts.ghostState;
      const gCl = gs.centerline;
      const PG = (wxVal, wyVal) => {
        const tr = worldToTrack(wxVal, wyVal, gCl);
        return {
          x: left + (tr.x - xmin) * scale,
          y: top + (ymax - tr.y) * scale,
        };
      };
      ctx.save();
      ctx.setLineDash([4 * uiScale, 3 * uiScale]);
      ctx.strokeStyle = "rgba(178,158,255,0.68)";
      ctx.lineWidth = 1.4 * uiScale;
      ctx.beginPath();
      for (let i = 0; i <= steps; i += 1) {
        const st = sMin + ((sMax - sMin) * i) / steps;
        const po = CornerSim.wallPointAt(st, "outer", gs.track);
        const gp = PG(po.x, po.y);
        if (i === 0) ctx.moveTo(gp.x, gp.y);
        else ctx.lineTo(gp.x, gp.y);
      }
      ctx.stroke();
      ctx.restore();

      this.paintTopDownCar(ctx, gs, PG, scale, { ghost: true, uiScale });
    }

    this.paintTopDownCar(ctx, s, P, scale, { ghost: false, uiScale });

    if (!opts.hideHud) {
      this.drawPillLeft(ctx, pane.x + 8, pane.y + 13, opts.badgeText, opts.badgeBg, opts.badgeFg);
    }

    ctx.restore();
  },

  paintTopDownCar(ctx, s, P, scale, opts) {
    const ghost = Boolean(opts.ghost);
    const uiScale = opts.uiScale || 1;
    const ghostColor = "rgba(178,158,255,0.78)";

    // 1. Chassis body box + front/rear wheel axles
    const hw = 21;
    const fyBox = s.geometry.frontAxleY + 10;
    const ryBox = s.geometry.rearAxleY - 10;
    const corners = [
      { x: -hw, y: fyBox },
      { x: hw, y: fyBox },
      { x: hw, y: ryBox },
      { x: -hw, y: ryBox },
    ].map((pt) => {
      const w = CornerSim.transform(pt, s.pose);
      return P(w.x, w.y);
    });
    ctx.save();
    if (ghost) ctx.setLineDash([3 * uiScale, 2 * uiScale]);
    ctx.beginPath();
    corners.forEach((pt, idx) => { if (idx === 0) ctx.moveTo(pt.x, pt.y); else ctx.lineTo(pt.x, pt.y); });
    ctx.closePath();
    if (!ghost) {
      ctx.fillStyle = "rgba(31,54,64,0.48)";
      ctx.fill();
    }
    ctx.strokeStyle = ghost ? ghostColor : "rgba(136,170,180,0.45)";
    ctx.lineWidth = 1.0 * uiScale;
    ctx.stroke();
    ctx.restore();

    // Draw subtle wheel axle bars on non-ghost car
    if (!ghost) {
      for (const axY of [s.geometry.frontAxleY, s.geometry.rearAxleY]) {
        const aL = CornerSim.transform({ x: -37, y: axY }, s.pose);
        const aR = CornerSim.transform({ x: 37, y: axY }, s.pose);
        const pL = P(aL.x, aL.y);
        const pR = P(aR.x, aR.y);
        ctx.save();
        ctx.setLineDash([2 * uiScale, 2 * uiScale]);
        ctx.strokeStyle = "rgba(242,169,80,0.40)";
        ctx.lineWidth = 1.0 * uiScale;
        ctx.beginPath();
        ctx.moveTo(pL.x, pL.y);
        ctx.lineTo(pR.x, pR.y);
        ctx.stroke();
        ctx.restore();
      }
    }

    // 2. T-frame & aux arms (sliding stay bars shift inward when compressed; rigid non-sync aux arm in amber)
    for (const arm of s.arms) {
      const a = P(arm.wa.x, arm.wa.y);
      const b = P(arm.wb.x, arm.wb.y);
      const rigidAux = arm.aux && arm.syncCollapse === false;
      ctx.save();
      if (ghost || (arm.aux && !rigidAux)) ctx.setLineDash([3 * uiScale, 2 * uiScale]);
      ctx.strokeStyle = ghost
        ? ghostColor
        : (arm.aux ? (rigidAux ? "#f5b855" : "#63c7f0") : "#97b3bb");
      ctx.lineWidth = (arm.aux ? 1.5 : 1.9) * uiScale;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.restore();
    }

    // 3. Rollers (drawR = rPx - strokeW/2 -> 0.00px visual bleed past outer wall!)
    const ordered = [
      ...s.rollers.filter((r) => !r.touching && r.kind === "aux"),
      ...s.rollers.filter((r) => !r.touching && r.kind === "main"),
      ...s.rollers.filter((r) => r.touching && r.kind === "main"),
      ...s.rollers.filter((r) => r.touching && r.kind === "aux"),
    ];
    for (const r of ordered) {
      const p = P(r.wx, r.wy);
      const rPx = r.r * scale;
      const isAux = r.kind === "aux";
      const isHit = !ghost && r.touching;
      const strokeW = (ghost ? 1.3 : (isHit ? 2.2 : 1.6)) * uiScale;
      const drawR = Math.max(0.8, rPx - strokeW / 2);
      const hitColor = r.touchingInner ? "#ff6859" : "#3ce09f";

      ctx.save();
      if (ghost) ctx.setLineDash([3 * uiScale, 2 * uiScale]);
      ctx.beginPath();
      ctx.arc(p.x, p.y, drawR, 0, Math.PI * 2);
      if (!ghost) {
        ctx.fillStyle = isHit
          ? (r.touchingInner ? "rgba(255,104,89,0.28)" : "rgba(60,224,159,0.28)")
          : (isAux ? "rgba(56,158,208,0.22)" : "rgba(20,35,43,0.90)");
        ctx.fill();
      }
      ctx.strokeStyle = ghost
        ? ghostColor
        : (isHit ? hitColor : (isAux ? "#63c7f0" : "#c7dce0"));
      ctx.lineWidth = strokeW;
      ctx.stroke();

      if (!ghost) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(1.1, rPx * 0.22), 0, Math.PI * 2);
        ctx.fillStyle = isHit ? hitColor : (isAux ? "#9ee2fc" : "#89a3ab");
        ctx.fill();
      }
      ctx.restore();

      if (!ghost && r.touchingOuter) {
        const q = P(r.outerContact.x, r.outerContact.y);
        this.drawContactDot(ctx, q.x, q.y, 3.3 * uiScale, "#3ce09f");
      }
      if (!ghost && r.touchingInner) {
        const q = P(r.innerContact.x, r.innerContact.y);
        this.drawContactDot(ctx, q.x, q.y, 3.3 * uiScale, "#ff6859");
      }
      if (!ghost && isAux && !r.touchingOuter && r.outerGap < 8 && r.outerGap * scale > 1.8) {
        const edge = P(r.wx - r.outerContact.nx * r.r, r.wy - r.outerContact.ny * r.r);
        const q = P(r.outerContact.x, r.outerContact.y);
        ctx.save();
        ctx.setLineDash([2 * uiScale, 2 * uiScale]);
        ctx.strokeStyle = "#f2a950";
        ctx.lineWidth = 1.2 * uiScale;
        ctx.beginPath();
        ctx.moveTo(edge.x, edge.y);
        ctx.lineTo(q.x, q.y);
        ctx.stroke();
        ctx.restore();
      }
    }
  },

  drawContactDot(ctx, x, y, r, color) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = "#081014";
    ctx.lineWidth = Math.max(0.8, r * 0.35);
    ctx.stroke();
    ctx.restore();
  },

  drawPillCenter(ctx, cx, cy, text, bg, fg) {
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

  drawPillLeft(ctx, leftX, cy, text, bg, fg) {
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

  renderCornerLoupe(ctx, W, H, isSplit, paneA, paneB, sA, sB, pA, pB, camBounds) {
    const { x, y } = this._loupe;
    const R = 56;
    const ZOOM = 2.8;
    const cx = clamp(x, R + 8, W - R - 8);
    const cy = y > R * 2 + 34 ? y - R - 28 : Math.min(H - R - 8, y + R + 28);

    const onRight = isSplit && x > W / 2;
    const srcPane = onRight ? paneB : paneA;
    const srcState = onRight ? sB : sA;
    const srcName = onRight ? pB.name : pA.name;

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

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.fillStyle = "#0a1217";
    ctx.fill();
    ctx.clip();

    ctx.save();
    ctx.translate(cx - x * ZOOM, cy - y * ZOOM);
    ctx.scale(ZOOM, ZOOM);
    this.renderLanePane(ctx, srcPane, srcState, camBounds, {
      ghostState: !isSplit ? sB : null,
      hideHud: true,
      uiScale: 0.48,
    });
    ctx.restore();

    ctx.strokeStyle = "rgba(194,242,121,0.72)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx - 14, cy); ctx.lineTo(cx - 5, cy);
    ctx.moveTo(cx + 5, cy); ctx.lineTo(cx + 14, cy);
    ctx.moveTo(cx, cy - 14); ctx.lineTo(cx, cy - 5);
    ctx.moveTo(cx, cy + 5); ctx.lineTo(cx, cy + 14);
    ctx.stroke();

    this.drawPillCenter(ctx, cx, cy + R - 11, srcName + " 2.8×", "rgba(12,22,27,0.88)", "#c2f279");
    ctx.restore();

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.strokeStyle = "#73d9d0";
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.restore();
  },
});
