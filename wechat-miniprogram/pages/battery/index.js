const storage = require("../../utils/storage");
const analytics = require("../../utils/battery-analytics");
const { BatteryBle, errorText } = require("../../utils/battery-ble");

function formatCellView(c) {
  return {
    ...c,
    vocText: Number(c.voc).toFixed(3),
    vLoadText: Number(c.vLoad2500).toFixed(3),
    rBurstText: Number(c.rBurstMohm).toFixed(1),
    rHoldText: Number(c.rHoldMohm).toFixed(1),
    sagText: Math.round(c.sagMv),
  };
}

Page({
  data: {
    bleConnected: false,
    bleBusy: false,
    bleDeviceName: "",
    bleLiveStatus: "未连接硬件（支持单机盲测或蓝牙实时投屏）",
    bleFaultText: "",
    gridPresets: analytics.GRID_PRESETS,
    gridKey: "4x6",
    cells: [],
    historyBatches: [],
    customCeilingV: "",
    summary: null,
    rankedView: [],
    motors: [],
    motorLabels: ["暂不关联车库马达"],
    selectedMotorIdx: 0,
    coupling: null,
    showManualModal: false,
    manualForm: { voc: "1.631", vLoad2500: "1.368", rHoldMohm: "109.5" },
  },

  onLoad() {
    this.lastIngestedKey = "";
    this.ble = new BatteryBle(
      wx,
      (snap) => this.onBleSnapshot(snap),
      () => this.setData({ bleConnected: false, bleDeviceName: "", bleLiveStatus: "测量仪已断开连接" })
    );
    this.reloadFromStorage();
  },

  onShow() {
    this.reloadMotorsOnly();
  },

  onUnload() {
    if (this.ble) this.ble.disconnect();
  },

  reloadMotorsOnly() {
    const motorState = storage.getMotorState();
    const motors = Array.isArray(motorState && motorState.motors) ? motorState.motors : [];
    const motorLabels = ["暂不关联车库马达", ...motors.map((m) => `${m.code || ("#" + m.id)} · ${m.nickname || m.category || "马达"}`)];
    const idx = this.data.selectedMotorIdx < motorLabels.length ? this.data.selectedMotorIdx : 0;
    const summary = this.data.summary;
    const coupling = idx > 0 && summary && summary.ceilingPair
      ? analytics.predictTrackCoupling(summary.ceilingPair, motors[idx - 1])
      : null;
    this.setData({ motors, motorLabels, selectedMotorIdx: idx, coupling });
  },

  reloadFromStorage() {
    const saved = storage.getBatteryState();
    const motorState = storage.getMotorState();
    const motors = Array.isArray(motorState && motorState.motors) ? motorState.motors : [];
    const motorLabels = ["暂不关联车库马达", ...motors.map((m) => `${m.code || ("#" + m.id)} · ${m.nickname || m.category || "马达"}`)];
    this.applyBatchState(saved.cells, saved.gridKey, saved.historyBatches, saved.customCeilingV, motors, motorLabels, 0, false);
  },

  applyBatchState(cells, gridKey, historyBatches, customCeilingV, motorsOverride, labelsOverride, motorIdxOverride, persist = true) {
    const summary = analytics.analyzeBatch(cells, {
      gridKey,
      historyBatches,
      customCeilingV,
    });
    const motors = motorsOverride || this.data.motors;
    const motorLabels = labelsOverride || this.data.motorLabels;
    const selectedMotorIdx = motorIdxOverride != null ? motorIdxOverride : this.data.selectedMotorIdx;
    const coupling = selectedMotorIdx > 0 && summary.ceilingPair
      ? analytics.predictTrackCoupling(summary.ceilingPair, motors[selectedMotorIdx - 1])
      : null;

    const formattedSummary = {
      ...summary,
      maxVText: summary.maxVLoad2500 != null ? summary.maxVLoad2500.toFixed(3) : "--",
      medianVText: summary.medianVLoad2500 != null ? summary.medianVLoad2500.toFixed(3) : "--",
      baselineText: summary.baselineCeilingV.toFixed(3),
    };

    this.setData({
      gridKey: summary.presetKey,
      cells: summary.cells,
      historyBatches,
      customCeilingV,
      summary: formattedSummary,
      rankedView: summary.sortedCells.map(formatCellView),
      motors,
      motorLabels,
      selectedMotorIdx,
      coupling,
    });

    if (persist) {
      storage.saveBatteryState({
        gridKey: summary.presetKey,
        cells: summary.cells,
        historyBatches,
        customCeilingV,
      });
    }
  },

  onBleSnapshot(snap) {
    let statusText = `待放入 5 号干电池（室温 ${snap.ambientC}°C）`;
    if (snap.state === "settling") statusText = `接触静置锁止中（抖动 ${snap.settleRippleMv}mV）...`;
    else if (snap.state === "ocv" || snap.state === "preload" || snap.state === "heavy" || snap.state === "recover") {
      statusText = `2.5A 双阶脉冲采样中 (${snap.progress}%) · ${snap.liveCurrent}A`;
    } else if (snap.state === "done") {
      statusText = `#${snap.cellIndex} 测量完成：@2.5A ${snap.vLoad2500 ? snap.vLoad2500.toFixed(3) : "--"}V / ${snap.rHoldMohm}mΩ`;
    } else if (snap.state === "error") {
      statusText = `安全拦截：${snap.errorText}`;
    }

    this.setData({
      bleLiveStatus: statusText,
      bleFaultText: snap.state === "error" ? snap.errorText : "",
    });

    if (snap.state === "done" && snap.cellIndex > 0 && snap.vLoad2500) {
      const ingestKey = `${snap.batchId}:${snap.cellIndex}:${snap.cellCount}`;
      if (ingestKey === this.lastIngestedKey) return;
      this.lastIngestedKey = ingestKey;

      const nextCells = this.data.cells.filter((c) => c.index !== snap.cellIndex);
      nextCells.push({
        index: snap.cellIndex,
        voc: snap.voc,
        vLoad2500: snap.vLoad2500,
        rBurstMohm: snap.rBurstMohm,
        rHoldMohm: snap.rHoldMohm,
        sagMv: snap.sagMv,
        recMv: snap.recMv,
        ambientC: snap.ambientC,
      });
      nextCells.sort((a, b) => a.index - b.index);
      this.applyBatchState(nextCells, this.data.gridKey, this.data.historyBatches, this.data.customCeilingV);
    }
  },

  async connectOrDisconnectBle() {
    if (this.data.bleBusy) return;
    if (this.data.bleConnected) {
      await this.ble.disconnect();
      this.setData({ bleConnected: false, bleDeviceName: "", bleLiveStatus: "已手动断开测量仪" });
      return;
    }
    this.setData({ bleBusy: true, bleLiveStatus: "正在搜索 Mini4WD-Batt 测量仪..." });
    try {
      const devices = await this.ble.scan();
      if (!devices.length) throw new Error("未搜到测量仪，请确认已插 Type-C 通电且未被其他手机连接");
      const target = devices[0];
      const devName = target.name || target.localName || "Mini4WD-Batt";
      this.setData({ bleLiveStatus: `正在连接 ${devName}...` });
      await this.ble.connect(target.deviceId);
      const preset = analytics.getGridPreset(this.data.gridKey);
      await this.ble.send("setGrid", preset.bleCode).catch(() => {});
      this.setData({
        bleConnected: true,
        bleBusy: false,
        bleDeviceName: devName,
        bleLiveStatus: `已连接 ${devName}，放入电池自动测`,
      });
    } catch (err) {
      this.setData({ bleBusy: false, bleConnected: false, bleLiveStatus: errorText(err) });
      wx.showToast({ title: errorText(err).slice(0, 14), icon: "none" });
    }
  },

  selectGridPreset(event) {
    const key = event.currentTarget.dataset.key;
    const preset = analytics.getGridPreset(key);
    this.applyBatchState(this.data.cells, preset.key, this.data.historyBatches, this.data.customCeilingV);
    if (this.data.bleConnected) {
      this.ble.send("setGrid", preset.bleCode).catch(() => {});
    }
  },

  undoLastCell() {
    if (!this.data.cells.length) return;
    const next = this.data.cells.slice(0, -1);
    this.applyBatchState(next, this.data.gridKey, this.data.historyBatches, this.data.customCeilingV);
    if (this.data.bleConnected) {
      this.ble.send("undoLast").catch(() => {});
    }
  },

  startNewBatch() {
    this.lastIngestedKey = "";
    const preset = analytics.getGridPreset(this.data.gridKey);
    this.applyBatchState([], this.data.gridKey, this.data.historyBatches, this.data.customCeilingV);
    if (this.data.bleConnected) {
      this.ble.send("resetBatch", preset.bleCode).catch(() => {});
    }
  },

  archiveCurrentBatch() {
    const s = this.data.summary;
    if (!s || s.totalScanned < 2 || !s.maxVLoad2500) {
      wx.showToast({ title: "至少测完 2 节再归档", icon: "none" });
      return;
    }
    const entry = {
      id: "b" + Date.now(),
      at: new Date().toISOString().slice(0, 10),
      count: s.totalScanned,
      maxVLoad2500: s.maxVLoad2500,
      medianVLoad2500: s.medianVLoad2500,
    };
    const nextHistory = [entry, ...this.data.historyBatches].slice(0, 30);
    this.applyBatchState(this.data.cells, this.data.gridKey, nextHistory, this.data.customCeilingV);
    wx.showToast({ title: "已更新历史火力基线", icon: "success" });
  },

  loadDemoPack() {
    const demo = analytics.generateDemoSam24Pack();
    this.applyBatchState(demo, "4x6", this.data.historyBatches, this.data.customCeilingV);
  },

  toggleManualModal() {
    this.setData({ showManualModal: !this.data.showManualModal });
  },

  onManualInput(event) {
    const field = event.currentTarget.dataset.field;
    this.setData({ [`manualForm.${field}`]: event.detail.value });
  },

  submitManualCell() {
    const voc = Number(this.data.manualForm.voc);
    const vLoad2500 = Number(this.data.manualForm.vLoad2500);
    const rHoldMohm = Number(this.data.manualForm.rHoldMohm);
    if (!Number.isFinite(voc) || voc < 0.8 || voc > 1.95 || !Number.isFinite(vLoad2500) || vLoad2500 < 0.6 || vLoad2500 > voc) {
      wx.showToast({ title: "请填写合理的干电池电压", icon: "none" });
      return;
    }
    const nextIdx = this.data.cells.length ? Math.max(...this.data.cells.map((c) => c.index)) + 1 : 1;
    const nextCells = [
      ...this.data.cells,
      {
        index: nextIdx,
        voc,
        vLoad2500,
        rHoldMohm: Number.isFinite(rHoldMohm) && rHoldMohm > 10 ? rHoldMohm : ((voc - vLoad2500) / 2.5) * 1000,
      },
    ];
    this.setData({ showManualModal: false });
    this.applyBatchState(nextCells, this.data.gridKey, this.data.historyBatches, this.data.customCeilingV);
  },

  onCustomCeilingInput(event) {
    const val = String(event.detail.value || "").trim();
    this.applyBatchState(this.data.cells, this.data.gridKey, this.data.historyBatches, val);
  },

  onPickMotor(event) {
    const idx = Number(event.detail.value) || 0;
    const summary = this.data.summary;
    const coupling = idx > 0 && summary && summary.ceilingPair
      ? analytics.predictTrackCoupling(summary.ceilingPair, this.data.motors[idx - 1])
      : null;
    this.setData({ selectedMotorIdx: idx, coupling });
  },

  noop() {},
});
