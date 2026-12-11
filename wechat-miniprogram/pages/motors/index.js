const store = require("../../utils/storage");
const { motorAppearance } = require("../../utils/motor-appearance");
const dynoProtocol = require("../../utils/dyno-protocol");
const { DynoBle, errorText: dynoErrorText } = require("../../utils/dyno-ble");
const analytics = require("../../utils/motor-analytics");
const motorFields = require("../../utils/motor-fields");

const LAST_DYNO_KEY = "mini4wd-kit.wx.last-dyno-device.v1";

function nextMotorId(state) {
  const motors = (state && Array.isArray(state.motors)) ? state.motors : [];
  const floor = Math.max(1, Number(state && state.nextId) || 1);
  return motors.reduce((next, motor) => Math.max(next, (Number(motor.id) || 0) + 1), floor);
}

function displayNumber(value, digits) {
  if (value == null || value === "" || !Number.isFinite(Number(value))) return "—";
  return Number(value).toLocaleString("zh-CN", { maximumFractionDigits: digits == null ? 0 : digits });
}

function torque(motor) {
  return analytics.torqueRatio(motor && motor.loadedRpm, motor && motor.unloadedRpm);
}

function heavyTorque(motor) {
  return analytics.torqueRatio(motor && motor.heavyRpm, motor && motor.unloadedRpm);
}

function matchesMotorQuery(motor, query) {
  if (!query) return true;
  const numeric = query.match(/^(?:m-)?(\d+)$/i);
  if (numeric) return motor.id === Number(numeric[1]);
  return [motor.nickname, motor.notes, motor.motorYear].some((value) => String(value || "").toLowerCase().includes(query));
}

function isExplicitAction(event) {
  return String(event && event.currentTarget && event.currentTarget.dataset && event.currentTarget.dataset.explicit || "") === "true";
}

const SORT_OPTIONS = [
  { value: "id-asc", label: "编号从低到高", shortLabel: "编号↑" },
  { value: "id-desc", label: "编号从高到低", shortLabel: "编号↓" },
  { value: "rpm-desc", label: "转速从高到低", shortLabel: "转速↓" },
  { value: "rpm-asc", label: "转速从低到高", shortLabel: "转速↑" },
  { value: "torque-desc", label: "扭力从高到低（弯道）", shortLabel: "扭力↓" },
  { value: "torque-asc", label: "扭力从低到高（弯道）", shortLabel: "扭力↑" },
  { value: "heavyTorque-desc", label: "重载扭力从高到低", shortLabel: "爬坡↓" },
  { value: "current-asc", label: "空载电流从低到高", shortLabel: "空流↑" },
  { value: "current-desc", label: "空载电流从高到低", shortLabel: "空流↓" },
  { value: "loadedCurrent-asc", label: "负载电流从低到高", shortLabel: "负流↑" },
  { value: "loadedCurrent-desc", label: "负载电流从高到低", shortLabel: "负流↓" },
  { value: "vib-asc", label: "同心震动从低到高", shortLabel: "同心↑" },
];

const CATEGORY_OPTIONS = [
  { value: "", label: "未选择" },
  { value: "小红", label: "小红" },
  { value: "大红", label: "大红" },
  { value: "黄银", label: "黄银" },
];

const CATEGORY_PILLS = [
  { value: "小红", label: "小红" },
  { value: "大红", label: "大红" },
  { value: "黄银", label: "黄银" },
];

const YEAR_OPTIONS = {
  "": [""],
  "小红": ["HD", "老HD", "jc2013", "jc2014", "jc2015", "jc2016", "jc2017", "jc2018", "jc2019", "jc2020", "tmac2020", "jc2021", "jc2022", "jc2023", "jc2024", "jc2025", "tmac2025", "jc2026"],
  "大红": ["", "新大红", "老大红", "韩国大红"],
  "黄银": [""],
};

const QUICK_YEARS = {
  "": [],
  "小红": ["jc2025", "jc2024", "tmac2025", "HD"],
  "大红": ["新大红", "老大红", "韩国大红"],
  "黄银": [],
};

const FINDER_PRESETS = [
  { value: "all", label: "均衡综合" },
  { value: "speed", label: "高速直道" },
  { value: "corner", label: "多弯保速" },
  { value: "slope", label: "大坡飞跃" },
];

function sortMotors(motors, mode) {
  const [field, direction] = mode.split("-");
  const metric = (motor) => {
    if (field === "torque") return torque(motor);
    if (field === "heavyTorque") return heavyTorque(motor);
    if (field === "vib") return motor.vibrationG;
    if (field === "current") return motor.current;
    if (field === "loadedCurrent") return motor.loadedCurrent;
    return motor.unloadedRpm;
  };
  return motors.slice().sort((a, b) => {
    if (["rpm", "torque", "heavyTorque", "vib", "current", "loadedCurrent"].includes(field)) {
      const aValue = metric(a), bValue = metric(b);
      const aMissing = aValue == null || aValue === "" || !Number.isFinite(Number(aValue));
      const bMissing = bValue == null || bValue === "" || !Number.isFinite(Number(bValue));
      if (aMissing || bMissing) return aMissing === bMissing ? a.id - b.id : aMissing ? 1 : -1;
      const difference = Number(aValue) - Number(bValue);
      return (direction === "desc" ? -difference : difference) || a.id - b.id;
    }
    return mode === "id-desc" ? b.id - a.id : a.id - b.id;
  });
}

const UNLOADED_WINDOW_SEC = 10.5;
const scoreTone = (score) => (score == null ? "idle" : score >= 85 ? "ok" : score >= 70 ? "warn" : "bad");
const scoreText = (score) => (score == null ? "—" : `${score}分`);

// Shared view model for the physical-exam panel (detail sheet, live form, summary).
function examView(m, diag) {
  const num = (v) => (v === "" || v == null || !Number.isFinite(Number(v)) ? null : Number(v));
  const spread = num(m.pulseSpreadRpm);
  const revJitter = num(m.revJitterRpm);
  const withLabel = (value, label) => (label ? `${value} · ${label}` : value);
  const magnet = diag.magnetKe != null ? withLabel(`${diag.magnetKe.toFixed(1)} mV/k`, diag.magnetLabel) : "";
  const res = diag.internalResMohm != null ? withLabel(`${diag.internalResMohm} mΩ`, diag.resLabel) : "";
  const power = diag.peakPowerW != null
    ? withLabel(`${diag.peakPowerW.toFixed(2)}W`, diag.efficiencyPct != null ? `效率 ${diag.efficiencyPct.toFixed(0)}%` : "")
    : "";
  const ctRows = [
    { key: "magnet", label: "磁通系数", tone: "gold", value: magnet || "—", active: Boolean(magnet), unloadedStage: true },
    { key: "res", label: "动态内阻", tone: "", value: res || "—", active: Boolean(res), unloadedStage: true },
    { key: "power", label: "爆发轴功", tone: "cyan", value: power || "—", active: Boolean(power), unloadedStage: false },
  ];
  return {
    scoreCards: [
      { key: "spread", name: "转速差", value: scoreText(diag.rpmSpreadScore), tone: scoreTone(diag.rpmSpreadScore),
        sub: spread != null ? `启停差 ${Math.round(spread)}转` : "自动测 4次启停" },
      { key: "jitter", name: "转速抖", value: scoreText(diag.rpmJitterScore), tone: scoreTone(diag.rpmJitterScore),
        sub: revJitter != null ? `每圈抖 ±${Math.round(revJitter)}转` : "自动测每圈平顺" },
      { key: "conc", name: "同心度", value: scoreText(diag.concentricityScore), tone: scoreTone(diag.concentricityScore),
        sub: diag.concentricityKey !== "unknown" ? diag.concentricityDetail : "自动测震动滑行" },
    ],
    ctRows,
    hasCt: ctRows.some((row) => row.active),
  };
}

