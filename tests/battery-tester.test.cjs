"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const os = require("node:os");
const fs = require("node:fs");
const { spawnSync } = require("node:child_process");

const battProtocol = require("../wechat-miniprogram/utils/battery-protocol");
const { BatteryBle } = require("../wechat-miniprogram/utils/battery-ble");
const battAnalytics = require("../wechat-miniprogram/utils/battery-analytics");

function makeBattPackets({
  state = 6,
  result = 0,
  flags = 0x13,
  progress = 100,
  batchId = 3,
  revision = 18,
  commandId = 9,
  cellIndex = 7,
  cellCount = 7,
  gridRows = 4,
  gridCols = 6,
  liveVoltageMv = 1629,
  liveCurrentMa = 0,
  vocDeciMv = 16335,
  vLoad2500DeciMv = 13842,
  rBurstDeciMohm = 875,
  rHoldDeciMohm = 996,
  sagDeciMv = 242,
  recDeciMv = 1975,
  i1Ma = 682,
  i2HoldMa = 2675,
  ambientDeciC = 246,
  rankInBatch = 1,
  topPairA = 7,
  topPairB = 4,
  secondPairA = 2,
  secondPairB = 5,
  errorCode = 0,
  topPairLoadMv = 2766,
  topPairSpreadDeciMohm = 12,
  settleRippleDeciMv = 2,
  frameSeq = 5,
} = {}) {
  const raw = new Uint8Array(64);
  const v = new DataView(raw.buffer);
  raw[0] = state;
  raw[1] = result;
  raw[2] = flags;
  raw[3] = progress;
  v.setUint32(4, batchId, true);
  v.setUint32(8, revision, true);
  v.setUint32(12, commandId, true);
  raw[16] = cellIndex;
  raw[17] = cellCount;
  raw[18] = gridRows;
  raw[19] = gridCols;
  v.setInt16(20, liveVoltageMv, true);
  v.setUint16(22, liveCurrentMa, true);
  v.setUint16(24, vocDeciMv, true);
  v.setUint16(26, vLoad2500DeciMv, true);
  v.setUint16(28, rBurstDeciMohm, true);
  v.setUint16(30, rHoldDeciMohm, true);
  v.setUint16(32, sagDeciMv, true);
  v.setUint16(34, recDeciMv, true);
  v.setUint16(36, i1Ma, true);
  v.setUint16(38, i2HoldMa, true);
  v.setInt16(40, ambientDeciC, true);
  raw[42] = rankInBatch;
  raw[43] = topPairA;
  raw[44] = topPairB;
  raw[45] = secondPairA;
  raw[46] = secondPairB;
  raw[47] = errorCode;
  v.setUint16(48, topPairLoadMv, true);
  v.setUint16(50, topPairSpreadDeciMohm, true);
  v.setUint16(52, settleRippleDeciMv, true);
  v.setUint32(60, battProtocol.crc32(raw.slice(0, 60)), true);

  return [0, 1, 2, 3].map((part) => {
    const pkt = new Uint8Array(20);
    pkt.set([0x42, 1, frameSeq, part], 0);
    pkt.set(raw.slice(part * 16, part * 16 + 16), 4);
    return pkt.buffer;
  });
}

test("battery BLE v1 4-packet protocol reassembles out-of-order frames, maps box coordinates, and validates CRC-32", () => {
  const pkts = makeBattPackets();
  const asm = new battProtocol.Assembler();
  assert.equal(asm.push(pkts[3], 100), null);
  assert.equal(asm.push(pkts[1], 105), null);
  assert.equal(asm.push(pkts[0], 110), null);
  const snap = asm.push(pkts[2], 115);

  assert.equal(snap.state, "done");
  assert.equal(snap.adsOk, true);
  assert.equal(snap.inaOk, true);
  assert.equal(snap.newRecord, true);
  assert.equal(snap.cellIndex, 7);
  assert.equal(snap.grid.label, "2排1列");
  assert.equal(snap.voc, 1.6335);
  assert.equal(snap.vLoad2500, 1.3842);
  assert.equal(snap.rBurstMohm, 87.5);
  assert.equal(snap.rHoldMohm, 99.6);
  assert.equal(snap.sagMv, 24.2);
  assert.equal(snap.topPairA, 7);
  assert.equal(snap.topPairB, 4);
  assert.equal(snap.topPairLoadV, 2.766);

  // Command encoding check (setGrid 2x12 = 0x2c)
  const cmd = new Uint8Array(battProtocol.command("setGrid", snap, 55, 0x2c));
  assert.equal(cmd[0], 0x42);
  assert.equal(cmd[1], 1);
  assert.equal(cmd[2], 4);
  assert.equal(cmd[3], 0x2c);

  // Tampered payload must fail CRC-32
  const bad = new Uint8Array(pkts[1].slice(0));
  bad[8] ^= 0x55;
  assert.throws(() => {
    const a2 = new battProtocol.Assembler();
    a2.push(pkts[0], 200);
    a2.push(bad.buffer, 205);
    a2.push(pkts[2], 210);
    a2.push(pkts[3], 215);
  }, /校验失败/);
});

