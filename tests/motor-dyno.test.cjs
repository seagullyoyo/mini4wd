"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const dynoProtocol = require("../wechat-miniprogram/utils/dyno-protocol");
const { DynoBle } = require("../wechat-miniprogram/utils/dyno-ble");

function makeSnapshotPackets({
  state = 3, result = 0, flags = 1, progress = 100,
  runId = 5, revision = 12, commandId = 7,
  liveRpm = 0, unloadedRpm = 32100, loadedRpm = 26100,
  unloadedCurrentMa = 630, loadedCurrentMa = 1350, voltageMv = 3000,
  frameSeq = 1,
} = {}) {
  const raw = new Uint8Array(32);
  const v = new DataView(raw.buffer);
  raw[0] = state;
  raw[1] = result;
  raw[2] = flags;
  raw[3] = progress;
  v.setUint32(4, runId, true);
  v.setUint32(8, revision, true);
  v.setUint32(12, commandId, true);
  v.setUint16(16, liveRpm, true);
  v.setUint16(18, unloadedRpm, true);
  v.setUint16(20, loadedRpm, true);
  v.setUint16(22, unloadedCurrentMa, true);
  v.setUint16(24, loadedCurrentMa, true);
  v.setUint16(26, voltageMv, true);
  v.setUint32(28, dynoProtocol.crc32(raw.slice(0, 28)), true);

  const p0 = new Uint8Array(20);
  p0.set([0x44, 1, frameSeq, 0], 0);
  p0.set(raw.slice(0, 16), 4);
  const p1 = new Uint8Array(20);
  p1.set([0x44, 1, frameSeq, 1], 0);
  p1.set(raw.slice(16, 32), 4);
  return [p0.buffer, p1.buffer];
}

test("dyno BLE protocol assembles out-of-order packets, validates CRC-32, and maps form fields", () => {
  const [p0, p1] = makeSnapshotPackets();
  const asm = new dynoProtocol.Assembler();
  assert.equal(asm.push(p1, 100), null);
  const snap = asm.push(p0, 120);
  assert.equal(snap.state, "done");
  assert.equal(snap.unloadedRpm, 32100);
  assert.equal(snap.loadedRpm, 26100);
  assert.equal(snap.unloadedCurrent, 0.63);
  assert.equal(snap.loadedCurrent, 1.35);
  assert.equal(snap.voltage, 3.0);
  assert.equal(snap.torqueRatio, 81.3);

  const fields = dynoProtocol.toFormFields(snap, "新磨合");
  assert.equal(fields.unloadedRpm, "32100");
  assert.equal(fields.current, "0.63");
  assert.equal(fields.loadedRpm, "26100");
  assert.equal(fields.loadedCurrent, "1.35");
  assert.equal(fields.notes, "新磨合；测速台 3.00V 实测");

  // Single-phase loaded run preserves existing unloaded values in form
  const loadedOnly = dynoProtocol.toFormFields(
    { unloadedRpm: 0, unloadedCurrent: null, loadedRpm: 25800, loadedCurrent: 1.42, voltage: 3.0 },
    "测速台 3.00V 实测",
    { unloadedRpm: "32100", current: "0.63", loadedRpm: "", loadedCurrent: "" },
  );
  assert.equal(loadedOnly.unloadedRpm, "32100");
  assert.equal(loadedOnly.current, "0.63");
  assert.equal(loadedOnly.loadedRpm, "25800");
  assert.equal(loadedOnly.loadedCurrent, "1.42");

  // Tampered CRC must throw
  const bad = new Uint8Array(p0.slice(0));
  bad[6] ^= 0xff;
  assert.throws(() => {
    const a2 = new dynoProtocol.Assembler();
    a2.push(bad.buffer, 200);
    a2.push(p1, 210);
  }, /校验失败/);
});

test("DynoBle connects, acknowledges sync/start commands, and streams snapshots", async () => {
  let valueCb = null;
  const snapshots = [];
  const api = {
    openBluetoothAdapter: ({ success }) => success({}),
    createBLEConnection: ({ success }) => success({}),
    getBLEDeviceServices: ({ success }) => success({ services: [{ uuid: dynoProtocol.SERVICE }] }),
    getBLEDeviceCharacteristics: ({ success }) => success({
      characteristics: [
        { uuid: dynoProtocol.TX, properties: { notify: true } },
        { uuid: dynoProtocol.RX, properties: { write: true } },
      ],
    }),
    notifyBLECharacteristicValueChange: ({ success }) => success({}),
    writeBLECharacteristicValue: ({ value, success }) => {
      const cmdView = new DataView(value);
      const op = new Uint8Array(value)[2];
      const cmdId = cmdView.getUint32(12, true);
      success({});
      const [p0, p1] = makeSnapshotPackets({
        state: op === 1 ? 1 : 0,
        commandId: cmdId,
        revision: op + 1,
        progress: op === 1 ? 10 : 0,
        frameSeq: op + 1,
      });
      setImmediate(() => {
        valueCb({ deviceId: "dyno-1", serviceId: dynoProtocol.SERVICE, characteristicId: dynoProtocol.TX, value: p0 });
        valueCb({ deviceId: "dyno-1", serviceId: dynoProtocol.SERVICE, characteristicId: dynoProtocol.TX, value: p1 });
      });
    },
    closeBLEConnection: ({ success }) => success({}),
    onBLECharacteristicValueChange: (cb) => { valueCb = cb; },
    offBLECharacteristicValueChange: () => { valueCb = null; },
    onBLEConnectionStateChange: () => {},
    offBLEConnectionStateChange: () => {},
  };

  const client = new DynoBle(api, (s) => snapshots.push(s), () => {});
  await client.connect("dyno-1");
  const started = await client.send("start");
  assert.equal(started.state, "unloaded");
  assert.equal(snapshots.length, 2);
  await client.disconnect();
});
