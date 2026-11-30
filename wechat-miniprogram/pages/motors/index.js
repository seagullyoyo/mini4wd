const store = require("../../utils/storage");
const { motorAppearance } = require("../../utils/motor-appearance");
const dynoProtocol = require("../../utils/dyno-protocol");
const { DynoBle, errorText: dynoErrorText } = require("../../utils/dyno-ble");

function availableMotorId(motors) {
  const usedIds = new Set(motors.map((motor) => Number(motor.id)));
  let id = 1;
  while (usedIds.has(id)) id += 1;
  return id;
}

function displayNumber(value, digits) {
  if (value == null || value === "") return "—";
  return Number(value).toLocaleString("zh-CN", { maximumFractionDigits: digits == null ? 0 : digits });
}

function torque(motor) {
  if (motor.unloadedRpm == null || motor.loadedRpm == null || !Number(motor.unloadedRpm)) return null;
  return Number(motor.loadedRpm) / Number(motor.unloadedRpm) * 100;
}

function median(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function matchesMotorQuery(motor, query) {
  if (!query) return true;
  const numeric = query.match(/^(?:m-)?(\d+)$/i);
  if (numeric) return motor.id === Number(numeric[1]);
  return [motor.nickname, motor.notes].some((value) => String(value || "").toLowerCase().includes(query));
}

function isExplicitAction(event) {
  return String(event && event.currentTarget && event.currentTarget.dataset && event.currentTarget.dataset.explicit || "") === "true";
}

const SORT_OPTIONS = [
  { value: "id-asc", label: "编号从低到高" },
  { value: "id-desc", label: "编号从高到低" },
  { value: "rpm-asc", label: "空载转速从低到高" },
  { value: "rpm-desc", label: "空载转速从高到低" },
  { value: "torque-asc", label: "扭力比从低到高" },
  { value: "torque-desc", label: "扭力比从高到低" },
  { value: "current-asc", label: "空载电流从低到高" },
  { value: "current-desc", label: "空载电流从高到低" },
  { value: "loadedCurrent-asc", label: "负载电流从低到高" },
];
const CATEGORY_OPTIONS = [
  { value: "", label: "未选择" },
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
const DEFAULT_ATTRIBUTES = ["T0", "T1", "T2"];

function sortMotors(motors, mode) {
  const [field, direction] = mode.split("-");
  const metric = (motor) => field === "torque" ? torque(motor) : field === "current" ? motor.current : field === "loadedCurrent" ? motor.loadedCurrent : motor.unloadedRpm;
  return motors.slice().sort((a, b) => {
    if (["rpm", "torque", "current", "loadedCurrent"].includes(field)) {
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

function decorateMotor(motor, interval, openId) {
  const clean = store.cleanStatus(motor, interval);
  const history = (motor.calibrations || []).slice().sort((a, b) => String(b.at).localeCompare(String(a.at)));
  return {
    ...motor,
    ...motorAppearance(motor.category, motor.motorYear),
    idText: String(motor.id),
    cleanKey: clean.key,
    cleanLabel: clean.label,
    usesSinceClean: clean.usesSinceClean,
    unloadedText: displayNumber(motor.unloadedRpm),
    loadedText: displayNumber(motor.loadedRpm),
    currentText: displayNumber(motor.current, 2),
    loadedCurrentText: displayNumber(motor.loadedCurrent, 2),
    torqueText: torque(motor) == null ? "—" : torque(motor).toFixed(1),
    historyOpen: motor.id === openId,
    calibrations: history.map((record, index) => ({
      ...record,
      isLatest: index === 0,
      dateText: record.at ? String(record.at).slice(0, 10) : "日期未知",
      unloadedText: displayNumber(record.unloadedRpm),
      loadedText: displayNumber(record.loadedRpm),
      currentText: displayNumber(record.current, 2),
      loadedCurrentText: displayNumber(record.loadedCurrent, 2),
    })),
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
    showCategoryFolders: true,
    displayTotalCount: 0,
    displayDueCount: 0,
    totalCount: 0,
    dueCount: 0,
    cleanInterval: 10,
    searchText: "",
    statusFilter: "all",
    categoryOptions: CATEGORY_OPTIONS,
    yearOptions: YEAR_OPTIONS[""],
    categoryIndex: 0,
    yearIndex: 0,
    customAttributeOptions: DEFAULT_ATTRIBUTES,
    attributePickerOptions: DEFAULT_ATTRIBUTES.concat("＋ 新增选项"),
    finderAttributeOptions: ["不限"].concat(DEFAULT_ATTRIBUTES),
    selectedAttributeIndex: 0,
    newAttribute: "",
    sortMode: "id-asc",
    sortOptions: SORT_OPTIONS,
    sortVisible: false,
    viewMode: "grid",
    formVisible: false,
    editingId: null,
    formIdText: "",
    form: {},
    historyOpenId: null,
    detailsOpenId: null,
    swipeId: null,
    swipeOffset: 0,
    swipeDragging: false,
    finderVisible: false,
    finder: { notes: "", unloadedRpm: "", loadedRpm: "" },
    currentOptions: [
      { value: "any", label: "不限" },
      { value: "0.6", label: "< 0.6 A" },
      { value: "0.7", label: "< 0.7 A" },
    ],
    torqueOptions: [
      { value: "any", label: "不限" },
      { value: "high", label: "扭力偏高" },
      { value: "low", label: "扭力偏低" },
    ],
    currentIndex: 0,
    torqueIndex: 0,
    finderError: "",
    finderResults: [],
    dynoConnected: false,
    dynoBusy: false,
    dynoRunning: false,
    dynoStatusText: "蓝牙测速台未连接",
    dynoLiveText: "",
  },

  onShow() {
    this.closeSwipe();
    try { store.migrateMotorLoadedCurrents(); }
    catch (error) { wx.showToast({ title: "备注电流迁移未完成，请重试", icon: "none" }); }
    const user = store.getCurrentUser();
    const motorState = store.getMotorState();
    const customAttributeOptions = motorState.customAttributeOptions || DEFAULT_ATTRIBUTES;
    this.setData({ customAttributeOptions, attributePickerOptions: customAttributeOptions.concat("＋ 新增选项"), finderAttributeOptions: ["不限"].concat(customAttributeOptions) });
    if (this.data.activeUserId && this.data.activeUserId !== user.id) {
      this._thumbLongPressId = null;
      this.setData({ activeUserId: user.id, formVisible: false, finderVisible: false, sortVisible: false, historyOpenId: null, detailsOpenId: null, selectedCategory: null, viewMode: "grid", searchText: "", statusFilter: "all", finderResults: [] }, () => this.refresh());
      return;
    }
    this.setData({ activeUserId: user.id }, () => this.refresh());
  },
  onHide() { this.closeSwipe(); },
  onUnload() {
    if (this._dyno) {
      this._dyno.disconnect();
      this._dyno = null;
    }
  },
  onPullDownRefresh() { this.refresh(); wx.stopPullDownRefresh(); },

  refresh(chartId, scrollToHistory) {
    const state = store.getMotorState();
    const decorated = sortMotors(state.motors.map((motor) => decorateMotor(motor, state.cleanInterval, this.data.historyOpenId)), this.data.sortMode);
    const dueCount = decorated.filter((motor) => motor.cleanKey === "due").length;
    const query = this.data.searchText.trim().toLowerCase();
    const matching = decorated.filter((motor) => {
      const statusMatch = this.data.statusFilter === "all" || motor.cleanKey === this.data.statusFilter;
      const searchMatch = matchesMotorQuery(motor, query);
      return statusMatch && searchMatch;
    });
    const categoryOf = (motor) => String(motor.category || "").trim();
    const groups = new Map();
    decorated.forEach((motor) => {
      const category = categoryOf(motor);
      if (!groups.has(category)) groups.set(category, { category, label: category || "未分类", totalCount: 0, dueCount: 0, matchingCount: 0 });
      const group = groups.get(category);
      group.totalCount += 1;
      if (motor.cleanKey === "due") group.dueCount += 1;
    });
    matching.forEach((motor) => { groups.get(categoryOf(motor)).matchingCount += 1; });
    const order = ["小红", "大红", "黄银", ""];
    const categoryFolders = Array.from(groups.values()).filter((group) => group.matchingCount > 0).sort((a, b) => {
      const rank = (category) => order.includes(category) ? order.indexOf(category) : order.length;
      return rank(a.category) - rank(b.category) || a.label.localeCompare(b.label, "zh-CN");
    });
    const selectedCategory = this.data.selectedCategory !== null && groups.has(this.data.selectedCategory) ? this.data.selectedCategory : null;
    const activeGroup = groups.get(selectedCategory);
    const visible = selectedCategory === null ? matching : matching.filter((motor) => categoryOf(motor) === selectedCategory);
    this.setData({
      motors: decorated,
      visibleMotors: visible,
      categoryFolders,
      selectedCategory,
      selectedCategoryLabel: activeGroup ? activeGroup.label : "",
      showCategoryFolders: selectedCategory === null,
      displayTotalCount: activeGroup ? activeGroup.totalCount : decorated.length,
      displayDueCount: activeGroup ? activeGroup.dueCount : dueCount,
      totalCount: decorated.length,
      dueCount,
      cleanInterval: state.cleanInterval,
    }, () => {
      const openChart = chartId === undefined ? this.data.historyOpenId : chartId;
      if (openChart != null && selectedCategory !== null && this.data.viewMode === "list") this.drawHistoryChart(openChart);
      if (scrollToHistory && openChart != null) wx.pageScrollTo({ selector: "#motor-history-" + openChart, offsetTop: -12, duration: 240 });
    });
  },

  openCategory(event) {
    const category = String(event.currentTarget.dataset.category == null ? "" : event.currentTarget.dataset.category);
    if (!this.data.categoryFolders.some((folder) => folder.category === category)) return;
    this.closeSwipe();
    this.setData({ selectedCategory: category, viewMode: "grid", historyOpenId: null, detailsOpenId: null }, () => this.refresh());
    wx.pageScrollTo({ scrollTop: 0, duration: 180 });
  },

  showCategories() {
    this.closeSwipe();
    this.setData({ selectedCategory: null, viewMode: "grid", historyOpenId: null, detailsOpenId: null }, () => this.refresh());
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
    this.closeSwipe();
    this.setData({ searchText: event.detail.value });
    this.refresh();
  },

  setFilter(event) {
    this.closeSwipe();
    const filter = event.currentTarget.dataset.filter;
    if (filter !== "all" && filter !== "due") return;
    this.setData({ statusFilter: filter === this.data.statusFilter && filter === "due" ? "all" : filter, searchText: "" });
    this.refresh();
  },

  toggleDue() {
    this.closeSwipe();
    this.setData({ statusFilter: this.data.statusFilter === "due" ? "all" : "due" });
    this.refresh();
  },

  onCategoryChange(event) {
    const categoryIndex = Number(event.detail.value);
    const category = this.data.categoryOptions[categoryIndex].value;
    const yearOptions = YEAR_OPTIONS[category] || [""];
    this.setData({ categoryIndex, yearOptions, yearIndex: 0, "form.category": category, "form.motorYear": "" });
  },
  onYearChange(event) {
    const yearIndex = Number(event.detail.value);
    this.setData({ yearIndex, "form.motorYear": this.data.yearOptions[yearIndex] || "" });
  },
  onAttributeChange(event) {
    const index = Number(event.detail.value);
    if (index === this.data.customAttributeOptions.length) {
      // The final picker row is an action, never a saved motor attribute.
      this.setData({ selectedAttributeIndex: this.data.selectedAttributeIndex });
      return this.promptNewAttribute();
    }
    const value = this.data.customAttributeOptions[index];
    if (!value) return;
    this.setData({ selectedAttributeIndex: index, "form.customAttributes": [value] });
  },
  promptNewAttribute() {
    const userId = store.getCurrentUser().id;
    const form = this.data.form;
    wx.showModal({
      title: "新增属性选项",
      editable: true,
      placeholderText: "输入新选项名称",
      confirmText: "新增选中",
      success: (result) => {
        if (!result.confirm || store.getCurrentUser().id !== userId || !this.data.formVisible || this.data.form !== form) return;
        this.addCustomAttribute(result.content);
      },
    });
  },
  addCustomAttribute(input) {
    const value = String(input || "").trim();
    if (!value) return wx.showToast({ title: "选项名称不能为空", icon: "none" });
    const state = store.getMotorState();
    const options = Array.from(new Set((state.customAttributeOptions || []).concat(this.data.customAttributeOptions, value)));
    try { store.saveMotorState({ ...state, customAttributeOptions: options }); }
    catch (error) { return wx.showToast({ title: "选项保存失败，请重试", icon: "none" }); }
    this.setData({
      customAttributeOptions: options,
      attributePickerOptions: options.concat("＋ 新增选项"),
      finderAttributeOptions: ["不限"].concat(options),
      selectedAttributeIndex: options.indexOf(value),
      "form.customAttributes": [value],
    });
  },
  removeCustomAttribute(event) {
    const value = String(event.currentTarget.dataset.value || "");
    if (this.data.customAttributeOptions.length <= 1) return;
    const options = this.data.customAttributeOptions.filter((item) => item !== value);
    const selected = (this.data.form.customAttributes || [])[0] === value ? "" : (this.data.form.customAttributes || [])[0] || "";
    this.setData({ customAttributeOptions: options, attributePickerOptions: options.concat("＋ 新增选项"), finderAttributeOptions: ["不限"].concat(options), selectedAttributeIndex: Math.max(0, options.indexOf(selected)), "form.customAttributes": selected ? [selected] : [] });
    const state = store.getMotorState(); state.customAttributeOptions = options; store.saveMotorState(state);
  },

  toggleViewMode() {
    this.closeSwipe();
    this.setData({ viewMode: this.data.viewMode === "grid" ? "list" : "grid" });
  },

  openSortPicker() {
    this.setData({ sortVisible: true });
  },

  closeSortPicker() { this.setData({ sortVisible: false }); },

  chooseSort(event) {
    const mode = event.currentTarget.dataset.mode;
    if (!SORT_OPTIONS.some((option) => option.value === mode)) return;
    this.setData({ sortMode: mode, sortVisible: false }, () => this.refresh());
  },

  showMotorDetail(event) {
    const id = Number(event.currentTarget.dataset.id);
    if (this._thumbLongPressId === id) return;
    const motor = store.getMotorState().motors.find((item) => item.id === id);
    if (!motor) return;
    this.closeSwipe();
    this.setData({ viewMode: "list", selectedCategory: String(motor.category || "").trim(), detailsOpenId: id }, () => {
      this.refresh();
      wx.pageScrollTo({ selector: "#motor-card-" + id, offsetTop: -12, duration: 240 });
    });
  },

  openCreate() {
    this.closeSwipe();
    const state = store.getMotorState();
    const id = availableMotorId(state.motors);
    const category = this.data.selectedCategory === null ? "小红" : this.data.selectedCategory;
    this.setData({
      formVisible: true,
      editingId: null,
      formIdText: String(id),
      categoryIndex: Math.max(0, CATEGORY_OPTIONS.findIndex((option) => option.value === category)),
      yearIndex: 0,
      yearOptions: YEAR_OPTIONS[category] || [""],
      customAttributeOptions: this.data.customAttributeOptions,
      attributePickerOptions: this.data.customAttributeOptions.concat("＋ 新增选项"),
      finderAttributeOptions: ["不限"].concat(this.data.customAttributeOptions),
      selectedAttributeIndex: 0,
      newAttribute: "",
      form: {
        category, motorYear: "", customAttributes: [this.data.customAttributeOptions[0]], nickname: "", unloadedRpm: "", loadedRpm: "", current: "", loadedCurrent: "",
        purchaseDate: "", breakInDate: "", activationDate: "",
        breakInMethod: "", uses: "0", notes: "",
      },
    });
  },

  openEdit(event) {
    if (Date.now() < (this._suppressCardTapUntil || 0) && !isExplicitAction(event)) return;
    this.closeSwipe();
    const id = Number(event.currentTarget.dataset.id);
    const motor = store.getMotorState().motors.find((item) => item.id === id);
    if (!motor) return;
    const categoryIndex = Math.max(0, this.data.categoryOptions.findIndex((option) => option.value === (motor.category || "")));
    const yearOptions = YEAR_OPTIONS[motor.category || ""] || [""];
    const yearIndex = Math.max(0, yearOptions.indexOf(motor.motorYear || ""));
    const customAttributes = Array.isArray(motor.customAttributes) ? motor.customAttributes : (motor.constitution ? [motor.constitution] : []);
    const customAttributeOptions = Array.from(new Set(this.data.customAttributeOptions.concat(customAttributes)));
    this.setData({
      formVisible: true,
      editingId: id,
      formIdText: String(id),
      categoryIndex,
      yearOptions,
      yearIndex,
      customAttributeOptions,
      attributePickerOptions: customAttributeOptions.concat("＋ 新增选项"),
      selectedAttributeIndex: Math.max(0, customAttributeOptions.indexOf(customAttributes[0] || "")),
      newAttribute: "",
      form: {
        category: motor.category || "",
        motorYear: motor.motorYear || "",
        customAttributes,
        nickname: motor.nickname || "",
        unloadedRpm: motor.unloadedRpm == null ? "" : String(motor.unloadedRpm),
        loadedRpm: motor.loadedRpm == null ? "" : String(motor.loadedRpm),
        current: motor.current == null ? "" : String(motor.current),
        loadedCurrent: motor.loadedCurrent == null ? "" : String(motor.loadedCurrent),
        purchaseDate: motor.purchaseDate || "",
        breakInDate: motor.breakInDate || "",
        activationDate: motor.activationDate || "",
        breakInMethod: motor.breakInMethod || "",
        uses: String(motor.uses || 0),
        notes: motor.notes || "",
      },
    });
  },

  onFormInput(event) {
    const field = event.currentTarget.dataset.field;
    this.setData({ ["form." + field]: event.detail.value });
  },

  onDateChange(event) {
    const field = event.currentTarget.dataset.field;
    this.setData({ ["form." + field]: event.detail.value });
  },

  closeForm() { this.setData({ formVisible: false }); },
  stopTap() {},

  saveMotor() {
    const state = store.getMotorState();
    const form = this.data.form;
    const number = (value) => value === "" || value == null ? null : Number(value);
    const next = {
      category: String(form.category || "").trim(),
      motorYear: String(form.motorYear || "").trim(),
      customAttributes: Array.isArray(form.customAttributes) ? form.customAttributes : [],
      nickname: String(form.nickname || "").trim(),
      unloadedRpm: number(form.unloadedRpm),
      loadedRpm: number(form.loadedRpm),
      current: number(form.current),
      loadedCurrent: number(form.loadedCurrent),
      purchaseDate: form.purchaseDate || "",
      breakInDate: form.breakInDate || "",
      activationDate: form.activationDate || "",
      breakInMethod: String(form.breakInMethod || "").trim(),
      uses: Math.max(0, Math.floor(Number(form.uses) || 0)),
      notes: String(form.notes || "").trim(),
    };
    if ([next.unloadedRpm, next.loadedRpm, next.current, next.loadedCurrent].some((value) => value != null && (!Number.isFinite(value) || value < 0))) {
      return wx.showToast({ title: "测速数据需为有效非负数值", icon: "none" });
    }
    if (!this.data.editingId && (next.unloadedRpm == null || next.current == null)) {
      return wx.showToast({ title: "新增马达需填写空载转速和空载电流", icon: "none" });
    }
    if (this.data.editingId) {
      const motors = state.motors.map((motor) => {
        if (motor.id !== this.data.editingId) return motor;
        const calibrations = (motor.calibrations || []).slice();
        if ([next.unloadedRpm, next.loadedRpm, next.current, next.loadedCurrent].some((value) => value != null)) {
          const readings = calibrations.filter((item) => !item.excluded && item.unloadedRpm != null).slice(-5).map((item) => item.unloadedRpm);
          const baseline = median(readings);
          const outlier = next.unloadedRpm != null && readings.length >= 3 && baseline > 0 && Math.abs(next.unloadedRpm - baseline) > Math.max(2500, baseline * 0.1);
          calibrations.push({
            id: Date.now(), at: new Date().toISOString(),
            unloadedRpm: next.unloadedRpm, loadedRpm: next.loadedRpm, current: next.current, loadedCurrent: next.loadedCurrent,
            notes: "重新标定", suspectedOutlier: outlier, excluded: outlier,
            outlierReason: outlier ? "与近期中位数偏差较大，请复测确认。" : "",
          });
        }
        return { ...motor, ...next, lastCleanedAtUses: Math.min(motor.lastCleanedAtUses || 0, next.uses), calibrations };
      });
      this.persist(motors);
    } else {
      const id = availableMotorId(state.motors);
      const newMotor = {
        id, ...next, lastCleanedAtUses: 0, needsCleaning: false, calibrations: [],
      };
      if ([next.unloadedRpm, next.loadedRpm, next.current, next.loadedCurrent].some((value) => value != null)) {
        newMotor.calibrations = [{
          id: Date.now(), at: new Date().toISOString(),
          unloadedRpm: next.unloadedRpm, loadedRpm: next.loadedRpm, current: next.current, loadedCurrent: next.loadedCurrent,
          notes: "初始测速", suspectedOutlier: false, excluded: false,
        }];
      }
      // Retain the legacy high-water mark for backup compatibility; allocation uses live records.
      this.persist(state.motors.concat(newMotor), Math.max(state.nextId, id + 1));
    }
    this.setData({ formVisible: false, editingId: null, viewMode: "grid", selectedCategory: next.category, historyOpenId: null, detailsOpenId: null, searchText: "", statusFilter: "all" }, () => this.refresh(null));
    wx.pageScrollTo({ scrollTop: 0, duration: 180 });
    wx.showToast({ title: "档案已保存", icon: "success" });
  },

  changeUses(event) {
    const id = Number(event.currentTarget.dataset.id);
    const step = Number(event.currentTarget.dataset.step);
    const state = store.getMotorState();
    const motors = state.motors.map((motor) => {
      if (motor.id !== id) return motor;
      const uses = Math.max(0, motor.uses + step);
      return { ...motor, uses, lastCleanedAtUses: Math.min(motor.lastCleanedAtUses || 0, uses) };
    });
    this.persist(motors);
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

  onCardLongPress(event) {
    const id = Number(event.currentTarget.dataset.id);
    this.markCleanById(id, true);
  },

  onThumbTouchStart() { this._thumbLongPressId = null; },

  onThumbLongPress(event) {
    const id = Number(event.currentTarget.dataset.id);
    const state = store.getMotorState();
    const motor = state.motors.find((item) => item.id === id);
    if (!motor) return;
    // Keep the release tap from opening the detail page; the next touch resets this.
    this._thumbLongPressId = id;
    const needsCleaning = store.cleanStatus(motor, state.cleanInterval).key !== "due";
    this.persist(state.motors.map((item) => item.id === id ? {
      ...item, needsCleaning,
      lastCleanedAtUses: needsCleaning ? item.lastCleanedAtUses : item.uses,
    } : item));
    if (typeof wx.vibrateShort === "function") wx.vibrateShort({ type: "light" });
    wx.showToast({ title: needsCleaning ? "已标记待清洗" : "已恢复健康状态", icon: "success" });
  },

  markCleanById(id, fromLongPress) {
    const state = store.getMotorState();
    const motor = state.motors.find((item) => item.id === id);
    if (!motor) return;
    if (fromLongPress) {
      const userId = store.getCurrentUser().id;
      return wx.showModal({
        title: "标记待清洗",
        content: "确定将编号 " + id + " 的马达标记为待清洗吗？",
        confirmText: "标记待清洗",
        confirmColor: "#e5bd7d",
        success: (result) => {
          if (!result.confirm || store.getCurrentUser().id !== userId) return;
          const latest = store.getMotorState();
          if (!latest.motors.some((item) => item.id === id)) return;
          this.persist(latest.motors.map((item) => item.id === id ? { ...item, needsCleaning: true } : item));
          wx.showToast({ title: "已标记待清洗", icon: "success" });
        },
      });
    }
    this.persist(state.motors.map((item) => item.id === id ? { ...item, lastCleanedAtUses: item.uses, needsCleaning: false } : item));
    wx.showToast({ title: "已更新清洗周期", icon: "success" });
  },

  deleteMotor(event) {
    const id = Number(event && event.currentTarget && event.currentTarget.dataset.id || this.data.editingId);
    const userId = store.getCurrentUser().id;
    if (!store.getMotorState().motors.some((motor) => motor.id === id)) return;
    wx.showModal({
      title: "删除马达档案",
      content: "确定删除编号 " + id + " 的马达及全部标定记录吗？删除后无法恢复。",
      confirmColor: "#e58f84",
      success: (result) => {
        if (!result.confirm) { this.closeSwipe(); return; }
        if (store.getCurrentUser().id !== userId) return;
        const state = store.getMotorState();
        this.closeSwipe();
        this.setData({ formVisible: false, historyOpenId: this.data.historyOpenId === id ? null : this.data.historyOpenId, detailsOpenId: this.data.detailsOpenId === id ? null : this.data.detailsOpenId });
        this.persist(state.motors.filter((motor) => motor.id !== id));
        wx.showToast({ title: "已删除编号 " + id, icon: "none" });
      },
    });
  },

  toggleHistory(event) {
    if (Date.now() < (this._suppressCardTapUntil || 0) && !isExplicitAction(event)) return;
    this.closeSwipe();
    const id = Number(event.currentTarget.dataset.id);
    const nextId = this.data.historyOpenId === id ? null : id;
    this.setData({ historyOpenId: nextId }, () => this.refresh(nextId));
  },

  toggleDetails(event) {
    if (Date.now() < (this._suppressCardTapUntil || 0) && !isExplicitAction(event)) return;
    this.closeSwipe();
    const id = Number(event.currentTarget.dataset.id);
    this.setData({ detailsOpenId: this.data.detailsOpenId === id ? null : id });
  },

  closeSwipe() {
    this._swipe = null;
    this.setData({ swipeId: null, swipeOffset: 0, swipeDragging: false });
  },

  ignoreCardSwipe() { this._swipe = null; this._suppressCardTapUntil = 0; },

  onCardTouchStart(event) {
    if (event.target && event.target.dataset && event.target.dataset.explicit === "true") {
      this._swipe = null;
      return;
    }
    if (!event.touches || event.touches.length !== 1) { this.closeSwipe(); return; }
    const id = Number(event.currentTarget.dataset.id);
    const touch = event.touches[0];
    const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
    const initialOffset = this.data.swipeId === id ? this.data.swipeOffset : 0;
    this._swipe = { id, x: touch.clientX, y: touch.clientY, axis: null, initialOffset, offset: initialOffset, scale: 750 / (info.windowWidth || 375) };
    if (this.data.swipeId !== id) this.setData({ swipeId: id, swipeOffset: 0, swipeDragging: false });
  },

  onCardTouchMove(event) {
    const gesture = this._swipe;
    if (!gesture) return;
    if (!event.touches || event.touches.length !== 1) { this.onCardTouchCancel(); return; }
    const dx = event.touches[0].clientX - gesture.x;
    const dy = event.touches[0].clientY - gesture.y;
    if (!gesture.axis) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 10) return;
      if (Math.abs(dy) > Math.abs(dx)) gesture.axis = "vertical";
      else if (Math.abs(dx) > Math.abs(dy) * 1.25) gesture.axis = "horizontal";
      else return;
    }
    if (gesture.axis !== "horizontal") return;
    gesture.offset = Math.max(-144, Math.min(144, gesture.initialOffset + dx * gesture.scale));
    this.setData({ swipeId: gesture.id, swipeOffset: Math.round(gesture.offset), swipeDragging: true });
  },

  onCardTouchEnd(event) {
    if (this._swipe && event.changedTouches && event.changedTouches.length) this.onCardTouchMove({ touches: [event.changedTouches[0]] });
    const gesture = this._swipe;
    this._swipe = null;
    if (!gesture) return;
    if (gesture.axis === "vertical") {
      const touch = event.changedTouches && event.changedTouches[0];
      const deltaY = touch ? touch.clientY - gesture.y : 0;
      if (this.data.detailsOpenId === gesture.id && deltaY <= -64) {
        const currentIndex = this.data.visibleMotors.findIndex((motor) => motor.id === gesture.id);
        if (currentIndex >= 0 && this.data.visibleMotors.length > 1) {
          const next = this.data.visibleMotors[(currentIndex + 1) % this.data.visibleMotors.length];
          this.setData({ detailsOpenId: next.id, historyOpenId: null, swipeId: null, swipeOffset: 0, swipeDragging: false }, () => {
            wx.pageScrollTo({ selector: "#motor-card-" + next.id, offsetTop: -12, duration: 220 });
          });
        }
      }
      return;
    }
    if (gesture.axis !== "horizontal") return;
    this._suppressCardTapUntil = Date.now() + 350;
    if (gesture.offset >= 72) {
      this.setData({ swipeId: gesture.id, swipeOffset: 144, swipeDragging: false });
    } else if (gesture.offset <= -72) {
      this.setData({ swipeId: null, swipeOffset: 0, swipeDragging: false, historyOpenId: gesture.id }, () => this.refresh(gesture.id, true));
    } else {
      this.closeSwipe();
    }
  },

  onCardTouchCancel() { this.closeSwipe(); },

  onCardTap() {
    if (Date.now() < (this._suppressCardTapUntil || 0)) return;
    this.closeSwipe();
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
      const pixelRatio = wx.getSystemInfoSync().pixelRatio || 1;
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

  openFinder() {
    this.closeSwipe();
    this.setData({ finderVisible: true, finderError: "", finderResults: [], finder: { notes: "", unloadedRpm: "", loadedRpm: "", category: "", motorYear: "", customAttribute: "" }, finderCategoryIndex: 0, finderYearIndex: 0, finderYearOptions: YEAR_OPTIONS[""], finderAttributeIndex: 0, finderAttributeOptions: ["不限"].concat(this.data.customAttributeOptions), currentIndex: 0, torqueIndex: 0 });
  },
  closeFinder() { this.setData({ finderVisible: false }); },
  onFinderInput(event) {
    const field = event.currentTarget.dataset.field;
    this.setData({ ["finder." + field]: event.detail.value });
  },
  onFinderCategoryChange(event) {
    const categoryIndex = Number(event.detail.value);
    const category = this.data.categoryOptions[categoryIndex].value;
    this.setData({ finderCategoryIndex: categoryIndex, finderYearIndex: 0, finderYearOptions: YEAR_OPTIONS[category] || [""], "finder.category": category, "finder.motorYear": "" });
  },
  onFinderYearChange(event) { this.setData({ finderYearIndex: Number(event.detail.value), "finder.motorYear": this.data.finderYearOptions[Number(event.detail.value)] || "" }); },
  onFinderAttributeChange(event) { const index = Number(event.detail.value); this.setData({ finderAttributeIndex: index, "finder.customAttribute": index > 0 ? this.data.customAttributeOptions[index - 1] : "" }); },
  onCurrentChange(event) { this.setData({ currentIndex: Number(event.detail.value) }); },
  onTorqueChange(event) { this.setData({ torqueIndex: Number(event.detail.value) }); },

  runFinder() {
    const target = this.data.finder.unloadedRpm === "" ? null : Number(this.data.finder.unloadedRpm);
    if (target != null && (!Number.isFinite(target) || target <= 0)) return this.setData({ finderError: "目标空载转速需为有效数值。" });
    const loaded = this.data.finder.loadedRpm === "" ? null : Number(this.data.finder.loadedRpm);
    const finder = this.data.finder;
    const currentCondition = this.data.currentOptions[this.data.currentIndex].value;
    const torqueCondition = this.data.torqueOptions[this.data.torqueIndex].value;
    const motors = store.getMotorState().motors;
    const torqueValues = motors.map(torque).filter((value) => value != null);
    const torqueMidpoint = median(torqueValues);
    const notesQuery = String(finder.notes || "").trim().toLowerCase();
    const candidates = motors
      .filter((motor) => !notesQuery || String(motor.notes || "").toLowerCase().includes(notesQuery))
      .filter((motor) => target == null || (motor.unloadedRpm != null && Math.abs(motor.unloadedRpm - target) <= 1000))
      .filter((motor) => loaded == null || (motor.loadedRpm != null && Math.abs(motor.loadedRpm - loaded) <= 1000))
      .filter((motor) => !finder.category || motor.category === finder.category)
      .filter((motor) => !finder.motorYear || motor.motorYear === finder.motorYear)
      .filter((motor) => !finder.customAttribute || (motor.customAttributes || (motor.constitution ? [motor.constitution] : [])).includes(finder.customAttribute))
      .filter((motor) => currentCondition === "any" || (motor.current != null && motor.current < Number(currentCondition)))
      .filter((motor) => torqueCondition === "any" || (torque(motor) != null && torqueMidpoint != null && (torqueCondition === "high" ? torque(motor) >= torqueMidpoint : torque(motor) < torqueMidpoint)))
      .map((motor) => {
        const differences = target == null ? [0] : [Math.abs(motor.unloadedRpm - target)];
        if (loaded != null) differences.push(Math.abs(motor.loadedRpm - loaded));
        const matchValue = Math.max(0, (1 - differences.reduce((sum, difference) => sum + difference / 1000, 0) / differences.length) * 100);
        return { ...decorateMotor(motor, 10, null), matchValue, matchPercent: Math.round(matchValue) };
      })
      .sort((a, b) => b.matchValue - a.matchValue || a.id - b.id)
      .map(({ matchValue, ...motor }) => motor);
    this.setData({ finderResults: candidates, finderError: candidates.length ? "" : "没有匹配项。试着放宽可选条件。" });
  },

  chooseFinderResult(event) {
    const id = Number(event.currentTarget.dataset.id);
    const motor = store.getMotorState().motors.find((item) => item.id === id);
    if (!motor) return;
    this.setData({ finderVisible: false, statusFilter: "all", searchText: String(id), selectedCategory: String(motor.category || "").trim(), viewMode: "grid" });
    this.refresh();
  },

  ensureDynoClient() {
    if (!this._dyno) {
      this._dyno = new DynoBle(
        wx,
        (snap) => this.onDynoSnapshot(snap),
        () => this.setData({ dynoConnected: false, dynoRunning: false, dynoBusy: false, dynoStatusText: "测速台已断开", dynoLiveText: "" }),
      );
    }
    return this._dyno;
  },

  onDynoSnapshot(snap) {
    const running = snap.state === "unloaded" || snap.state === "loaded";
    const voltText = snap.voltage != null ? ` · ${snap.voltage.toFixed(2)}V` : "";
    let statusText = `测速台已连接${voltText}`;
    let liveText = "";
    if (snap.state === "unloaded") {
      statusText = `空载测速中 ${snap.progress}%${voltText}`;
      liveText = `实时转速 ${displayNumber(snap.liveRpm)} RPM`;
    } else if (snap.state === "loaded") {
      statusText = `负载测速中 ${snap.progress}%${voltText}`;
      liveText = `空载 ${displayNumber(snap.unloadedRpm)} RPM · 实时负载 ${displayNumber(snap.liveRpm)} RPM`;
    } else if (snap.state === "done") {
      statusText = `测速完成${voltText}`;
      liveText = `空载 ${displayNumber(snap.unloadedRpm)} / 负载 ${displayNumber(snap.loadedRpm)} RPM${snap.torqueRatio != null ? ` · 扭力比 ${snap.torqueRatio}%` : ""}`;
      if (this._lastAppliedDynoRunId !== snap.runId) {
        this._lastAppliedDynoRunId = snap.runId;
        const fields = dynoProtocol.toFormFields(snap, this.data.form && this.data.form.notes, this.data.form);
        this.setData({
          "form.unloadedRpm": fields.unloadedRpm,
          "form.current": fields.current,
          "form.loadedRpm": fields.loadedRpm,
          "form.loadedCurrent": fields.loadedCurrent,
          "form.notes": fields.notes,
        });
        wx.showToast({ title: "测速完成，已自动填入", icon: "success" });
      }
    }
    this.setData({ dynoConnected: true, dynoRunning: running, dynoStatusText: statusText, dynoLiveText: liveText });
  },

  async connectDyno() {
    if (this.data.dynoBusy) return;
    const dyno = this.ensureDynoClient();
    this.setData({ dynoBusy: true, dynoStatusText: "正在搜索测速台…" });
    try {
      const devices = await dyno.scan();
      if (!devices.length) {
        this.setData({ dynoBusy: false, dynoStatusText: "未发现测速台，请确认已通电" });
        return;
      }
      this.setData({ dynoStatusText: `正在连接 ${devices[0].name || "测速台"}…` });
      await dyno.connect(devices[0].deviceId);
      this.setData({ dynoBusy: false, dynoConnected: true });
    } catch (error) {
      this.setData({ dynoBusy: false, dynoConnected: false, dynoRunning: false, dynoStatusText: dynoErrorText(error), dynoLiveText: "" });
    }
  },

  async startDynoUnloaded() {
    if (!this._dyno || !this.data.dynoConnected) return;
    try {
      await this._dyno.send("startUnloaded");
    } catch (error) {
      wx.showToast({ title: dynoErrorText(error), icon: "none" });
    }
  },

  async startDynoLoaded() {
    if (!this._dyno || !this.data.dynoConnected) return;
    try {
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
    this.setData({ dynoConnected: false, dynoRunning: false, dynoBusy: false, dynoStatusText: "蓝牙测速台未连接", dynoLiveText: "" });
  },
});