function decorateMotor(motor, interval, openId, selectedCategory = null) {
  const clean = store.cleanStatus(motor, interval);
  const isDue = clean.key === "due";
  const diag = analytics.diagnoseMotor(motor, isDue);
  const resolvedActivationDate = String(motor.activationDate || motor.breakInDate || "").trim();
  const age = analytics.formatMotorAge(resolvedActivationDate);
  const appearance = motorAppearance(motor.category, motor.motorYear);
  const midTq = torque(motor);
  const hvyTq = heavyTorque(motor);
  const history = (motor.calibrations || []).slice().sort((a, b) => String(b.at).localeCompare(String(a.at)));

  const hasCurrent = motor.current != null && motor.current !== "" && Number.isFinite(Number(motor.current));
  const hasLoadedCurrent = motor.loadedCurrent != null && motor.loadedCurrent !== "" && Number.isFinite(Number(motor.loadedCurrent));
  const currentShortText = hasCurrent ? Number(motor.current).toFixed(2) : "—";
  const loadedCurrentShortText = hasLoadedCurrent ? Number(motor.loadedCurrent).toFixed(2) : "";
  const currentPairText = hasLoadedCurrent
    ? `${hasCurrent ? Number(motor.current).toFixed(2) : "—"}/${loadedCurrentShortText}A`
    : (hasCurrent ? `${currentShortText}A` : "—");

  const torqueBadgeText = midTq != null ? `${Math.round(midTq)}%` : "—";
  const capsuleTagText = appearance.motorYearLabel || (selectedCategory === null && motor.category ? appearance.motorCategoryLabel : "");

  let capsuleCornerText = "";
  let capsuleCornerIsMono = true;
  if (motor.vibrationG != null && Number.isFinite(Number(motor.vibrationG))) {
    capsuleCornerText = `${Number(motor.vibrationG).toFixed(2)}g`;
  } else if (motor.nickname) {
    const nick = String(motor.nickname).trim();
    capsuleCornerText = nick.length > 5 ? nick.slice(0, 4) + "…" : nick;
    capsuleCornerIsMono = false;
  } else if (age.shortText && age.shortText !== "新启用") {
    capsuleCornerText = age.shortText;
  }

  return {
    ...motor,
    ...appearance,
    ...diag,
    ...examView(motor, diag),
    activationDate: resolvedActivationDate,
    tempMarked: Boolean(motor.tempMarked),
    idText: String(motor.id),
    cleanKey: clean.key,
    cleanLabel: clean.label,
    ageFullText: age.fullText,
    torque: midTq,
    heavyTorque: hvyTq,
    torqueBadgeText,
    heavyTorqueBadgeText: hvyTq != null ? `${Math.round(hvyTq)}%` : "—",
    torqueText: midTq == null ? "—" : midTq.toFixed(1),
    heavyTorqueText: hvyTq == null ? "—" : hvyTq.toFixed(1),
    unloadedText: displayNumber(motor.unloadedRpm),
    unloadedPeakText: motor.unloadedPeakRpm != null ? displayNumber(motor.unloadedPeakRpm) : "",
    loadedText: displayNumber(motor.loadedRpm),
    loadedPeakText: motor.loadedPeakRpm != null ? displayNumber(motor.loadedPeakRpm) : "",
    heavyText: displayNumber(motor.heavyRpm),
    heavyPeakText: motor.heavyPeakRpm != null ? displayNumber(motor.heavyPeakRpm) : "",
    currentText: displayNumber(motor.current, 2),
    peakCurrentText: motor.peakCurrent != null ? Number(motor.peakCurrent).toFixed(2) : "",
    loadedCurrentText: displayNumber(motor.loadedCurrent, 2),
    loadedPeakCurrentText: motor.loadedPeakCurrent != null ? Number(motor.loadedPeakCurrent).toFixed(2) : "",
    heavyCurrentText: displayNumber(motor.heavyCurrent, 2),
    heavyPeakCurrentText: motor.heavyPeakCurrent != null ? Number(motor.heavyPeakCurrent).toFixed(2) : "",
    hasLoadedCurrent,
    currentShortText,
    loadedCurrentShortText,
    currentPairText,
    capsuleTagText,
    capsuleCornerText,
    capsuleCornerIsMono,
    voltageText: motor.testVoltage != null ? Number(motor.testVoltage).toFixed(2) : "",
    coastText: motor.coastSeconds != null ? Number(motor.coastSeconds).toFixed(2) : "",
    vibrationText: motor.vibrationG != null ? Number(motor.vibrationG).toFixed(2) : "",
    unlRpmStabilityText: fmtRpmStability(motor.unloadedRpm, motor.jitterRpm),
    midRpmStabilityText: fmtRpmStability(motor.loadedRpm, motor.loadedJitterRpm),
    heavyRpmStabilityText: fmtRpmStability(motor.heavyRpm, motor.heavyJitterRpm),
    unlCurStabilityText: fmtCurStability(motor.current, motor.jitterCurrent),
    midCurStabilityText: fmtCurStability(motor.loadedCurrent, motor.loadedJitterCurrent),
    heavyCurStabilityText: fmtCurStability(motor.heavyCurrent, motor.heavyJitterCurrent),
    historyOpen: motor.id === openId,
    calibrations: history.map((record, index) => {
      const recDiag = analytics.diagnoseMotor(record, false);
      const rDiag = [
        recDiag.concentricityScore != null ? `同心 ${recDiag.concentricityScore}分` : "",
        recDiag.magnetKe != null ? `磁力 ${recDiag.magnetKe.toFixed(1)}` : "",
        recDiag.internalResMohm != null ? `内阻 ${recDiag.internalResMohm}mΩ` : "",
        record.driftRpm != null ? `12s ${record.driftRpm >= 0 ? "+" : ""}${Math.round(record.driftRpm)}转` : "",
      ].filter(Boolean);
      return {
        ...record,
        isLatest: index === 0,
        dateText: record.at ? String(record.at).slice(0, 10) : "日期未知",
        voltageText: record.testVoltage != null ? Number(record.testVoltage).toFixed(2) : "",
        unloadedText: displayNumber(record.unloadedRpm),
        loadedText: displayNumber(record.loadedRpm),
        heavyText: displayNumber(record.heavyRpm),
        currentText: displayNumber(record.current, 2),
        loadedCurrentText: displayNumber(record.loadedCurrent, 2),
        diagLine: rDiag.join("　·　"),
      };
    }),
  };
}

function fmtRpmStability(med, jit) {
  if (jit == null) return "—";
  if (med != null && med > 0) {
    const pct = Math.max(0, 100 - (jit / med) * 100).toFixed(1);
    return `${pct}% (±${Math.round(jit)})`;
  }
  return `±${Math.round(jit)}`;
}

function fmtCurStability(med, jit) {
  if (jit == null) return "—";
  if (med != null && med > 0.05) {
    const pct = Math.max(0, 100 - (jit / med) * 100).toFixed(1);
    return `${pct}% (±${Number(jit).toFixed(2)}A)`;
  }
  return `±${Number(jit).toFixed(2)}A`;
}

function fmtSignedMetric(val, digits = 0, unit = "") {
  if (val == null || !Number.isFinite(Number(val))) return "—";
  const n = Number(val);
  const sign = n > 0 ? "+" : "";
  return `${sign}${digits > 0 ? n.toFixed(digits) : Math.round(n)}${unit}`;
}

function buildFormPreview(form = {}, diag = analytics.diagnoseMotor(form, false)) {
  const num = (v) => (v === "" || v == null || !Number.isFinite(Number(v)) ? null : Number(v));
  const amps = (v) => (v != null ? `${v.toFixed(2)}A` : "—");
  const peak = (v) => (v != null ? displayNumber(v) : "—");
  const unl = num(form.unloadedRpm);
  const mid = num(form.loadedRpm);
  const hvy = num(form.heavyRpm);
  const cur = num(form.current);
  const midCur = num(form.loadedCurrent);
  const hvyCur = num(form.heavyCurrent);
  const midTq = analytics.torqueRatio(mid, unl);
  const hvyTq = analytics.torqueRatio(hvy, unl);
  const coast = num(form.coastSeconds);

  return {
    ...examView(form, diag),
    unloadedText: displayNumber(unl),
    unloadedPeakText: peak(num(form.unloadedPeakRpm)),
    unlRpmStabilityText: fmtRpmStability(unl, num(form.jitterRpm)),
    unlRpmDriftText: fmtSignedMetric(num(form.driftRpm), 0, " RPM"),
    unlCurText: amps(cur),
    unlCurPeakText: amps(num(form.peakCurrent)),
    unlCurStabilityText: fmtCurStability(cur, num(form.jitterCurrent)),
    unlCurDriftText: fmtSignedMetric(num(form.driftCurrent), 2, "A"),
    coastText: coast != null ? `${coast.toFixed(2)}s` : "—",
    loadedText: displayNumber(mid),
    loadedPeakText: peak(num(form.loadedPeakRpm)),
    midRpmStabilityText: fmtRpmStability(mid, num(form.loadedJitterRpm)),
    loadedCurText: amps(midCur),
    loadedCurPeakText: amps(num(form.loadedPeakCurrent)),
    midCurStabilityText: fmtCurStability(midCur, num(form.loadedJitterCurrent)),
    heavyText: displayNumber(hvy),
    heavyPeakText: peak(num(form.heavyPeakRpm)),
    heavyRpmStabilityText: fmtRpmStability(hvy, num(form.heavyJitterRpm)),
    heavyCurText: amps(hvyCur),
    heavyCurPeakText: amps(num(form.heavyPeakCurrent)),
    heavyCurStabilityText: fmtCurStability(hvyCur, num(form.heavyJitterCurrent)),
    midRatioText: midTq != null ? `${midTq.toFixed(1)}%` : "—%",
    heavyRatioText: hvyTq != null ? `${hvyTq.toFixed(1)}%` : "—%",
    midRatioShortText: midTq != null ? `${Math.round(midTq)}%` : "—",
    heavyRatioShortText: hvyTq != null ? `${Math.round(hvyTq)}%` : "—",
  };
}

// Derived form data in one place (used on open, input, BLE updates and save-and-next).
function formDerived(form) {
  const diag = analytics.diagnoseMotor(form, false);
  return {
    formAgeText: analytics.formatMotorAge(form.activationDate).shortText || "未设",
    formPreview: buildFormPreview(form, diag),
    formDiag: diag,
  };
}

function guidedButtonLabel(phase, dynoRunning, dynoView = "unloaded") {
  if (dynoRunning) return "■ 停止测试";
  if (dynoView === "loaded") {
    return phase === "done" ? "↻ 重测带载扭力 (6秒)" : "▶ 开始测带载扭力 (6秒)";
  }
  if (dynoView === "summary") {
    return "↻ 重新体检";
  }
  if (phase === "ready_loaded" || phase === "done") return "● 已推至负载档 → 测扭力 (6秒)";
  return "▶ 开始空载体检（约10秒）";
}

// Fresh dyno session UI (new motor, recalibration, save-and-next, clear & retest).
function dynoSessionDefaults(dynoRunning = false) {
  return {
    dynoPhase: "idle",
    dynoView: "unloaded",
    dynoScopeTab: "unloaded",
    dynoTimerText: `0.0 / ${UNLOADED_WINDOW_SEC.toFixed(1)}s`,
    dynoStageTag: "就绪 · 可拨轴验光",
    dynoLiveRpmText: "0",
    dynoLiveCurrentText: "0.00",
    dynoGuidedButtonText: guidedButtonLabel("idle", dynoRunning, "unloaded"),
    unloadedTraceCount: 0,
    loadedTraceCount: 0,
    techDetailOpen: false,
  };
}

function emptyForm(category = "小红", motorYear = "") {
  return {
    category,
    motorYear,
    nickname: "",
    ...motorFields.blankMeasurements(),
    activationDate: analytics.todayDateString(),
    uses: "0",
    notes: "",
  };
}

