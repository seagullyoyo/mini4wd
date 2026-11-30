const protocol = require("./sticks3-protocol");
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const call = (api, name, args = {}) => new Promise((resolve, reject) => {
  if (typeof api[name] !== "function") return reject(new Error("请在手机微信中使用蓝牙功能"));
  api[name]({ ...args, success: resolve, fail: reject });
});
function errorText(error) {
  const messages = { 10001: "请打开手机蓝牙，并允许微信使用蓝牙", 10003: "连接失败，请靠近设备重试", 10006: "设备已断开，请重新连接", 10007: "设备不支持此功能，请检查固件", 10009: "此手机不支持低功耗蓝牙", 10012: "连接超时，请重试" };
  return messages[error && error.errCode] || (error && error.message) || "蓝牙操作失败，请检查权限后重试";
}

class StickS3 {
  constructor(api, onSnapshot, onDisconnected) {
    this.api = api; this.onSnapshot = onSnapshot; this.onDisconnected = onDisconnected;
    this.deviceId = ""; this.state = null; this.serial = Math.floor(Math.random() * 0x7fffffff); this.generation = 0;
    this.assembler = new protocol.Assembler();
    this.historyAssembler = new protocol.HistoryAssembler();
  }
  async scan() {
    const generation = this.generation;
    await call(this.api, "openBluetoothAdapter");
    if (generation !== this.generation) throw new Error("已取消连接");
    const devices = new Map();
    const found = ({ devices: items }) => (items || []).forEach((d) => {
      if ((d.advertisServiceUUIDs || []).some((u) => same(u, protocol.SERVICE)) || /^Mini4WD-S3-/.test(d.name || d.localName || "")) devices.set(d.deviceId, d);
    });
    this.api.onBluetoothDeviceFound(found);
    try {
      await call(this.api, "startBluetoothDevicesDiscovery", { services: [protocol.SERVICE], allowDuplicatesKey: false });
      await new Promise((resolve) => { this.scanDone = resolve; this.scanTimer = setTimeout(resolve, 4500); });
      if (generation !== this.generation) throw new Error("已取消连接");
      found(await call(this.api, "getBluetoothDevices"));
      return Array.from(devices.values()).sort((a, b) => (b.RSSI || -100) - (a.RSSI || -100)).slice(0, 6);
    } finally {
      clearTimeout(this.scanTimer); this.scanDone = null;
      this.api.offBluetoothDeviceFound(found);
      await call(this.api, "stopBluetoothDevicesDiscovery").catch(() => {});
    }
  }
  async connect(deviceId) {
    const generation = this.generation;
    const check = () => { if (generation !== this.generation) throw new Error("已取消连接"); };
    this.deviceId = deviceId;
    this.onValue = (event) => {
      if (event.deviceId !== this.deviceId || !same(event.serviceId, protocol.SERVICE) || !same(event.characteristicId, protocol.TX)) return;
      if(new Uint8Array(event.value)[0] === 0x36) {
        try {
          const record=this.historyAssembler.push(event.value);
          if(record && this.pending && this.pending.op === "historyNext" && this.pending.id===record.commandId) {
            const pending=this.pending;this.pending=null;clearTimeout(pending.timer);pending.resolve(record);
          }
        } catch(error) {
          if(this.pending && this.pending.op === "historyNext") {
            const pending=this.pending;this.pending=null;clearTimeout(pending.timer);pending.reject(error);
          }
        }
        return;
      }
      let state;
      try { state = this.assembler.push(event.value); } catch (_) { return; }
      if (!state || (this.state && state.raceId === this.state.raceId && state.revision < this.state.revision)) return;
      this.state = state;
      if (this.pending && this.pending.op !== "historyNext" && state.commandId === this.pending.id) {
        const pending = this.pending; this.pending = null; clearTimeout(pending.timer);
        if (state.result) pending.reject(new Error(state.result === 1 ? "设备状态已变化，请重试" : "当前状态不支持此操作"));
        else pending.resolve(state);
      }
      this.onSnapshot(state);
    };
    this.onConnection = (event) => {
      if (event.deviceId !== this.deviceId || event.connected) return;
      this.close(); this.onDisconnected();
    };
    this.api.onBLECharacteristicValueChange(this.onValue);
    this.api.onBLEConnectionStateChange(this.onConnection);
    try {
      await call(this.api, "openBluetoothAdapter"); check();
      await call(this.api, "createBLEConnection", { deviceId, timeout: 10000 }); check();
      const services = await call(this.api, "getBLEDeviceServices", { deviceId }); check();
      const service = services.services.find((s) => same(s.uuid, protocol.SERVICE));
      if (!service) throw new Error("设备固件不匹配，请烧录五圈秒表程序");
      this.serviceId = service.uuid;
      const characteristics = await call(this.api, "getBLEDeviceCharacteristics", { deviceId, serviceId: this.serviceId }); check();
      const tx = characteristics.characteristics.find((c) => same(c.uuid, protocol.TX) && c.properties.notify);
      const rx = characteristics.characteristics.find((c) => same(c.uuid, protocol.RX) && c.properties.write);
      if (!tx || !rx) throw new Error("蓝牙特征不匹配，请更新固件");
      this.rxId = rx.uuid;
      await call(this.api, "notifyBLECharacteristicValueChange", { deviceId, serviceId: this.serviceId, characteristicId: tx.uuid, state: true }); check();
      await this.send("sync"); check();
    } catch (error) {
      await call(this.api, "closeBLEConnection", { deviceId }).catch(() => {});
      this.close(); throw error;
    }
  }
  send(op, target) {
    if (!this.deviceId || !this.rxId) return Promise.reject(new Error("请先连接 StickS3"));
    if (this.pending) return Promise.reject(new Error("上一条操作正在确认，请稍后"));
    const id = ++this.serial;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.pending || this.pending.id !== id) return;
        this.pending = null;
        reject(new Error("未收到设备确认，请核对设备状态后重试"));
      }, 3500);
      this.pending = { id, op, resolve, reject, timer };
      call(this.api, "writeBLECharacteristicValue", {
        deviceId: this.deviceId, serviceId: this.serviceId, characteristicId: this.rxId,
        value: protocol.command(op, target || this.state, id),
      }).catch((error) => {
        if (!this.pending || this.pending.id !== id) return;
        clearTimeout(timer); this.pending = null; reject(error);
      });
    });
  }
  close() {
    ++this.generation;
    clearTimeout(this.scanTimer); if (this.scanDone) this.scanDone();
    if (this.pending) { clearTimeout(this.pending.timer); this.pending.reject(new Error("蓝牙连接已关闭")); this.pending = null; }
    if (this.onValue) this.api.offBLECharacteristicValueChange(this.onValue);
    if (this.onConnection) this.api.offBLEConnectionStateChange(this.onConnection);
    if (this.deviceId) call(this.api, "closeBLEConnection", { deviceId: this.deviceId }).catch(() => {});
    this.deviceId = ""; this.rxId = ""; this.state = null;
  }
}
module.exports = { StickS3, errorText };
