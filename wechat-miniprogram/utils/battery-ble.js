const protocol = require("./battery-protocol");

const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const call = (api, name, args = {}) => new Promise((resolve, reject) => {
  if (typeof api[name] !== "function") return reject(new Error("请在手机微信中使用蓝牙功能"));
  api[name]({ ...args, success: resolve, fail: reject });
});

function errorText(error) {
  const messages = {
    10001: "请打开手机蓝牙，并允许微信使用蓝牙",
    10003: "连接失败，请靠近干电池分选仪重试",
    10006: "分选仪蓝牙已断开，请重新连接",
    10007: "分选仪不支持此指令，请检查固件",
    10009: "此设备不支持低功耗蓝牙",
    10012: "连接超时，请确认分选仪已插 Type-C 通电",
  };
  return messages[error && error.errCode] || (error && error.message) || "蓝牙操作失败，请检查权限后重试";
}

class BatteryBle {
  constructor(api, onSnapshot, onDisconnected) {
    this.api = api;
    this.onSnapshot = onSnapshot;
    this.onDisconnected = onDisconnected;
    this.deviceId = "";
    this.serviceId = "";
    this.rxId = "";
    this.state = null;
    this.serial = Math.floor(Math.random() * 0x7fffffff);
    this.generation = 0;
    this.assembler = new protocol.Assembler();
  }

  async scan() {
    const generation = this.generation;
    await call(this.api, "openBluetoothAdapter");
    if (generation !== this.generation) throw new Error("已取消连接");
    const devices = new Map();
    const found = ({ devices: items }) => (items || []).forEach((d) => {
      if ((d.advertisServiceUUIDs || []).some((u) => same(u, protocol.SERVICE)) || /^Mini4WD-Batt-/.test(d.name || d.localName || "")) {
        devices.set(d.deviceId, d);
      }
    });
    this.api.onBluetoothDeviceFound(found);
    try {
      await call(this.api, "startBluetoothDevicesDiscovery", { services: [protocol.SERVICE], allowDuplicatesKey: false });
      await new Promise((resolve) => { this.scanDone = resolve; this.scanTimer = setTimeout(resolve, 3500); });
      if (generation !== this.generation) throw new Error("已取消连接");
      found(await call(this.api, "getBluetoothDevices"));
      return Array.from(devices.values()).sort((a, b) => (b.RSSI || -100) - (a.RSSI || -100)).slice(0, 6);
    } finally {
      clearTimeout(this.scanTimer);
      this.scanDone = null;
      this.api.offBluetoothDeviceFound(found);
      await call(this.api, "stopBluetoothDevicesDiscovery").catch(() => {});
    }
  }

  async connect(deviceId) {
    if (this.onValue || this.onConnection) this.close();
    const generation = this.generation;
    const check = () => { if (generation !== this.generation) throw new Error("已取消连接"); };
    this.deviceId = deviceId;
    this.onValue = (event) => {
      if (event.deviceId !== this.deviceId || !same(event.serviceId, protocol.SERVICE) || !same(event.characteristicId, protocol.TX)) return;
      let snap;
      try { snap = this.assembler.push(event.value); } catch (_) { return; }
      if (!snap || (this.state && snap.batchId === this.state.batchId && snap.revision < this.state.revision)) return;
      this.state = snap;
      if (this.pending && snap.commandId === this.pending.id) {
        const pending = this.pending;
        this.pending = null;
        clearTimeout(pending.timer);
        if (snap.result) pending.reject(new Error(snap.result === 1 ? "分选仪状态已变化，请重试" : "脉冲进行中暂不支持该操作"));
        else pending.resolve(snap);
      }
      if (typeof this.onSnapshot === "function") this.onSnapshot(snap);
    };
    this.onConnection = (event) => {
      if (event.deviceId !== this.deviceId || event.connected) return;
      this.close();
      if (typeof this.onDisconnected === "function") this.onDisconnected();
    };
    this.api.onBLECharacteristicValueChange(this.onValue);
    this.api.onBLEConnectionStateChange(this.onConnection);
    try {
      await call(this.api, "openBluetoothAdapter"); check();
      await call(this.api, "createBLEConnection", { deviceId, timeout: 10000 }); check();
      const services = await call(this.api, "getBLEDeviceServices", { deviceId }); check();
      const service = services.services.find((s) => same(s.uuid, protocol.SERVICE));
      if (!service) throw new Error("设备固件不匹配，请烧录干电池分选仪程序");
      this.serviceId = service.uuid;
      const characteristics = await call(this.api, "getBLEDeviceCharacteristics", { deviceId, serviceId: this.serviceId }); check();
      const tx = characteristics.characteristics.find((c) => same(c.uuid, protocol.TX) && c.properties.notify);
      const rx = characteristics.characteristics.find((c) => same(c.uuid, protocol.RX) && (c.properties.write || c.properties.writeNoResponse));
      if (!tx || !rx) throw new Error("分选仪蓝牙特征不匹配，请更新固件");
      this.rxId = rx.uuid;
      await call(this.api, "notifyBLECharacteristicValueChange", { deviceId, serviceId: this.serviceId, characteristicId: tx.uuid, state: true }); check();
      await this.send("sync"); check();
    } catch (error) {
      await call(this.api, "closeBLEConnection", { deviceId }).catch(() => {});
      this.close();
      throw error;
    }
  }

  send(op, arg0 = 0) {
    if (!this.deviceId || !this.rxId) return Promise.reject(new Error("请先连接干电池分选仪"));
    if (this.pending) return Promise.reject(new Error("上一条指令正在确认，请稍后"));
    const id = ++this.serial;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.pending || this.pending.id !== id) return;
        this.pending = null;
        reject(new Error("未收到分选仪确认，请重试"));
      }, 3500);
      this.pending = { id, op, resolve, reject, timer };
      call(this.api, "writeBLECharacteristicValue", {
        deviceId: this.deviceId,
        serviceId: this.serviceId,
        characteristicId: this.rxId,
        value: protocol.command(op, this.state, id, arg0),
      }).catch((error) => {
        if (!this.pending || this.pending.id !== id) return;
        clearTimeout(timer);
        this.pending = null;
        reject(error);
      });
    });
  }

  close() {
    ++this.generation;
    clearTimeout(this.scanTimer);
    if (this.scanDone) this.scanDone();
    if (this.pending) {
      clearTimeout(this.pending.timer);
      this.pending.reject(new Error("蓝牙连接已关闭"));
      this.pending = null;
    }
    if (this.onValue) this.api.offBLECharacteristicValueChange(this.onValue);
    if (this.onConnection) this.api.offBLEConnectionStateChange(this.onConnection);
    this.onValue = null;
    this.onConnection = null;
    this.deviceId = "";
    this.serviceId = "";
    this.rxId = "";
    this.state = null;
    this.assembler = new protocol.Assembler();
  }

  async disconnect() {
    const id = this.deviceId;
    this.close();
    if (id) await call(this.api, "closeBLEConnection", { deviceId: id }).catch(() => {});
  }
}

module.exports = { BatteryBle, errorText };