test("BatteryBle connects, sends setGrid/undoLast/resetBatch commands, and streams snapshots", async () => {
  let valueCb = null;
  const snapshots = [];
  const api = {
    openBluetoothAdapter: ({ success }) => success({}),
    createBLEConnection: ({ success }) => success({}),
    getBLEDeviceServices: ({ success }) => success({ services: [{ uuid: battProtocol.SERVICE }] }),
    getBLEDeviceCharacteristics: ({ success }) => success({
      characteristics: [
        { uuid: battProtocol.TX, properties: { notify: true } },
        { uuid: battProtocol.RX, properties: { write: true } },
      ],
    }),
    notifyBLECharacteristicValueChange: ({ success }) => success({}),
    writeBLECharacteristicValue: ({ value, success }) => {
      const cmdView = new DataView(value);
      const bytes = new Uint8Array(value);
      const op = bytes[2];
      const arg0 = bytes[3];
      const cmdId = cmdView.getUint32(12, true);
      success({});
      const pkts = makeBattPackets({
        state: 0,
        commandId: cmdId,
        revision: 20 + op,
        gridRows: op === 4 ? (arg0 >> 4) : 4,
        gridCols: op === 4 ? (arg0 & 0x0f) : 6,
        frameSeq: op + 1,
      });
      setImmediate(() => {
        for (const pkt of pkts) {
          valueCb({ deviceId: "batt-1", serviceId: battProtocol.SERVICE, characteristicId: battProtocol.TX, value: pkt });
        }
      });
    },
    closeBLEConnection: ({ success }) => success({}),
    onBLECharacteristicValueChange: (cb) => { valueCb = cb; },
    offBLECharacteristicValueChange: () => { valueCb = null; },
    onBLEConnectionStateChange: () => {},
    offBLEConnectionStateChange: () => {},
  };

  const client = new BatteryBle(api, (s) => snapshots.push(s), () => {});
  await client.connect("batt-1");
  const updated = await client.send("setGrid", 0x2c);
  assert.equal(updated.gridRows, 2);
  assert.equal(updated.gridCols, 12);
  assert.equal(snapshots.length, 2);
  await client.disconnect();
});

test("battery-analytics identifies Top 1/2 ceiling-lock pairs, flags soft batches with warming targets, and predicts motor track RPM", () => {
  const pack = battAnalytics.generateDemoSam24Pack();
  const res = battAnalytics.analyzeBatch(pack, { gridKey: "4x6" });

  assert.equal(res.totalScanned, 24);
  // Demo pack has strongest outliers at #04 (1排4列) and #19 (4排1列), and weak edge cell at #15
  assert.equal(res.ceilingPair.cellA.index, 4);
  assert.equal(res.ceilingPair.cellB.index, 19);
  assert.equal(res.ceilingPair.cellA.grid.label, "1排4列");
  assert.equal(res.ceilingPair.cellB.grid.label, "4排1列");
  assert.equal(res.dudCells.length, 1);
  assert.equal(res.dudCells[0].index, 15);
  assert.equal(res.softBatchWarn, false);

  // Simulate an older/softer 6-cell batch (~1.330V max vs 1.385V historical ceiling -> softBatchWarn = true!)
  const softCells = [1, 2, 3, 4, 5, 6].map((i) => ({
    index: i,
    voc: 1.622,
    vLoad2500: 1.328 + i * 0.001,
    rHoldMohm: 125 - i * 0.4,
    ambientC: 21.0,
  }));
  const softSummary = battAnalytics.analyzeBatch(softCells, {
    gridKey: "2x6",
    historyBatches: [{ maxVLoad2500: 1.386 }, { maxVLoad2500: 1.384 }],
  });
  assert.equal(softSummary.softBatchWarn, true);
  assert.ok(softSummary.warmDeltaC >= 8 && softSummary.warmDeltaC <= 14);
  assert.match(softSummary.batchVerdict, /偏软/);

  // Coupled motor + battery on-track speed prediction
  const coupled = battAnalytics.predictTrackCoupling(res.ceilingPair, {
    nickname: "主力小红",
    category: "小红",
    testVoltage: 3.0,
    unloadedRpm: 30800,
    current: 0.58,
    loadedRpm: 26200,
    loadedCurrent: 2.20,
  });
  assert.ok(coupled.vMotorClimb >= 2.75 && coupled.vMotorClimb <= 2.86);
  assert.ok(coupled.rpmClimb > 22000 && coupled.rpmCruise > coupled.rpmClimb);
});

test("firmware C++17 batt_core state machine compiles and passes all native tests", () => {
  const fwDir = path.resolve(__dirname, "..", "firmware", "battery-tester");
  const outBin = path.join(os.tmpdir(), `test_batt_core_${process.pid}.out`);
  try {
    const compile = spawnSync(
      "g++",
      ["-std=c++17", "-Wall", "-Wextra", "-Werror", "-I", path.join(fwDir, "include"), path.join(fwDir, "tests", "test_batt_core.cpp"), "-o", outBin],
      { encoding: "utf8" }
    );
    assert.equal(compile.status, 0, compile.stderr || compile.stdout);
    const run = spawnSync(outBin, [], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr || run.stdout);
    assert.match(run.stdout, /ALL BATT_CORE C\+\+17 TESTS PASSED/);
  } finally {
    fs.rmSync(outBin, { force: true });
  }
});
