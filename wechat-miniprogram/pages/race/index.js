const storage = require("../../utils/storage");
const stopwatch = require("../../utils/stopwatch");
const { StickS3, errorText } = require("../../utils/sticks3-ble");
const deviceProtocol = require("../../utils/sticks3-protocol");
const { saveImportedRecord } = require("../../utils/sticks3-import");

const ROUND_OPTIONS = ["未选择", "海选", "正赛一轮", "正赛二轮", "正赛三轮", "半决赛", "决赛"];
const LANE_OPTIONS = ["未选择", "1 道", "2 道", "3 道", "4 道", "5 道"];
const emptyTimer = () => ({ status: "idle", elapsedMs: 0, startedAt: 0, finishedAt: "", laps: [] });
const pendingLaps = (count) => Array.from({ length: Math.max(0, 5 - count) }, (_, index) => count + index + 1);
const formatDuration = (tenths) => stopwatch.displayTime(Math.max(0, Number(tenths) || 0) * 100);
const formatLapDuration = (tenths) => ((Math.max(0, Number(tenths) || 0) / 10).toFixed(1));
const lapTenths = (lap) => Number.isFinite(lap.durationMs) ? Math.floor(lap.durationMs / 100) : lap.durationTenths;
const lapMs = (lap) => Number.isFinite(lap.durationMs) ? Number(lap.durationMs) : (Number(lap.durationTenths) || 0) * 100;
const dropIcon = (laps) => {
  if (!Array.isArray(laps) || laps.length < 5) return false;
  const d = laps.map(lapMs);
  return ((d[3] + d[4]) / 2 - (d[1] + d[2]) / 2 >= 120) || (d[4] - d[1] >= 150 && d[1] < d[2] && d[2] < d[3] && d[3] < d[4]);
};
function decorate(records) {
  return records.slice().sort((a, b) => a.durationTenths - b.durationTenths).map((r, index) => {
    const laps = Array.isArray(r.laps) ? r.laps : [];
    const lapTotal = laps.reduce((sum, lap) => sum + (Number(lap.durationTenths) || 0), 0);
    const tenthsList = laps.map((lap) => Math.max(0, Number(lapTenths(lap)) || 0));
    const bestLapText = tenthsList.length ? formatLapDuration(Math.min(...tenthsList)) + "s" : "";
    const avgLapText = tenthsList.length ? formatLapDuration(Math.round(tenthsList.reduce((s, v) => s + v, 0) / tenthsList.length)) + "s" : "";
    const lapItems = laps.map((lap, lapIndex) => {
      const durationTenths = Math.max(0, Number(lap.durationTenths) || 0);
      const relative = durationTenths * laps.length - lapTotal;
      return { lapNumber: lapIndex + 1, timeText: formatLapDuration(lapTenths(lap)), colorClass: relative < 0 ? "lap-below-average" : relative > 0 ? "lap-above-average" : "lap-equal-average" };
    });
    return {
      ...r,
      rank: index + 1,
      timeText: formatDuration(r.durationTenths),
      bestLapText,
      avgLapText,
      dateText: String(r.finishedAt || "").slice(0, 10),
      roundText: r.round || "未选择",
      laneText: r.lane || "未选择",
      lapItems,
      dropIcon: dropIcon(laps),
    };
  });
}
function summary(records, onlyMine = false) {
  const averageNote = onlyMine ? "仅统计我的车" : "按已保存成绩";
  if (!records.length) return { fastestTime: "—", fastestNote: onlyMine ? "暂无我的车成绩" : "暂无成绩", averageTime: "—", averageNote };
  return {
    fastestTime: formatDuration(records[0].durationTenths),
    fastestNote: records[0].note || "未备注",
    averageTime: formatDuration(Math.round(records.reduce((sum, r) => sum + r.durationTenths, 0) / records.length)),
    averageNote,
  };
}