Page({
  data: {
    activeUserId: null,
    motors: [],
    visibleMotors: [],
    categoryFolders: [],
    selectedCategory: null,
    selectedCategoryLabel: "",
    showCategoryFolders: false,
    displayTotalCount: 0,
    displayDueCount: 0,
    displayMarkedCount: 0,
    matchingTotalCount: 0,
    totalCount: 0,
    dueCount: 0,
    markedCount: 0,
    cleanInterval: 10,
    searchText: "",
    statusFilter: "all",
    categoryOptions: CATEGORY_OPTIONS,
    categoryPills: CATEGORY_PILLS,
    yearOptions: YEAR_OPTIONS["小红"],
    quickYearPills: QUICK_YEARS["小红"],
    isQuickYear: false,
    categoryIndex: 1,
    yearIndex: 0,
    sortMode: "id-asc",
    currentSortShort: "编号↑",
    sortOptions: SORT_OPTIONS,
    sortVisible: false,
    detailVisible: false,
    detailId: null,
    detailMotor: null,
    detailTechOpen: false,
    formVisible: false,
    editingId: null,
    formIdText: "",
    nextBatchIdText: "",
    form: emptyForm(),
    formExtraOpen: false,
    manualEditOpen: false,
    sliderResetReminder: false,
    ...formDerived(emptyForm()),
    historyOpenId: null,
    // Finder state
    finderVisible: false,
    finderPanelOpen: false,
    finderInputFocused: false,
    finderPresets: FINDER_PRESETS,
    finderChips: [],
    finderDismissed: [],
    finder: {
      query: "",
      notes: "",
      preset: "all",
      unloadedRpm: "",
      loadedRpm: "",
      category: "",
      motorYear: "",
      highConcOnly: false,
      excludeBad: false,
    },
    finderCategoryIndex: 0,
    finderYearIndex: 0,
    finderYearOptions: YEAR_OPTIONS[""],
    currentOptions: [
      { value: "any", label: "不限" },
      { value: "0.65", label: "< 0.65 A" },
      { value: "0.75", label: "< 0.75 A" },
    ],
    torqueOptions: [
      { value: "any", label: "不限" },
      { value: "high", label: "扭力偏高" },
      { value: "low", label: "扭力偏低" },
    ],
    currentIndex: 0,
    torqueIndex: 0,
    finderError: "",
    finderFallbackHint: "",
    finderResults: [],
    // BLE Dyno state (dynoPhase: idle | ready_loaded | done; dynoView: unloaded | loaded | summary)
    dynoConnected: false,
    dynoBusy: false,
    dynoRunning: false,
    ...dynoSessionDefaults(),
  },

  onShow() {
    try { store.migrateMotorLoadedCurrents(); }
    catch (error) { wx.showToast({ title: "备注电流迁移未完成，请重试", icon: "none" }); }
    const user = store.getCurrentUser();
    if (this.data.activeUserId && this.data.activeUserId !== user.id) {
      this._capsuleLongPressId = null;
      this.setData({
        activeUserId: user.id, formVisible: false, finderVisible: false, sortVisible: false,
        detailVisible: false, detailId: null, detailMotor: null, historyOpenId: null,
        selectedCategory: null, searchText: "", statusFilter: "all", finderResults: [],
      }, () => this.refresh());
      return;
    }
    this.setData({ activeUserId: user.id }, () => this.refresh());
  },

  onHide() {},

  onUnload() {
    if (this._dyno) {
      this._dyno.disconnect();
      this._dyno = null;
    }
  },

  onPullDownRefresh() { this.refresh(); wx.stopPullDownRefresh(); },

  refresh(chartId) {
    const state = store.getMotorState();
    const categoryOf = (motor) => String(motor.category || "").trim();
    const categoryToneOf = (cat) => (cat === "小红" ? "hd" : cat === "大红" ? "md" : cat === "黄银" ? "ys" : "none");

    const allCategories = new Set(state.motors.map(categoryOf));
    const effectiveCategory = this.data.selectedCategory !== null && allCategories.has(this.data.selectedCategory)
      ? this.data.selectedCategory
      : null;

    const decorated = sortMotors(
      state.motors.map((motor) => decorateMotor(motor, state.cleanInterval, this.data.historyOpenId, effectiveCategory)),
      this.data.sortMode
    );
    const dueCount = decorated.filter((motor) => motor.cleanKey === "due").length;
    const markedCount = decorated.filter((motor) => motor.tempMarked).length;

    const query = this.data.searchText.trim().toLowerCase();
    const matching = decorated.filter((motor) => {
      const statusMatch = this.data.statusFilter === "all"
        || (this.data.statusFilter === "due" && motor.cleanKey === "due")
        || (this.data.statusFilter === "marked" && motor.tempMarked);
      const searchMatch = matchesMotorQuery(motor, query);
      return statusMatch && searchMatch;
    });

    const groups = new Map();
    decorated.forEach((motor) => {
      const category = categoryOf(motor);
      if (!groups.has(category)) {
        groups.set(category, {
          category,
          label: category || "未分类",
          tone: categoryToneOf(category),
          totalCount: 0,
          dueCount: 0,
          markedCount: 0,
          matchingCount: 0,
        });
      }
      const group = groups.get(category);
      group.totalCount += 1;
      if (motor.cleanKey === "due") group.dueCount += 1;
      if (motor.tempMarked) group.markedCount += 1;
    });
    matching.forEach((motor) => { groups.get(categoryOf(motor)).matchingCount += 1; });

    const order = ["小红", "大红", "黄银", ""];
    const categoryFolders = Array.from(groups.values()).filter((group) => group.matchingCount > 0).sort((a, b) => {
      const rank = (category) => order.includes(category) ? order.indexOf(category) : order.length;
      return rank(a.category) - rank(b.category) || a.label.localeCompare(b.label, "zh-CN");
    });

    const selectedCategory = effectiveCategory !== null && groups.has(effectiveCategory) ? effectiveCategory : null;
    const activeGroup = groups.get(selectedCategory);
    const visible = selectedCategory === null ? matching : matching.filter((motor) => categoryOf(motor) === selectedCategory);

    const sortOpt = SORT_OPTIONS.find((item) => item.value === this.data.sortMode) || SORT_OPTIONS[0];
    const nextDetailMotor = this.data.detailId != null
      ? (decorated.find((item) => item.id === this.data.detailId) || null)
      : null;
    const nextDetailVisible = Boolean(this.data.detailVisible && nextDetailMotor);

    this.setData({
      motors: decorated,
      visibleMotors: visible,
      categoryFolders,
      selectedCategory,
      selectedCategoryLabel: activeGroup ? activeGroup.label : "",
      showCategoryFolders: false,
      displayTotalCount: activeGroup ? activeGroup.totalCount : decorated.length,
      displayDueCount: activeGroup ? activeGroup.dueCount : dueCount,
      displayMarkedCount: activeGroup ? activeGroup.markedCount : markedCount,
      matchingTotalCount: matching.length,
      totalCount: decorated.length,
      dueCount,
      markedCount,
      cleanInterval: state.cleanInterval,
      currentSortShort: sortOpt.shortLabel,
      detailVisible: nextDetailVisible,
      detailId: nextDetailVisible ? nextDetailMotor.id : null,
      detailMotor: nextDetailMotor,
    }, () => {
      const openChart = chartId === undefined ? this.data.historyOpenId : chartId;
      if (openChart != null && this.data.detailVisible) this.drawHistoryChart(openChart);
    });
  },

  openCategory(event) {
    const category = String(event.currentTarget.dataset.category == null ? "" : event.currentTarget.dataset.category);
    if (!this.data.categoryFolders.some((folder) => folder.category === category)) return;
    const nextCategory = this.data.selectedCategory === category ? null : category;
    this.setData({ selectedCategory: nextCategory, historyOpenId: null }, () => this.refresh());
    wx.pageScrollTo({ scrollTop: 0, duration: 180 });
  },

  showCategories() {
    this.setData({ selectedCategory: null, historyOpenId: null }, () => this.refresh());
    wx.pageScrollTo({ scrollTop: 0, duration: 180 });
  },

  persist(motors, nextId, chartId) {
    const state = store.getMotorState();
    state.motors = motors;
    if (nextId != null) state.nextId = nextId;
    store.saveMotorState(state);
    this.refresh(chartId);
  },

  onSearch(event) {
    this.setData({ searchText: event.detail.value });
    this.refresh();
  },

  setFilter(event) {
    const filter = event.currentTarget.dataset.filter;
    if (filter !== "all" && filter !== "due" && filter !== "marked") return;
    this.setData({ statusFilter: filter === this.data.statusFilter && filter !== "all" ? "all" : filter, searchText: "" });
    this.refresh();
  },

  toggleDue() {
    this.setData({ statusFilter: this.data.statusFilter === "due" ? "all" : "due" });
    this.refresh();
  },

  toggleMarkedFilter() {
    this.setData({ statusFilter: this.data.statusFilter === "marked" ? "all" : "marked" });
    this.refresh();
  },

  selectFormCategory(event) {
    const category = String(event.currentTarget.dataset.category || "");
    this.applyFormCategory(category, "");
  },

  onCategoryChange(event) {
    const categoryIndex = Number(event.detail.value);
    const option = this.data.categoryOptions[categoryIndex];
    this.applyFormCategory(option ? option.value : "", "");
  },

  applyFormCategory(category, motorYear = "") {
    const categoryIndex = Math.max(0, CATEGORY_OPTIONS.findIndex((option) => option.value === category));
    const yearOptions = YEAR_OPTIONS[category] || [""];
    const quickYearPills = QUICK_YEARS[category] || [];
    const yearIndex = Math.max(0, yearOptions.indexOf(motorYear));
    this.setData({
      categoryIndex,
      yearOptions,
      quickYearPills,
      isQuickYear: quickYearPills.includes(motorYear),
      yearIndex,
      "form.category": category,
      "form.motorYear": motorYear,
    }, () => this.syncFormDerived());
  },

  selectFormYear(event) {
    const year = String(event.currentTarget.dataset.year || "");
    const nextYear = this.data.form.motorYear === year ? "" : year;
    const yearIndex = Math.max(0, this.data.yearOptions.indexOf(nextYear));
    this.setData({
      yearIndex,
      isQuickYear: this.data.quickYearPills.includes(nextYear),
      "form.motorYear": nextYear,
    });
  },

  onYearChange(event) {
    const yearIndex = Number(event.detail.value);
    const motorYear = this.data.yearOptions[yearIndex] || "";
    this.setData({
      yearIndex,
      isQuickYear: this.data.quickYearPills.includes(motorYear),
      "form.motorYear": motorYear,
    });
  },

  toggleFormExtra() {
    this.setData({ formExtraOpen: !this.data.formExtraOpen });
  },

  toggleTechDetail() {
    const techDetailOpen = !this.data.techDetailOpen;
    this.setData({ techDetailOpen }, () => {
      if (techDetailOpen) this.drawLiveDynoChart();
    });
  },

  toggleDetailTech() {
    this.setData({ detailTechOpen: !this.data.detailTechOpen });
  },

  toggleManualEdit() {
    this.setData({ manualEditOpen: !this.data.manualEditOpen });
  },

  openSortPicker() { this.setData({ sortVisible: true }); },
  closeSortPicker() { this.setData({ sortVisible: false }); },

  chooseSort(event) {
    const mode = event.currentTarget.dataset.mode;
    if (!SORT_OPTIONS.some((option) => option.value === mode)) return;
    this.setData({ sortMode: mode, sortVisible: false }, () => this.refresh());
  },

  openMotorDetail(event) {
    const id = Number(event.currentTarget.dataset.id);
    if (this._capsuleLongPressId === id) {
      this._capsuleLongPressId = null;
      return;
    }
    const motor = store.getMotorState().motors.find((item) => item.id === id);
    if (!motor) return;
    this.setData({
      detailVisible: true,
      detailId: id,
      detailTechOpen: false,
      historyOpenId: null,
    }, () => this.refresh());
  },

  closeMotorDetail() {
    this.setData({
      detailVisible: false,
      detailId: null,
      detailMotor: null,
      detailTechOpen: false,
      historyOpenId: null,
    });
  },

  stepDetailMotor(event) {
    const step = Number(event.currentTarget.dataset.step) || 1;
    const list = this.data.visibleMotors || [];
    if (list.length < 2 || this.data.detailId == null) return;
    const idx = list.findIndex((item) => item.id === this.data.detailId);
    if (idx < 0) return;
    const next = list[(idx + step + list.length) % list.length];
    this.setData({ detailId: next.id, historyOpenId: null }, () => this.refresh());
  },

  // Per-form BLE trace buffers (not page data: they are large and only feed the chart/analytics).
  initFormTraces() {
    this._unloadedTrace = [];
    this._loadedTrace = [];
    this._glitches = [];
    this._liveRunId = null;
    this._ranLoadedInSession = false;
  },

  syncFormDerived(nextForm) {
    this.setData(formDerived(nextForm || this.data.form));
  },

  // Open the measurement sheet for a fresh or existing form.
  showForm(form, extra) {
    this.initFormTraces();
    const yearOptions = YEAR_OPTIONS[form.category] || [""];
    const quickYearPills = QUICK_YEARS[form.category] || [];
    this.setData({
      detailVisible: false,
      formVisible: true,
      manualEditOpen: false,
      sliderResetReminder: false,
      categoryIndex: Math.max(0, CATEGORY_OPTIONS.findIndex((option) => option.value === form.category)),
      yearOptions,
      quickYearPills,
      isQuickYear: quickYearPills.includes(form.motorYear),
      yearIndex: Math.max(0, yearOptions.indexOf(form.motorYear)),
      ...dynoSessionDefaults(this.data.dynoRunning),
      form,
      ...formDerived(form),
      ...extra,
    }, () => {
      this.tryAutoReconnectDyno();
      if (this.data.dynoConnected) this.drawLiveDynoChart();
    });
  },

  openCreate() {
    const state = store.getMotorState();
    const id = nextMotorId(state);
    const category = this.data.selectedCategory === null ? "小红" : this.data.selectedCategory;
    this.showForm(emptyForm(category, ""), {
      editingId: null,
      formIdText: String(id),
      nextBatchIdText: String(id + 1),
      formExtraOpen: false,
    });
  },

  openEdit(event) {
    const id = Number(event.currentTarget.dataset.id);
    const motor = store.getMotorState().motors.find((item) => item.id === id);
    if (!motor) return;
    const form = {
      category: motor.category || "",
      motorYear: motor.motorYear || "",
      nickname: motor.nickname || "",
      ...motorFields.measurementsToForm(motor),
      activationDate: String(motor.activationDate || motor.breakInDate || "").trim(),
      uses: String(motor.uses || 0),
      notes: motor.notes || "",
    };
    this.showForm(form, {
      editingId: id,
      formIdText: String(id),
      formExtraOpen: Boolean(form.nickname || form.notes),
    });
  },

  onFormInput(event) {
    const field = event.currentTarget.dataset.field;
    const value = event.detail.value;
    this.setData({ ["form." + field]: value }, () => this.syncFormDerived());
  },

  onDateChange(event) {
    const field = event.currentTarget.dataset.field;
    const value = event.detail.value;
    this.setData({ ["form." + field]: value }, () => this.syncFormDerived());
  },

  closeForm() {
    if (this.data.dynoRunning) this.stopDynoRun();
    this.setData({ formVisible: false });
  },

  stopTap() {},

  saveMotorAndNext() {
    this.commitMotor(true);
  },

  saveMotor() {
    this.commitMotor(false);
  },

  commitMotor(keepOpenForNext = false) {
    const state = store.getMotorState();
    const form = this.data.form;
    const { values, invalid } = motorFields.parseMeasurements(form);
    if (invalid) {
      return wx.showToast({ title: "测速数据需为有效非负数值", icon: "none" });
    }
    if (!this.data.editingId && (values.unloadedRpm == null || values.current == null)) {
      return wx.showToast({ title: "新增马达需填写空载转速和空载电流", icon: "none" });
    }

    const coreKeys = new Set(["unloadedRpm", "loadedRpm", "current", "loadedCurrent"]);
    const optionalKeys = motorFields.ALL_FIELDS.filter((key) => !coreKeys.has(key));
    const telemetryExtras = {};
    for (const key of optionalKeys) {
      if (values[key] != null) telemetryExtras[key] = values[key];
    }

    const next = {
      category: String(form.category || "").trim(),
      motorYear: String(form.motorYear || "").trim(),
      nickname: String(form.nickname || "").trim(),
      unloadedRpm: values.unloadedRpm,
      loadedRpm: values.loadedRpm,
      current: values.current,
      loadedCurrent: values.loadedCurrent,
      activationDate: form.activationDate || "",
      uses: Math.max(0, Math.floor(Number(form.uses) || 0)),
      notes: String(form.notes || "").trim(),
      ...telemetryExtras,
    };

    const hasReading = [next.unloadedRpm, next.loadedRpm, next.heavyRpm, next.current, next.loadedCurrent].some((v) => v != null);

    if (this.data.editingId) {
      const motors = state.motors.map((motor) => {
        if (motor.id !== this.data.editingId) return motor;
        const calibrations = (motor.calibrations || []).slice();
        if (hasReading) {
          const readings = calibrations.filter((item) => !item.excluded && item.unloadedRpm != null).slice(-5).map((item) => item.unloadedRpm);
          const baseline = analytics.median(readings);
          const outlier = next.unloadedRpm != null && readings.length >= 3 && baseline > 0 && Math.abs(next.unloadedRpm - baseline) > Math.max(2500, baseline * 0.1);
          calibrations.push({
            id: Date.now(),
            at: new Date().toISOString(),
            unloadedRpm: next.unloadedRpm,
            loadedRpm: next.loadedRpm,
            current: next.current,
            loadedCurrent: next.loadedCurrent,
            ...telemetryExtras,
            notes: "重新标定",
            suspectedOutlier: outlier,
            excluded: outlier,
            outlierReason: outlier ? "与近期中位数偏差较大，请复测确认。" : "",
          });
        }
        const updated = { ...motor, ...next, lastCleanedAtUses: Math.min(motor.lastCleanedAtUses || 0, next.uses), calibrations };
        for (const key of optionalKeys) {
          if (values[key] == null) delete updated[key];
        }
        return updated;
      });
      this.persist(motors);
    } else {
      const id = nextMotorId(state);
      const newMotor = {
        id,
        ...next,
        customAttributes: [],
        lastCleanedAtUses: 0,
        needsCleaning: false,
        calibrations: [],
      };
      if (hasReading) {
        newMotor.calibrations = [{
          id: Date.now(),
          at: new Date().toISOString(),
          unloadedRpm: next.unloadedRpm,
          loadedRpm: next.loadedRpm,
          current: next.current,
          loadedCurrent: next.loadedCurrent,
          ...telemetryExtras,
          notes: "初始测速",
          suspectedOutlier: false,
          excluded: false,
        }];
      }
      const nextMotors = state.motors.concat(newMotor);
      const nextId = id + 1;
      this.persist(nextMotors, Math.max(state.nextId, nextId));

      if (keepOpenForNext) {
        const hadLoaded = Boolean(this._ranLoadedInSession || next.loadedRpm != null || next.heavyRpm != null);
        this.initFormTraces();
        const afterNextId = nextId + 1;
        const freshForm = emptyForm(next.category, next.motorYear);
        freshForm.testVoltage = form.testVoltage || "";
        this.setData({
          editingId: null,
          formIdText: String(nextId),
          nextBatchIdText: String(afterNextId),
          selectedCategory: next.category,
          sliderResetReminder: hadLoaded && this.data.dynoConnected,
          ...dynoSessionDefaults(false),
          form: freshForm,
          ...formDerived(freshForm),
        }, () => {
          this.refresh(null);
          if (this.data.dynoConnected) this.drawLiveDynoChart();
        });
        wx.showToast({ title: `#${id} 已存，请放 #${nextId}`, icon: "success" });
        return;
      }
    }

    this.setData({
      formVisible: false,
      editingId: null,
      detailVisible: false,
      detailId: null,
      detailMotor: null,
      selectedCategory: next.category,
      historyOpenId: null,
      searchText: "",
      statusFilter: "all",
    }, () => this.refresh(null));
    wx.pageScrollTo({ scrollTop: 0, duration: 180 });
    wx.showToast({ title: "档案已保存", icon: "success" });
  },

  toggleTempMark(event) {
    const id = Number(event.currentTarget.dataset.id);
    this.setTempMarkById(id);
  },

  setTempMarkById(id) {
    const state = store.getMotorState();
    const motor = state.motors.find((item) => item.id === id);
    if (!motor) return;
    const nextMarked = !motor.tempMarked;
    this.persist(state.motors.map((item) => (item.id === id ? { ...item, tempMarked: nextMarked } : item)));
    wx.showToast({ title: nextMarked ? "已添加临时标记" : "已取消临时标记", icon: "none" });
  },

  markClean(event) {
    const id = Number(event.currentTarget.dataset.id);
    this.markCleanById(id, false);
  },

  openStatusPicker(event) {
    const id = Number(event.currentTarget.dataset.id);
    const state = store.getMotorState();
    const motor = state.motors.find((item) => item.id === id);
    if (!motor) return;
    const applyStatus = (tapIndex) => {
      const needsCleaning = Number(tapIndex) === 0;
      const latest = store.getMotorState();
      this.persist(latest.motors.map((item) => item.id !== id ? item : {
        ...item,
        needsCleaning,
        lastCleanedAtUses: needsCleaning ? item.lastCleanedAtUses : item.uses,
      }));
      wx.showToast({ title: needsCleaning ? "已标记待清洗" : "已标记状态良好", icon: "success" });
    };
    if (typeof wx.showActionSheet === "function") {
      wx.showActionSheet({ itemList: ["待清洗", "状态良好"], success: (result) => applyStatus(result.tapIndex) });
      return;
    }
    wx.showModal({
      title: "修改马达状态",
      content: "确定将编号 " + id + " 标记为待清洗吗？取消则保持当前状态。",
      confirmText: "待清洗",
      cancelText: "状态良好",
      success: (result) => applyStatus(result.confirm ? 0 : 1),
    });
  },

  onCapsuleTouchStart() {
    this._capsuleLongPressId = null;
  },

  onCapsuleLongPress(event) {
    const id = Number(event.currentTarget.dataset.id);
    const state = store.getMotorState();
    const motor = state.motors.find((item) => item.id === id);
    if (!motor) return;
    this._capsuleLongPressId = id;
    if (typeof wx.vibrateShort === "function") wx.vibrateShort({ type: "light" });

    const isDue = store.cleanStatus(motor, state.cleanInterval).key === "due";
    const markLabel = motor.tempMarked ? "取消临时标记" : "临时标记";
    const cleanLabel = isDue ? "标记已清洗" : "标记待清洗";
    const itemList = [markLabel, cleanLabel, "删除马达"];

    const handleChoice = (tapIndex) => {
      const latestState = store.getMotorState();
      const target = latestState.motors.find((item) => item.id === id);
      if (!target) return;
      if (tapIndex === 0) {
        this.setTempMarkById(id);
        return;
      }
      if (tapIndex === 1) {
        const latestDue = store.cleanStatus(target, latestState.cleanInterval).key === "due";
        const needsCleaning = !latestDue;
        this.persist(latestState.motors.map((item) => (item.id === id ? {
          ...item,
          needsCleaning,
          lastCleanedAtUses: needsCleaning ? item.lastCleanedAtUses : item.uses,
        } : item)));
        wx.showToast({ title: needsCleaning ? "已标记待清洗" : "已标记已清洗", icon: "success" });
        return;
      }
      if (tapIndex === 2) {
        this.deleteMotorById(id);
      }
    };

    if (typeof wx.showActionSheet === "function") {
      wx.showActionSheet({
        itemList,
        success: (res) => handleChoice(Number(res.tapIndex)),
      });
    }
  },

  markCleanById(id) {
    const state = store.getMotorState();
    const motor = state.motors.find((item) => item.id === id);
    if (!motor) return;
    this.persist(state.motors.map((item) => item.id === id ? { ...item, lastCleanedAtUses: item.uses, needsCleaning: false } : item));
    wx.showToast({ title: "已更新清洗周期", icon: "success" });
  },

  deleteMotor(event) {
    const id = Number((event && event.currentTarget && event.currentTarget.dataset.id) || this.data.editingId || this.data.detailId);
    this.deleteMotorById(id);
  },

  deleteMotorById(id) {
    const userId = store.getCurrentUser().id;
    if (!store.getMotorState().motors.some((motor) => motor.id === id)) return;
    wx.showModal({
      title: "删除马达档案",
      content: "确定删除编号 " + id + " 的马达及全部标定记录吗？删除后无法恢复。",
      confirmColor: "#e58f84",
      success: (result) => {
        if (!result.confirm) return;
        if (store.getCurrentUser().id !== userId) return;
        const state = store.getMotorState();
        const isCurrentDetail = this.data.detailId === id;
        this.setData({
          formVisible: false,
          detailVisible: isCurrentDetail ? false : this.data.detailVisible,
          detailId: isCurrentDetail ? null : this.data.detailId,
          detailMotor: isCurrentDetail ? null : this.data.detailMotor,
          historyOpenId: this.data.historyOpenId === id ? null : this.data.historyOpenId,
        });
        this.persist(state.motors.filter((motor) => motor.id !== id));
        wx.showToast({ title: "已删除编号 " + id, icon: "none" });
      },
    });
  },

  toggleHistory(event) {
    const id = Number(event.currentTarget.dataset.id);
    const nextId = this.data.historyOpenId === id ? null : id;
    this.setData({ historyOpenId: nextId }, () => this.refresh(nextId));
  },

  toggleCalibration(event) {
    const motorId = Number(event.currentTarget.dataset.motorId);
    const calibrationId = Number(event.currentTarget.dataset.calibrationId);
    const state = store.getMotorState();
    const motors = state.motors.map((motor) => motor.id !== motorId ? motor : {
      ...motor,
      calibrations: (motor.calibrations || []).map((record) => record.id === calibrationId ? { ...record, excluded: !record.excluded } : record),
    });
    this.persist(motors, null, motorId);
  },

  removeLatestCalibration(event) {
    const motorId = Number(event.currentTarget.dataset.motorId);
    const state = store.getMotorState();
    const motor = state.motors.find((item) => item.id === motorId);
    if (!motor || !Array.isArray(motor.calibrations) || !motor.calibrations.length) return;
    const latestIndex = motor.calibrations.reduce((selected, record, index, records) => {
      const selectedAt = String(records[selected] && records[selected].at || "");
      return String(record && record.at || "").localeCompare(selectedAt) > 0 ? index : selected;
    }, 0);
    this.persist(state.motors.map((item) => item.id !== motorId ? item : {
      ...item,
      calibrations: item.calibrations.filter((record, index) => index !== latestIndex),
    }), null, motorId);
    wx.showToast({ title: "已剔除最新标定数据", icon: "none" });
  },

  drawHistoryChart(motorId) {
    const motor = this.data.motors.find((item) => item.id === motorId);
    if (!motor) return;
    wx.createSelectorQuery().in(this).select("#motor-history-chart").fields({ node: true, size: true }).exec((result) => {
      const field = result && result[0];
      if (!field || !field.node || !field.width || !field.height) return;
      const canvas = field.node;
      const context = canvas.getContext("2d");
      const pixelRatio = (wx.getWindowInfo ? wx.getWindowInfo().pixelRatio : (wx.getSystemInfoSync && wx.getSystemInfoSync().pixelRatio)) || 1;
      const width = field.width;
      const height = field.height;
      canvas.width = width * pixelRatio;
      canvas.height = height * pixelRatio;
      context.scale(pixelRatio, pixelRatio);
      context.clearRect(0, 0, width, height);
      const left = 43;
      const right = width - 40;
      const top = 22;
      const bottom = height - 28;
      const plotWidth = Math.max(1, right - left);
      const plotHeight = Math.max(1, bottom - top);
      context.font = "10px sans-serif";
      context.textBaseline = "middle";
      context.lineWidth = 1;
      context.fillStyle = "#708186";
      context.textAlign = "left";
      context.fillText("RPM", left, 9);
      context.textAlign = "right";
      context.fillText("A", right, 9);
      for (let tick = 0; tick <= 4; tick += 1) {
        const y = bottom - plotHeight * tick / 4;
        const rpm = 20000 + tick * 5000;
        context.strokeStyle = "rgba(198,221,221,.12)";
        context.beginPath(); context.moveTo(left, y); context.lineTo(right, y); context.stroke();
        context.fillStyle = "#708186";
        context.textAlign = "right";
        context.fillText((rpm / 1000) + "k", left - 6, y);
        context.textAlign = "left";
        context.fillText((tick / 4).toFixed(tick === 0 || tick === 4 ? 0 : 2), right + 6, y);
      }
      const records = motor.calibrations.filter((record) => !record.excluded).slice().sort((a, b) => String(a.at).localeCompare(String(b.at)));
      const xAt = (index) => records.length < 2 ? left + plotWidth / 2 : left + plotWidth * index / (records.length - 1);
      const yRpm = (value) => bottom - Math.max(0, Math.min(1, ((Number(value) || 20000) - 20000) / 20000)) * plotHeight;
      const yCurrent = (value) => bottom - Math.max(0, Math.min(1, Number(value) || 0)) * plotHeight;
      const drawSeries = (fieldName, yFor, color) => {
        const points = records.map((record, index) => ({ x: xAt(index), value: record[fieldName] })).filter((point) => point.value != null && Number.isFinite(Number(point.value)));
        if (!points.length) return;
        context.strokeStyle = color;
        context.fillStyle = color;
        context.lineWidth = 2;
        context.beginPath();
        points.forEach((point, index) => { const y = yFor(point.value); if (index === 0) context.moveTo(point.x, y); else context.lineTo(point.x, y); });
        context.stroke();
        points.forEach((point) => { context.beginPath(); context.arc(point.x, yFor(point.value), 2.5, 0, Math.PI * 2); context.fill(); });
      };
      drawSeries("unloadedRpm", yRpm, "#c2f279");
      drawSeries("loadedRpm", yRpm, "#73d9d0");
      drawSeries("current", yCurrent, "#eeb968");
      const labels = records.length <= 4 ? records.map((_, index) => index) : [0, Math.floor((records.length - 1) / 2), records.length - 1];
      context.fillStyle = "#708186";
      context.textAlign = "center";
      labels.forEach((index) => {
        const record = records[index];
        const date = String(record.at || "").slice(5, 10).replace("-", "/");
        context.fillText(date || "—", xAt(index), height - 11);
      });
      if (!records.length) {
        context.fillStyle = "#708186";
        context.textAlign = "center";
        context.fillText("有效标定记录为空", (left + right) / 2, (top + bottom) / 2);
      }
    });
  },

  // =========================================================================
  // Live Dyno Oscilloscope Canvas (Unified 10.5s Step 1 / 6s Dual-Stage Step 2)
  // =========================================================================
  switchScopeTab(event) {
    const tab = event.currentTarget.dataset.tab === "loaded" ? "loaded" : "unloaded";
    const samples = tab === "unloaded" ? (this._unloadedTrace || []) : (this._loadedTrace || []);
    const total = tab === "unloaded" ? UNLOADED_WINDOW_SEC : 6.0;
    const lastT = samples.length ? samples[samples.length - 1].t : 0;
    this.setData({
      dynoScopeTab: tab,
      dynoTimerText: `${lastT.toFixed(1)} / ${total.toFixed(1)}s`,
    }, () => this.drawLiveDynoChart());
  },

  switchDynoView(event) {
    if (this.data.dynoRunning) return;
    const raw = event && event.currentTarget && event.currentTarget.dataset
      ? event.currentTarget.dataset.view
      : event;
    const view = raw === "loaded" || raw === "summary" ? raw : "unloaded";
    const tab = view === "loaded"
      ? "loaded"
      : (view === "unloaded" ? "unloaded" : ((this._loadedTrace && this._loadedTrace.length) ? "loaded" : "unloaded"));
    const samples = tab === "unloaded" ? (this._unloadedTrace || []) : (this._loadedTrace || []);
    const total = tab === "unloaded" ? UNLOADED_WINDOW_SEC : 6.0;
    const lastT = samples.length ? samples[samples.length - 1].t : 0;
    this.setData({
      dynoView: view,
      dynoScopeTab: tab,
      dynoTimerText: `${lastT.toFixed(1)} / ${total.toFixed(1)}s`,
      dynoGuidedButtonText: guidedButtonLabel(this.data.dynoPhase, false, view),
    }, () => this.drawLiveDynoChart());
  },

  drawLiveDynoChart() {
    if (!this.data.formVisible) return;
    wx.createSelectorQuery().in(this).select("#dyno-live-chart").fields({ node: true, size: true }).exec((result) => {
      const field = result && result[0];
      if (!field || !field.node || !field.width || !field.height) return;
      const canvas = field.node;
      const ctx = canvas.getContext("2d");
      const dpr = (wx.getWindowInfo ? wx.getWindowInfo().pixelRatio : (wx.getSystemInfoSync && wx.getSystemInfoSync().pixelRatio)) || 1;
      const w = field.width;
      const h = field.height;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, w, h);

      const isUnl = this.data.dynoScopeTab !== "loaded";
      const totalSec = isUnl ? UNLOADED_WINDOW_SEC : 6.0;
      const rpmMin = isUnl ? 0 : 15000;
      const rpmMax = 36000;
      const curMax = isUnl ? 1.8 : 5.0;
      const samples = isUnl ? (this._unloadedTrace || []) : (this._loadedTrace || []);

      const padL = 34, padR = 32, padT = 15, padB = 18;
      const pw = Math.max(1, w - padL - padR);
      const ph = Math.max(1, h - padT - padB);
      const xOf = (t) => padL + (Math.min(totalSec, Math.max(0, t)) / totalSec) * pw;
      const yRpm = (r) => padT + (1 - Math.max(0, Math.min(1, (r - rpmMin) / (rpmMax - rpmMin)))) * ph;
      const yCur = (c) => padT + (1 - Math.max(0, Math.min(1, c / curMax))) * ph;

      ctx.strokeStyle = "rgba(198,221,221,.10)";
      ctx.lineWidth = 1;
      for (let i = 0; i <= 3; i += 1) {
        const y = padT + (ph * i) / 3;
        ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + pw, y); ctx.stroke();
      }

      ctx.fillStyle = "rgba(115,217,208,.05)";
      if (isUnl) {
        for (let c = 0; c < 3; c += 1) {
          const xOff0 = xOf(c * 0.6 + 0.45);
          const xOff1 = xOf((c + 1) * 0.6);
          ctx.fillRect(xOff0, padT, xOff1 - xOff0, ph);
        }
        const xPulseEnd = xOf(2.25);
        const xOff = xOf(9.0);
        ctx.fillRect(xOff, padT, padL + pw - xOff, ph);
        ctx.strokeStyle = "rgba(198,221,221,.22)";
        ctx.beginPath();
        ctx.moveTo(xPulseEnd, padT); ctx.lineTo(xPulseEnd, padT + ph);
        ctx.moveTo(xOff, padT); ctx.lineTo(xOff, padT + ph);
        ctx.stroke();
        ctx.fillStyle = "#768d8f";
        ctx.font = "10px sans-serif";
        ctx.textAlign = "left";
        ctx.fillText("启停", padL + 4, padT + 10);
        ctx.fillText("持续稳速", xPulseEnd + 6, padT + 10);
        ctx.textAlign = "right";
        ctx.fillText("滑行测磁", padL + pw - 3, padT + 10);
      } else {
        ctx.fillRect(padL, padT, xOf(0.5) - padL, ph);
        const xMid = xOf(3.0);
        ctx.fillRect(xMid, padT, xOf(3.4) - xMid, ph);
        ctx.strokeStyle = "rgba(198,221,221,.24)";
        ctx.beginPath(); ctx.moveTo(xMid, padT); ctx.lineTo(xMid, padT + ph); ctx.stroke();
        ctx.fillStyle = "#768d8f";
        ctx.font = "10px sans-serif";
        ctx.textAlign = "left";
        ctx.fillText("过弯中载", padL + 6, padT + 10);
        ctx.fillText("爬坡重载", xMid + 6, padT + 10);
      }

      ctx.fillStyle = "#768d8f";
      ctx.font = "10px monospace";
      ctx.textAlign = "right";
      ctx.fillText("36k", padL - 4, padT + 4);
      ctx.fillText(isUnl ? "0" : "15k", padL - 4, padT + ph);
      ctx.textAlign = "left";
      ctx.fillText(`${curMax.toFixed(1)}A`, padL + pw + 4, padT + 4);
      ctx.fillText("0A", padL + pw + 4, padT + ph);

      ctx.textAlign = "center";
      (isUnl ? [0, 2.3, 6, 9, 10.5] : [0, 1.5, 3, 4.5, 6]).forEach((s) => {
        ctx.fillText(`${s}s`, xOf(s), h - 4);
      });

      if (!samples.length) {
        ctx.fillStyle = "#7f9698";
        ctx.font = "11px sans-serif";
        ctx.fillText(isUnl ? "拨动马达轴可看实时转速，点下方一键完成空载体检" : "把顶部红钮前推至「● 负载档」后点下方测扭力", padL + pw / 2, padT + ph / 2 + 4);
        return;
      }

      // Current curve
      ctx.strokeStyle = "#eeb968";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      samples.forEach((p, idx) => {
        const x = xOf(p.t), y = yCur(p.current || 0);
        if (idx === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.stroke();

      // RPM glowing trace + subtle fill
      const traceColor = isUnl ? "#c2f279" : "#73d9d0";
      ctx.beginPath();
      samples.forEach((p, idx) => {
        const x = xOf(p.t), y = yRpm(p.rpm || 0);
        if (idx === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      const last = samples[samples.length - 1];
      ctx.lineTo(xOf(last.t), padT + ph);
      ctx.lineTo(xOf(samples[0].t), padT + ph);
      ctx.closePath();
      ctx.fillStyle = isUnl ? "rgba(194,242,121,.12)" : "rgba(115,217,208,.12)";
      ctx.fill();

      ctx.strokeStyle = traceColor;
      ctx.lineWidth = 2;
      ctx.beginPath();
      samples.forEach((p, idx) => {
        const x = xOf(p.t), y = yRpm(p.rpm || 0);
        if (idx === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.stroke();

      ctx.fillStyle = traceColor;
      ctx.beginPath();
      ctx.arc(xOf(last.t), yRpm(last.rpm || 0), 3, 0, Math.PI * 2);
      ctx.fill();

      // Glitch red callout rings
      if (isUnl && Array.isArray(this._glitches) && this._glitches.length) {
        ctx.strokeStyle = "#ef827a";
        ctx.lineWidth = 1.5;
        this._glitches.forEach((g) => {
          ctx.beginPath();
          ctx.arc(xOf(g.t), yRpm(g.rpm), 4.5, 0, Math.PI * 2);
          ctx.stroke();
        });
      }
    });
  },

  // =========================================================================
  // Voice + Spoken Chinese Motor Finder
  // =========================================================================
  openFinder() {
    this.setData({
      detailVisible: false,
      finderVisible: true,
      finderPanelOpen: false,
      finderInputFocused: false,
      finderError: "",
      finderFallbackHint: "",
      finderChips: [],
      finderDismissed: [],
      finderResults: [],
      finder: {
        query: "",
        notes: "",
        preset: "all",
        unloadedRpm: "",
        loadedRpm: "",
        category: "",
        motorYear: "",
        highConcOnly: false,
        excludeBad: false,
      },
      finderCategoryIndex: 0,
      finderYearIndex: 0,
      finderYearOptions: YEAR_OPTIONS[""],
      currentIndex: 0,
      torqueIndex: 0,
    });
  },

  closeFinder() {
    this.setData({ finderVisible: false, finderInputFocused: false });
  },

  focusFinderInput() {
    this.setData({ finderInputFocused: true });
  },

  onFinderInputBlur() {
    if (this.data.finderInputFocused) {
      this.setData({ finderInputFocused: false });
    }
  },

  toggleFinderPanel() {
    this.setData({ finderPanelOpen: !this.data.finderPanelOpen });
  },

  onFinderInput(event) {
    const field = event.currentTarget.dataset.field;
    const value = event.detail.value;
    if (field === "query") {
      const motors = store.getMotorState().motors;
      const parsed = analytics.parseSpokenMotorQuery(value, [], motors);
      this.setData({
        "finder.query": value,
        finderDismissed: [],
        finderChips: parsed.chips,
      }, () => this.runFinder());
      return;
    }
    if (field === "notes") {
      this.setData({ "finder.notes": value });
      return;
    }
    this.setData({ ["finder." + field]: value });
  },

  clearFinderQuery() {
    this.setData({
      "finder.query": "",
      "finder.notes": "",
      finderDismissed: [],
      finderChips: [],
      finderFallbackHint: "",
    }, () => this.runFinder());
  },

  applySampleQuery(event) {
    const query = String(event.currentTarget.dataset.query || "");
    const motors = store.getMotorState().motors;
    const parsed = analytics.parseSpokenMotorQuery(query, [], motors);
    this.setData({
      "finder.query": query,
      finderDismissed: [],
      finderChips: parsed.chips,
    }, () => this.runFinder());
  },

  dismissFinderChip(event) {
    const key = String(event.currentTarget.dataset.key || "");
    if (!key) return;
    const dismissed = this.data.finderDismissed.concat(key);
    const motors = store.getMotorState().motors;
    const parsed = analytics.parseSpokenMotorQuery(this.data.finder.query, dismissed, motors);
    this.setData({
      finderDismissed: dismissed,
      finderChips: parsed.chips,
    }, () => this.runFinder());
  },

  selectFinderPreset(event) {
    const preset = String(event.currentTarget.dataset.preset || "all");
    this.setData({ "finder.preset": preset }, () => this.runFinder());
  },

  toggleFinderHighConc() {
    this.setData({ "finder.highConcOnly": !this.data.finder.highConcOnly }, () => this.runFinder());
  },

  toggleFinderExcludeBad() {
    this.setData({ "finder.excludeBad": !this.data.finder.excludeBad }, () => this.runFinder());
  },

  onFinderCategoryChange(event) {
    const categoryIndex = Number(event.detail.value);
    const category = this.data.categoryOptions[categoryIndex].value;
    this.setData({
      finderCategoryIndex: categoryIndex,
      finderYearIndex: 0,
      finderYearOptions: YEAR_OPTIONS[category] || [""],
      "finder.category": category,
      "finder.motorYear": "",
    });
  },

  onFinderYearChange(event) {
    const idx = Number(event.detail.value);
    this.setData({ finderYearIndex: idx, "finder.motorYear": this.data.finderYearOptions[idx] || "" });
  },

  onCurrentChange(event) { this.setData({ currentIndex: Number(event.detail.value) }); },
  onTorqueChange(event) { this.setData({ torqueIndex: Number(event.detail.value) }); },

  runFinder() {
    const finder = this.data.finder;
    const target = finder.unloadedRpm === "" || finder.unloadedRpm == null ? null : Number(finder.unloadedRpm);
    if (target != null && (!Number.isFinite(target) || target <= 0)) {
      return this.setData({ finderError: "目标空载转速需为有效数值。", finderFallbackHint: "" });
    }
    const loaded = finder.loadedRpm === "" || finder.loadedRpm == null ? null : Number(finder.loadedRpm);
    const currentCondition = this.data.currentOptions[this.data.currentIndex].value;
    const torqueCondition = this.data.torqueOptions[this.data.torqueIndex].value;
    const state = store.getMotorState();
    const rawQuery = String(finder.query || "").trim();
    const rawNotes = String(finder.notes || "").trim();
    const parsed = analytics.parseSpokenMotorQuery(rawQuery, this.data.finderDismissed, state.motors);

    const ranked = analytics.rankMotorsForFinder(state.motors, {
      query: rawQuery,
      notes: rawNotes,
      dismissed: this.data.finderDismissed,
      preset: finder.preset || "all",
      category: finder.category || "",
      motorYear: finder.motorYear || "",
      unloadedRpm: target,
      loadedRpm: loaded,
      maxCurrent: currentCondition === "any" ? null : Number(currentCondition),
      torquePreference: torqueCondition,
      highConcOnly: Boolean(finder.highConcOnly),
      excludeBad: Boolean(finder.excludeBad),
      cleanInterval: state.cleanInterval,
      allowFallback: Boolean(rawQuery && !rawNotes),
    });

    const isApprox = ranked.length > 0 && ranked.every((r) => r.approximate);
    const results = ranked.map(({ motor, matchPercent, matchReason, approximate }) => ({
      ...decorateMotor(motor, state.cleanInterval, null),
      matchPercent,
      matchReason: matchReason || "",
      approximate: Boolean(approximate),
    }));

    let fallbackHint = "";
    if (isApprox) {
      fallbackHint = parsed.unmatchedTokens.length && !parsed.chips.length
        ? `未在备注中找到“${parsed.unmatchedTokens.join(" ")}”，已按综合体质推荐候选：`
        : "没有完全同时满足全部硬条件的马达，已按接近程度推荐最合适的候选（点上方胶囊 × 可放宽限制）：";
    } else if (rawQuery && parsed.unmatchedTokens.length && results.length) {
      fallbackHint = `已自动忽略未在档案备注中出现的口语词“${parsed.unmatchedTokens.join(" ")}”`;
    }

    this.setData({
      finderChips: parsed.chips,
      finderResults: results,
      finderFallbackHint: fallbackHint,
      finderError: results.length ? "" : (state.motors.length ? "没有匹配项。可点掉上方某个条件或放宽筛选。" : "车库还没有录入马达，请先新增马达。"),
    });
  },

  chooseFinderResult(event) {
    const id = Number(event.currentTarget.dataset.id);
    const motor = store.getMotorState().motors.find((item) => item.id === id);
    if (!motor) return;
    this.setData({
      finderVisible: false,
      statusFilter: "all",
      searchText: "",
      selectedCategory: String(motor.category || "").trim(),
      detailVisible: true,
      detailId: id,
      historyOpenId: null,
    }, () => this.refresh());
  },

  // =========================================================================
  // BLE Hardware Dyno Integration
  // =========================================================================
  ensureDynoClient() {
    if (!this._dyno) {
      this._dyno = new DynoBle(
        wx,
        (snap) => this.onDynoSnapshot(snap),
        () => this.setData({
          dynoConnected: false,
          dynoRunning: false,
          dynoBusy: false,
          dynoGuidedButtonText: guidedButtonLabel(this.data.dynoPhase, false, this.data.dynoView),
        }),
      );
    }
    return this._dyno;
  },

  async tryAutoReconnectDyno() {
    if (this.data.dynoConnected || this.data.dynoBusy) return;
    const cachedDeviceId = store.read(LAST_DYNO_KEY, "");
    if (!cachedDeviceId || typeof wx.openBluetoothAdapter !== "function") return;
    const dyno = this.ensureDynoClient();
    this.setData({ dynoBusy: true });
    try {
      await dyno.connect(cachedDeviceId);
      this.setData({ dynoBusy: false, dynoConnected: true }, () => this.drawLiveDynoChart());
    } catch (_) {
      this.setData({ dynoBusy: false });
    }
  },

  onDynoSnapshot(snap) {
    const running = snap.state === "unloaded" || snap.state === "coast" || snap.state === "loaded";
    if (running) this._liveRunId = snap.runId;
    const isStaleDone = snap.state === "done" && this._liveRunId !== snap.runId;

    const liveRpmVal = Number.isFinite(Number(snap.liveRpm)) ? Math.max(0, Math.round(Number(snap.liveRpm))) : 0;
    const liveCurVal = (isStaleDone || snap.state === "coast" || (snap.state === "unloaded" && snap.motorActive === false))
      ? 0
      : (snap.liveCurrent != null && Number.isFinite(Number(snap.liveCurrent)) ? Math.max(0, Number(snap.liveCurrent)) : 0);
    const updates = {
      dynoConnected: true,
      dynoRunning: running,
      dynoLiveRpmText: liveRpmVal > 0 ? liveRpmVal.toLocaleString("en-US") : "0",
      dynoLiveCurrentText: liveCurVal.toFixed(2),
    };
    if (!isStaleDone && snap.voltage != null) updates["form.testVoltage"] = snap.voltage.toFixed(2);
    if (!isStaleDone) {
      if (snap.magnetKe != null) updates["form.magnetKe"] = snap.magnetKe.toFixed(1);
      if (snap.revJitterRpm != null) updates["form.revJitterRpm"] = String(snap.revJitterRpm);
      if (snap.pulseSpreadRpm != null) updates["form.pulseSpreadRpm"] = String(snap.pulseSpreadRpm);
    }

    if (snap.state === "unloaded" || snap.state === "coast") {
      updates.sliderResetReminder = false;
      if (!this._unloadedTrace) this._unloadedTrace = [];
      if (this._activeTraceRunId !== snap.runId) {
        this._activeTraceRunId = snap.runId;
        this._unloadedTrace = [];
        this._glitches = [];
      }
      const t = snap.elapsedSeconds != null ? snap.elapsedSeconds : +(this._unloadedTrace.length * 0.1).toFixed(2);
      if (!this._unloadedTrace.length || t > this._unloadedTrace[this._unloadedTrace.length - 1].t) {
        this._unloadedTrace.push({ t, rpm: snap.liveRpm, current: liveCurVal, vib: snap.liveVibrationG });
      }
      const unlStats = analytics.analyzeUnloadedTrace(this._unloadedTrace);
      if (unlStats) {
        this._glitches = unlStats.glitchPoints || [];
        if (unlStats.rpmMedian != null) updates["form.unloadedRpm"] = String(unlStats.rpmMedian);
        if (unlStats.rpmPeak != null) updates["form.unloadedPeakRpm"] = String(unlStats.rpmPeak);
        if (unlStats.currentMedian != null) updates["form.current"] = unlStats.currentMedian.toFixed(2);
        if (unlStats.currentPeak != null) updates["form.peakCurrent"] = unlStats.currentPeak.toFixed(2);
        if (unlStats.jitterRpm != null) updates["form.jitterRpm"] = String(unlStats.jitterRpm);
        if (unlStats.jitterCurrent != null) updates["form.jitterCurrent"] = unlStats.jitterCurrent.toFixed(2);
        if (unlStats.driftRpm != null) updates["form.driftRpm"] = String(unlStats.driftRpm);
        if (unlStats.driftCurrent != null) updates["form.driftCurrent"] = unlStats.driftCurrent.toFixed(2);
        if (unlStats.vibrationG != null) updates["form.vibrationG"] = unlStats.vibrationG.toFixed(2);
        if (unlStats.coastSeconds != null) updates["form.coastSeconds"] = unlStats.coastSeconds.toFixed(2);
      }
      updates.dynoView = "unloaded";
      updates.dynoScopeTab = "unloaded";
      updates.unloadedTraceCount = this._unloadedTrace.length;
      updates.dynoTimerText = `${t.toFixed(1)} / ${UNLOADED_WINDOW_SEC.toFixed(1)}s`;
    } else if (snap.state === "loaded") {
      this._ranLoadedInSession = true;
      updates.sliderResetReminder = false;
      if (!this._loadedTrace) this._loadedTrace = [];
      if (this._activeLoadRunId !== snap.runId) {
        this._activeLoadRunId = snap.runId;
        this._loadedTrace = [];
      }
      const t = snap.elapsedSeconds != null ? snap.elapsedSeconds : +(this._loadedTrace.length * 0.1).toFixed(2);
      if (!this._loadedTrace.length || t > this._loadedTrace[this._loadedTrace.length - 1].t) {
        this._loadedTrace.push({ t, rpm: snap.liveRpm, current: snap.liveCurrent != null ? snap.liveCurrent : 0 });
      }
      const loadStats = analytics.analyzeLoadedTrace(this._loadedTrace);
      if (loadStats) {
        if (loadStats.loadedRpm != null) updates["form.loadedRpm"] = String(loadStats.loadedRpm);
        if (loadStats.loadedPeakRpm != null) updates["form.loadedPeakRpm"] = String(loadStats.loadedPeakRpm);
        if (loadStats.loadedJitterRpm != null) updates["form.loadedJitterRpm"] = String(loadStats.loadedJitterRpm);
        if (loadStats.loadedCurrent != null) updates["form.loadedCurrent"] = loadStats.loadedCurrent.toFixed(2);
        if (loadStats.loadedPeakCurrent != null) updates["form.loadedPeakCurrent"] = loadStats.loadedPeakCurrent.toFixed(2);
        if (loadStats.loadedJitterCurrent != null) updates["form.loadedJitterCurrent"] = loadStats.loadedJitterCurrent.toFixed(2);
        if (loadStats.heavyRpm != null) updates["form.heavyRpm"] = String(loadStats.heavyRpm);
        if (loadStats.heavyPeakRpm != null) updates["form.heavyPeakRpm"] = String(loadStats.heavyPeakRpm);
        if (loadStats.heavyJitterRpm != null) updates["form.heavyJitterRpm"] = String(loadStats.heavyJitterRpm);
        if (loadStats.heavyCurrent != null) updates["form.heavyCurrent"] = loadStats.heavyCurrent.toFixed(2);
        if (loadStats.heavyPeakCurrent != null) updates["form.heavyPeakCurrent"] = loadStats.heavyPeakCurrent.toFixed(2);
        if (loadStats.heavyJitterCurrent != null) updates["form.heavyJitterCurrent"] = loadStats.heavyJitterCurrent.toFixed(2);
      }
      updates.dynoView = "loaded";
      updates.dynoScopeTab = "loaded";
      updates.loadedTraceCount = this._loadedTrace.length;
      updates.dynoTimerText = `${t.toFixed(1)} / 6.0s`;
    } else if (!isStaleDone && snap.state === "done" && this._lastAppliedDynoRunId !== snap.runId) {
      this._lastAppliedDynoRunId = snap.runId;
      const fields = dynoProtocol.toFormFields(snap);
      const richUnloaded = Boolean(this._unloadedTrace && this._unloadedTrace.length > 5);
      const richLoaded = Boolean(this._loadedTrace && this._loadedTrace.length > 5);
      for (const [key, val] of Object.entries(fields)) {
        if ((key === "unloadedRpm" || key === "current") && richUnloaded) continue;
        if ((key === "loadedRpm" || key === "loadedCurrent" || key === "heavyRpm" || key === "heavyCurrent") && richLoaded) continue;
        updates["form." + key] = val;
      }

      const hasLoadedDone = Boolean(fields.loadedRpm || (this._loadedTrace && this._loadedTrace.length));
      if (hasLoadedDone) this._ranLoadedInSession = true;
      updates.dynoPhase = hasLoadedDone ? "done" : "ready_loaded";
      updates.dynoView = hasLoadedDone ? "summary" : "unloaded";
      if (typeof wx.vibrateShort === "function") wx.vibrateShort({ type: "light" });
      wx.showToast({
        title: hasLoadedDone ? "体检完成" : "空载体检完成",
        icon: "success",
      });
    }

    const nextPhase = updates.dynoPhase || this.data.dynoPhase;
    const nextView = updates.dynoView || this.data.dynoView;
    if (snap.state === "unloaded") {
      const inPulse = (snap.elapsedSeconds || 0) < analytics.UNLOADED_PULSE_END_S;
      updates.dynoStageTag = inPulse
        ? `测启停一致 ${Math.min(4, Math.max(1, snap.pulseCyclesDone || 1))}/4`
        : "测持续极速与震动";
    } else if (snap.state === "coast") {
      updates.dynoStageTag = "滑行测同心与磁力";
    } else if (snap.state === "loaded") {
      updates.dynoStageTag = snap.heavyStage ? "模拟爬坡重载" : "模拟过弯负载";
    } else if (snap.state === "done" && !isStaleDone) {
      updates.dynoStageTag = nextPhase === "done" ? "体检完成" : "空载体检完成";
    } else {
      updates.dynoStageTag = (this._unloadedTrace && this._unloadedTrace.length) ? "就绪" : "就绪 · 可拨轴验光";
    }
    updates.dynoGuidedButtonText = guidedButtonLabel(nextPhase, running, nextView);

    this.setData(updates, () => {
      this.syncFormDerived();
      this.drawLiveDynoChart();
    });
  },

  async connectDyno() {
    if (this.data.dynoBusy) return;
    const dyno = this.ensureDynoClient();
    this.setData({ dynoBusy: true });
    try {
      const devices = await dyno.scan();
      if (!devices.length) {
        this.setData({ dynoBusy: false });
        wx.showToast({ title: "未发现测速台", icon: "none" });
        return;
      }
      await dyno.connect(devices[0].deviceId);
      store.write(LAST_DYNO_KEY, devices[0].deviceId);
      this.setData({ dynoBusy: false, dynoConnected: true }, () => this.drawLiveDynoChart());
    } catch (error) {
      this.setData({ dynoBusy: false, dynoConnected: false, dynoRunning: false });
      wx.showToast({ title: dynoErrorText(error), icon: "none" });
    }
  },

  handleGuidedDynoAction() {
    if (!this._dyno || !this.data.dynoConnected) return;
    if (this.data.dynoRunning) {
      this.stopDynoRun();
      return;
    }
    if (this.data.dynoView === "loaded" || this.data.dynoPhase === "ready_loaded") {
      this.startDynoLoaded();
      return;
    }
    if (this.data.dynoView === "summary") {
      this.resetDynoTraces();
      return;
    }
    if (this.data.dynoPhase === "done") {
      this.startDynoLoaded();
      return;
    }
    this.startDynoUnloaded();
  },

  rerunCurrentStage() {
    if (!this._dyno || !this.data.dynoConnected || this.data.dynoRunning) return;
    if (this.data.dynoView === "loaded") {
      this.startDynoLoaded();
      return;
    }
    this.startDynoUnloaded();
  },

  resetDynoTraces() {
    this.initFormTraces();
    const clearForm = {};
    for (const key of motorFields.ALL_FIELDS) {
      if (key !== "testVoltage") clearForm["form." + key] = "";
    }
    this.setData({ ...clearForm, ...dynoSessionDefaults(false) }, () => {
      this.syncFormDerived();
      this.drawLiveDynoChart();
    });
  },

  async startDynoUnloaded() {
    if (!this._dyno || !this.data.dynoConnected) return;
    try {
      this._unloadedTrace = [];
      this._glitches = [];
      this.setData({
        sliderResetReminder: false,
        dynoView: "unloaded",
        dynoScopeTab: "unloaded",
        unloadedTraceCount: 0,
        dynoTimerText: `0.0 / ${UNLOADED_WINDOW_SEC.toFixed(1)}s`,
      });
      await this._dyno.send("startUnloaded");
    } catch (error) {
      wx.showToast({ title: dynoErrorText(error), icon: "none" });
    }
  },

  async startDynoLoaded() {
    if (!this._dyno || !this.data.dynoConnected) return;
    try {
      this._loadedTrace = [];
      this._ranLoadedInSession = true;
      this.setData({
        sliderResetReminder: false,
        dynoView: "loaded",
        dynoScopeTab: "loaded",
        loadedTraceCount: 0,
        dynoTimerText: "0.0 / 6.0s",
      });
      await this._dyno.send("startLoaded");
    } catch (error) {
      wx.showToast({ title: dynoErrorText(error), icon: "none" });
    }
  },

  async stopDynoRun() {
    if (!this._dyno || !this.data.dynoConnected) return;
    try {
      await this._dyno.send("stop");
    } catch (error) {
      wx.showToast({ title: dynoErrorText(error), icon: "none" });
    }
  },

  async disconnectDyno() {
    if (this._dyno) await this._dyno.disconnect();
    this.setData({
      dynoConnected: false,
      dynoRunning: false,
      dynoBusy: false,
      dynoGuidedButtonText: guidedButtonLabel(this.data.dynoPhase, false, this.data.dynoView),
    });
  },
});