Page({
  data: {
    userName: "",
    status: "idle",
    timeText: "00:00.0",
    lapCount: 0,
    lapTexts: [],
    pendingLaps: pendingLaps(0),
    pressPulse: false,
    finishPulse: false,
    note: "",
    isMyCar: false,
    roundIndex: 0,
    roundOptions: ROUND_OPTIONS,
    laneIndex: 0,
    laneOptions: LANE_OPTIONS,
    records: [],
    visibleRecords: [],
    onlyMine: false,
    recordSwipeId: null,
    recordSwipeOffset: 0,
    fastestTime: "—",
    fastestNote: "暂无成绩",
    averageTime: "—",
    averageNote: "按已保存成绩",
    editingRecordId: "",
    editNote: "",
    editIsMyCar: false,
    editRoundIndex: 0,
    editLaneIndex: 0,
  },
  onShow() {
    this._visible = true;
    const user = storage.getCurrentUser(); const state = storage.getRaceState(); const records = decorate(state.records);
    const visibleRecords = this.data.onlyMine ? records.filter((r) => r.isMyCar) : records;
    this._activeUserId = user.id; this._timer = { ...emptyTimer(), ...state.timer, laps: state.timer.laps || [] };
    this.closeRecordSwipe();
    this.setData({ userName: user.name, status: this._timer.status, lapCount: this._timer.laps.length, lapTexts: this._timer.laps.map((l) => formatLapDuration(lapTenths(l))), pendingLaps: pendingLaps(this._timer.laps.length), records, visibleRecords, ...summary(visibleRecords, this.data.onlyMine) });
    this.renderTime(); this.startTicker();
    this.setData({ deviceMode: this._timer.source === "sticks3" || !!this._lastDevice, deviceConnected: false, deviceBusy: false, deviceMessage: "" });
    if (this._lastDevice && this._deviceUserId === user.id) this.connectDevice(this._lastDevice);
    else if (this._deviceUserId && this._deviceUserId !== user.id) { this._lastDevice = null; this.setData({ deviceMode: false }); }
  },
  clearFeedbackTimers() {
    for (const key of ["_feedbackTimer", "_tapVibrationTimer", "_finishFeedbackTimer", "_finishVib1", "_finishVib2", "_longPressTimer"]) {
      if (this[key]) { clearTimeout(this[key]); this[key] = null; }
    }
  },
  onHide() { this._visible = false; this.clearFeedbackTimers(); this.closeDevice(); this.stopTicker(); this.closeRecordSwipe(); },
  onUnload() { this._visible = false; this.clearFeedbackTimers(); this.closeDevice(); this.stopTicker(); },
  closeDevice() {
    if (this._ble) this._ble.close(); this._ble = null;
    this.setData({ deviceConnected: false, deviceBusy: false, historyBusy: false });
  },
  async chooseDevice() {
    if (this.data.deviceBusy) return;
    if (!this.data.deviceMode && this._timer.status !== "idle") {
      const answer = await new Promise((resolve) => wx.showModal({ title: "连接硬件秒表", content: "连接后将显示设备上的计时，当前未保存的手机计时会被替换。是否继续？", success: resolve, fail: () => resolve({ confirm: false }) }));
      if (!answer.confirm || !this._visible) return;
    }
    this.closeDevice(); this.setData({ deviceBusy: true, deviceMessage: "正在搜索附近的 StickS3…" });
    const ble = this.createDevice();
    try {
      const devices = await ble.scan();
      if (!this._visible || ble !== this._ble) return;
      if (!devices.length) throw new Error("未找到秒表，请确认已开机并长按 StickS3 侧面 B 键开启蓝牙后再试");
      const choice = await new Promise((resolve) => wx.showActionSheet({ itemList: devices.map((d) => (d.name || d.localName || "StickS3") + " · " + d.RSSI + " dBm"), success: resolve, fail: () => resolve(null) }));
      if (!choice || !this._visible || this._ble !== ble) return;
      await this.connectDevice(devices[choice.tapIndex], ble);
    } catch (error) { if (this._visible && this._ble === ble) this.setData({ deviceMessage: errorText(error) }); }
    finally { if (this._visible && this._ble === ble) this.setData({ deviceBusy: false }); }
  },
  createDevice() {
    const ble = new StickS3(wx, (state) => {
      if (this._visible && this._ble === ble && storage.getCurrentUser().id === this._activeUserId) this.receiveDeviceState(state, ble.deviceId);
    }, () => {
      if (this._visible && this._ble === ble) { this.stopTicker(); this.setData({ deviceConnected: false, deviceMessage: "连接已断开，设备继续计时；请重新连接" }); }
    });
    this._ble = ble; return ble;
  },
  async connectDevice(device, existing) {
    if (!existing) this.closeDevice();
    const ble = existing || this.createDevice();
    this._deviceUserId = this._activeUserId;
    this.setData({ deviceBusy: true, deviceMessage: "正在连接并同步…" });
    try {
      await ble.connect(device.deviceId);
      if (!this._visible || this._ble !== ble) return;
      this._lastDevice = device;
      this.setData({ deviceMode: true, deviceConnected: true });
      await this.importDeviceHistory();
    } catch (error) {
      if (this._visible && this._ble === ble) this.setData({ deviceConnected: false, deviceMessage: errorText(error) });
    } finally { if (this._visible && this._ble === ble) this.setData({ deviceBusy: false }); }
  },
  async importDeviceHistory() {
    if(this.data.historyBusy || !this._ble || !this.data.deviceConnected) return;
    const ble=this._ble, userId=this._activeUserId;
    this.setData({historyBusy:true, historyMessage:"正在导入设备缓存…"});
    let count=0;
    try {
      // Bounded to the device capacity; races created during transfer remain for next import.
      for(let i=0;i<50;i++) {
        if(!this._visible || this._ble!==ble || storage.getCurrentUser().id!==userId) throw new Error("导入已暂停，剩余成绩仍保留在设备");
        const record=await ble.send("historyNext");
        if(record.type==="end")break;
        saveImportedRecord(storage,userId,record,ble.deviceId);
        if(!this._visible || this._ble!==ble || storage.getCurrentUser().id!==userId) throw new Error("导入已暂停，重新连接可继续");
        await ble.send("historyAck",{raceId:record.raceId,revision:record.checksum});
        count++;
        this.setData({historyMessage:"已导入并清理 " + count + " 条缓存"});
      }
      if(this._visible)this.setData({historyMessage:count ? "已导入 " + count + " 条，设备对应缓存已清理" : "没有待导入的设备成绩"});
    } catch(error) {
      if(this._visible)this.setData({historyMessage:"导入暂停："+errorText(error)+"。可点击重试。"});
    } finally {
      if(this._visible && storage.getCurrentUser().id===userId) {
        const records=decorate(storage.getRaceState().records);
        const visibleRecords=this.data.onlyMine?records.filter(r=>r.isMyCar):records;
        this.setData({historyBusy:false,records,visibleRecords,...summary(visibleRecords,this.data.onlyMine)});
      }
    }
  },
  receiveDeviceState(state, deviceId) {
    const old = this._timer;
    const timer = deviceProtocol.toTimer(state, deviceId);
    const sameRace = old.source === "sticks3" && old.deviceId === deviceId && old.hardwareRaceId === state.raceId;
    if (sameRace && old.finishedAt) timer.finishedAt = old.finishedAt;
    const changed = !sameRace || old.status !== timer.status || old.laps.length !== timer.laps.length;
    this.setData({ deviceMode: true, deviceConnected: true, deviceMessage: "StickS3 " + state.battery + "%" });
    if (changed) {
      this.persistTimer(timer);
      if (!sameRace) this.setData({ note: "", isMyCar: false, roundIndex: 0, laneIndex: 0 });
      if (timer.status === "finished") { this.triggerFinishFeedback(); wx.pageScrollTo({ selector: "#finish-note", offsetTop: -18, duration: 220 }); }
    } else { this._timer = timer; this.renderTime(); this.startTicker(); }
  },
  async sendDeviceCommand(op) {
    if (!this.data.deviceConnected || !this._ble) { wx.showToast({ title: "请先重新连接 StickS3", icon: "none" }); return false; }
    if (this.data.historyBusy) { wx.showToast({title:"正在导入缓存，请稍后操作",icon:"none"}); return false; }
    if (this.data.deviceCommandBusy) return false;
    this.setData({ deviceCommandBusy: true });
    try { await this._ble.send(op); return true; }
    catch (error) { if (this._visible) wx.showToast({ title: errorText(error), icon: "none" }); return false; }
    finally { this.setData({ deviceCommandBusy: false }); }
  },
  usePhoneTimer() {
    wx.showModal({ title: "切换手机秒表", content: "设备会继续独立计时。当前未保存的显示将清空，已保存成绩保留。", success: (r) => {
      if (!r.confirm) return;
      this.closeDevice(); this._lastDevice = null; this.persistTimer(emptyTimer());
      this.setData({ deviceMode: false, deviceMessage: "", historyMessage: "", note: "", isMyCar: false, roundIndex: 0, laneIndex: 0 });
    } });
  },
  startTicker() { this.stopTicker(); if (this.data.deviceMode && !this.data.deviceConnected) return; if (this._timer.status === "running") this._tickId = setInterval(() => this.renderTime(), 50); },
  stopTicker() { if (this._tickId) clearInterval(this._tickId); this._tickId = null; },
  renderTime() { const text = stopwatch.displayTime(stopwatch.elapsedMs(this._timer, Date.now())); if (text !== this.data.timeText) this.setData({ timeText: text }); },
  persistTimer(timer, callback) {
    if (storage.getCurrentUser().id !== this._activeUserId) return;
    const state = storage.getRaceState(); state.timer = timer; storage.saveRaceState(state); this._timer = timer;
    this.setData({ status: timer.status, lapCount: timer.laps.length, lapTexts: timer.laps.map((l) => formatLapDuration(lapTenths(l))), pendingLaps: pendingLaps(timer.laps.length) }, callback); this.renderTime(); this.startTicker();
  },
  triggerTapFeedback(strength) {
    if (this._feedbackTimer) clearTimeout(this._feedbackTimer);
    this.setData({ pressPulse: true });
    this._feedbackTimer = setTimeout(() => {
      this._feedbackTimer = null;
      this.setData({ pressPulse: false });
    }, 320);
    if (typeof wx.vibrateShort === "function") {
      wx.vibrateShort({ type: "heavy" });
      this._tapVibrationTimer = setTimeout(() => wx.vibrateShort({ type: "heavy" }), 75);
    }
  },
  triggerFinishFeedback() {
    if (this._finishFeedbackTimer) clearTimeout(this._finishFeedbackTimer);
    this.setData({ finishPulse: true });
    this._finishFeedbackTimer = setTimeout(() => { this._finishFeedbackTimer = null; this.setData({ finishPulse: false }); }, 980);
    if (typeof wx.vibrateLong === "function") wx.vibrateLong();
    if (typeof wx.vibrateShort === "function") {
      this._finishVib1 = setTimeout(() => wx.vibrateShort({ type: "heavy" }), 180);
      this._finishVib2 = setTimeout(() => wx.vibrateShort({ type: "heavy" }), 360);
    }
    if (typeof wx.playSystemSound === "function") wx.playSystemSound({ type: "success" });
  },
  onStopwatchTouchStart() {
    this._stopwatchPressStartedAt = Date.now();
    this._longPressFinished = false;
    if (this._longPressTimer) clearTimeout(this._longPressTimer);
    if (this._timer.status === "running") this._longPressTimer = setTimeout(() => {
      if (this._stopwatchPressStartedAt && !this._longPressFinished) {
        this._longPressFinished = true;
        this._ignoreNextTap = true;
        this.finishTimerAt(this._stopwatchPressStartedAt);
      }
    }, 900);
  },
  onStopwatchTouchEnd() {
    if (this._longPressTimer) clearTimeout(this._longPressTimer);
    this._longPressTimer = null;
    if (this._longPressFinished) { this._stopwatchPressStartedAt = 0; this._longPressFinished = false; }
  },
  onStopwatchTouchCancel() {
    if (this._longPressTimer) clearTimeout(this._longPressTimer);
    this._longPressTimer = null;
    this._stopwatchPressStartedAt = 0;
    this._longPressFinished = false;
  },
  finishTimerAt(finishAt) {
    if (this.data.deviceMode) return this.sendDeviceCommand("finish");
    const elapsed = stopwatch.elapsedMs(this._timer, finishAt);
    this.persistTimer({ status: "finished", elapsedMs: elapsed, startedAt: 0, finishedAt: new Date(finishAt).toISOString(), laps: this._timer.laps }, () => {
      this.triggerFinishFeedback();
      wx.pageScrollTo({ selector: "#finish-note", offsetTop: -18, duration: 220 });
    });
  },
  handleMainAction() {
    if (this._ignoreNextTap) { this._ignoreNextTap = false; this._stopwatchPressStartedAt = 0; return; }
    const now = this._stopwatchPressStartedAt || Date.now();
    this._stopwatchPressStartedAt = 0;
    if (now - (this._lastActionAt || 0) < 140) return;
    this._lastActionAt = now;
    if (this._timer.status === "finished") return;
    if (this.data.deviceMode) return this.sendDeviceCommand(this._timer.status === "idle" ? "start" : "lap");
    this.triggerTapFeedback("heavy");
    if (this._timer.status === "idle") return this.persistTimer({ ...emptyTimer(), status: "running", startedAt: now });
    if (this._timer.status !== "running") return;
    const elapsed = stopwatch.elapsedMs(this._timer, now); const previous = this._timer.laps.reduce((sum, l) => sum + l.durationTenths * 100, 0);
    const laps = this._timer.laps.concat({ durationTenths: Math.floor((elapsed - previous) / 100), at: new Date(now).toISOString() }).slice(0, 5); const finished = laps.length === 5;
    this.persistTimer({ status: finished ? "finished" : "running", elapsedMs: elapsed, startedAt: finished ? 0 : now, finishedAt: finished ? new Date(now).toISOString() : "", laps }, () => { if (finished) { this.triggerFinishFeedback(); wx.pageScrollTo({ selector: "#finish-note", offsetTop: -18, duration: 220 }); } });
  },
  resetTimer() {
    if (this.data.deviceMode) {
      wx.showModal({ title: "复位 StickS3", content: "设备当前圈速和未保存成绩会清空。", success: (r) => { if (r.confirm) this.sendDeviceCommand("reset"); } });
      return;
    }
    if (this._timer.status === "idle" && !this._timer.laps.length) return;
    wx.showModal({ title: "复位秒表", content: "当前圈速和未保存成绩会清空。", success: (r) => { if (r.confirm) { this.persistTimer(emptyTimer()); this.setData({ timeText: "00:00.0", note: "", isMyCar: false, roundIndex: 0, laneIndex: 0 }); } } });
  },
  onNoteInput(e) { this.setData({ note: e.detail.value }); }, onMyCarChange(e) { this.setData({ isMyCar: (e.detail.value || []).includes("mine") }); }, onRoundChange(e) { this.setData({ roundIndex: Number(e.detail.value) }); }, onLaneChange(e) { this.setData({ laneIndex: Number(e.detail.value) }); },
  noop() {},
  toggleMineFilter() {
    const onlyMine = !this.data.onlyMine;
    const visibleRecords = onlyMine ? this.data.records.filter((r) => r.isMyCar) : this.data.records;
    this.setData({ onlyMine, visibleRecords, ...summary(visibleRecords, onlyMine) });
  },
  closeRecordSwipe() { this._recordTouch = null; this.setData({ recordSwipeId: null, recordSwipeOffset: 0 }); },
  onRecordTouchStart(event) {
    const touch = event.touches && event.touches[0]; if (!touch) return;
    const id = String(event.currentTarget.dataset.id);
    const startOffset = this.data.recordSwipeId === id ? (Number(this.data.recordSwipeOffset) || 0) : 0;
    this._recordTouch = { id, startX: touch.clientX, startY: touch.clientY, startOffset, moved: false, blocked: false };
    if (this.data.recordSwipeId !== id) this.setData({ recordSwipeId: id, recordSwipeOffset: 0 });
  },
  onRecordTouchMove(event) {
    if (!this._recordTouch) return;
    const touch = event.touches && event.touches[0]; if (!touch) return;
    const dx = touch.clientX - this._recordTouch.startX; const dy = touch.clientY - this._recordTouch.startY;
    if (!this._recordTouch.moved && Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) { this._recordTouch.blocked = true; return; }
    if (Math.abs(dx) < 8 || this._recordTouch.blocked) return;
    this._recordTouch.moved = true;
    const nextOffset = Math.max(-76, Math.min(0, Math.round(this._recordTouch.startOffset + dx)));
    this.setData({ recordSwipeOffset: nextOffset });
  },
  onRecordTouchEnd() {
    if (!this._recordTouch || this._recordTouch.blocked) return this.closeRecordSwipe();
    const { id, moved } = this._recordTouch;
    this._recordTouch = null;
    if (!moved) return;
    if (this.data.recordSwipeOffset <= -32) {
      this.setData({ recordSwipeId: id, recordSwipeOffset: -76 });
    } else {
      this.closeRecordSwipe();
    }
  },
  onRecordTouchCancel() { this.closeRecordSwipe(); },
  ignoreRecordSwipe() { this._recordTouch = null; },
  openEditRecord(event) {
    const id = String(event.currentTarget.dataset.id || "");
    const record = this.data.records.find((item) => String(item.id) === id);
    if (!record) return;
    this.closeRecordSwipe();
    const rIdx = Math.max(0, ROUND_OPTIONS.indexOf(record.round || "未选择"));
    const lIdx = Math.max(0, LANE_OPTIONS.indexOf(record.lane || "未选择"));
    this.setData({
      editingRecordId: id,
      editNote: String(record.note || ""),
      editIsMyCar: Boolean(record.isMyCar),
      editRoundIndex: rIdx,
      editLaneIndex: lIdx,
    });
  },
  closeEditRecord() {
    this.setData({ editingRecordId: "", editNote: "", editIsMyCar: false, editRoundIndex: 0, editLaneIndex: 0 });
  },
  onEditNoteInput(e) { this.setData({ editNote: e.detail.value }); },
  onEditMyCarChange(e) { this.setData({ editIsMyCar: (e.detail.value || []).includes("mine") }); },
  onEditRoundChange(e) { this.setData({ editRoundIndex: Number(e.detail.value) || 0 }); },
  onEditLaneChange(e) { this.setData({ editLaneIndex: Number(e.detail.value) || 0 }); },
  saveEditRecord() {
    const id = String(this.data.editingRecordId || "");
    if (!id || storage.getCurrentUser().id !== this._activeUserId) return;
    const note = String(this.data.editNote || "").trim().slice(0, 60);
    if (!note) return wx.showToast({ title: "请填写车辆备注", icon: "none" });
    const state = storage.getRaceState();
    state.records = state.records.map((item) => String(item.id) === id ? {
      ...item,
      note,
      isMyCar: Boolean(this.data.editIsMyCar),
      round: ROUND_OPTIONS[this.data.editRoundIndex] || "未选择",
      lane: LANE_OPTIONS[this.data.editLaneIndex] || "未选择",
    } : item);
    storage.saveRaceState(state);
    const records = decorate(state.records);
    const visibleRecords = this.data.onlyMine ? records.filter((r) => r.isMyCar) : records;
    this.setData({
      editingRecordId: "",
      records,
      visibleRecords,
      ...summary(visibleRecords, this.data.onlyMine),
    });
    wx.showToast({ title: "备注已更新", icon: "success" });
  },
  deleteRecord(event) {
    const id = String(event.currentTarget.dataset.id); const record = this.data.records.find((item) => String(item.id) === id);
    if (!record) return;
    wx.showModal({ title: "删除完赛记录", content: "确定删除“" + (record.note || "未备注车辆") + "”的成绩吗？", confirmColor: "#e58f84", success: (result) => {
      if (!result.confirm || storage.getCurrentUser().id !== this._activeUserId) return;
      const state = storage.getRaceState(); state.records = state.records.filter((item) => String(item.id) !== id); storage.saveRaceState(state);
      const records = decorate(state.records);
      const visibleRecords = this.data.onlyMine ? records.filter((item) => item.isMyCar) : records;
      this.setData({ records, visibleRecords, ...summary(visibleRecords, this.data.onlyMine), recordSwipeId: null, recordSwipeOffset: 0 });
      wx.showToast({ title: "记录已删除", icon: "none" });
    } });
  },
  clearRecords() {
    if (!this.data.records.length) return;
    wx.showModal({ title: "清空完赛记录", content: "将删除当前用户的全部成绩，且无法恢复。", confirmColor: "#e58f84", success: (result) => {
      if (!result.confirm || storage.getCurrentUser().id !== this._activeUserId) return;
      const state = storage.getRaceState(); state.records = []; storage.saveRaceState(state);
      this.setData({ records: [], visibleRecords: [], ...summary([], this.data.onlyMine), recordSwipeId: null, recordSwipeOffset: 0 });
      wx.showToast({ title: "已清空记录", icon: "none" });
    } });
  },
  saveFinish() {
    const note = String(this.data.note || "").trim().slice(0, 60); if (!note) return wx.showToast({ title: "请填写车辆备注", icon: "none" });
    if (this._timer.status !== "finished" || storage.getCurrentUser().id !== this._activeUserId) return;
    if(this.data.historyBusy)return wx.showToast({title:"正在导入缓存，请稍后保存",icon:"none"});
    const imported = this._timer.source === "sticks3" && storage.getRaceState().records.find(r => r.deviceId === this._timer.deviceId && r.hardwareRaceId === this._timer.hardwareRaceId);
    if(imported) {
      const state=storage.getRaceState();
      state.records=state.records.map(r=>r.id===imported.id?{...r,note,isMyCar:this.data.isMyCar,round:ROUND_OPTIONS[this.data.roundIndex],lane:LANE_OPTIONS[this.data.laneIndex]}:r);
      state.timer=emptyTimer();
      storage.saveRaceState(state);
      this._timer=state.timer;
      this.stopTicker();
      const records=decorate(state.records);
      const visibleRecords=this.data.onlyMine?records.filter(r=>r.isMyCar):records;
      this.setData({status:"idle",timeText:"00:00.0",lapCount:0,lapTexts:[],pendingLaps:pendingLaps(0),note:"",isMyCar:false,roundIndex:0,laneIndex:0,records,visibleRecords,...summary(visibleRecords,this.data.onlyMine)});
      wx.showToast({title:"成绩备注已保存",icon:"success"});
      if(this.data.deviceConnected)this.sendDeviceCommand("reset");
      return;
    }
    const hardwareId = this._timer.source === "sticks3" ? "sticks3:" + this._timer.deviceId + ":" + this._timer.hardwareRaceId : "";
    if (hardwareId && storage.getRaceState().records.some((r) => r.id === hardwareId)) return wx.showToast({ title: "本次成绩已保存，请复位后开始下一次", icon: "none" });
    const state = storage.getRaceState(); state.records = state.records.concat({ id: hardwareId || "race-" + Date.now(), source: hardwareId ? "sticks3" : "phone", deviceId: this._timer.deviceId || "", hardwareRaceId: this._timer.hardwareRaceId, durationMs: state.timer.elapsedMs, durationTenths: Math.floor(state.timer.elapsedMs / 100), laps: state.timer.laps, note, isMyCar: this.data.isMyCar, round: ROUND_OPTIONS[this.data.roundIndex], lane: LANE_OPTIONS[this.data.laneIndex], finishedAt: state.timer.finishedAt }); state.timer = emptyTimer(); storage.saveRaceState(state); this._timer = state.timer; this.stopTicker();
    const records = decorate(state.records);
    const visibleRecords = this.data.onlyMine ? records.filter((r) => r.isMyCar) : records;
    this.setData({ status: "idle", timeText: "00:00.0", lapCount: 0, lapTexts: [], pendingLaps: pendingLaps(0), note: "", isMyCar: false, roundIndex: 0, laneIndex: 0, records, visibleRecords, ...summary(visibleRecords, this.data.onlyMine) }); wx.showToast({ title: "成绩已保存", icon: "success" });
    if (hardwareId && this.data.deviceConnected) this.sendDeviceCommand("reset");
  },
  discardFinish() { this.resetTimer(); },
});
