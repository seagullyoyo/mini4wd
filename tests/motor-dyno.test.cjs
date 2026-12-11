"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const dynoProtocol = require("../wechat-miniprogram/utils/dyno-protocol");
const { DynoBle } = require("../wechat-miniprogram/utils/dyno-ble");
const analytics = require("../wechat-miniprogram/utils/motor-analytics");

function makeV3Packets({
  state = 4, result = 0, flags = 0x11, progress = 100,
  runId = 15, revision = 33, commandId = 19,
  elapsedCs = 360, liveRpm = 0, liveCurrentMa = 0, liveVibCg = 0,
  unloadedRpm = 30900, unloadedCurrentMa = 590,
  loadedRpm = 0, loadedCurrentMa = 0,
  heavyRpm = 0, heavyCurrentMa = 0,
  coastMs = 1680, steadyVibCg = 14, voltageMv = 3000,
  loadPwmPct = 0, pulseCyclesDone = 4,
  pulseSpreadRpm = 55, revJitterRpm = 48, magnetKeDeci = 925,
  frameSeq = 7,
} = {}) {
  const raw = new Uint8Array(64);
  const v = new DataView(raw.buffer);
  raw[0] = state;
  raw[1] = result;
  raw[2] = flags;
  raw[3] = progress;
  v.setUint32(4, runId, true);
  v.setUint32(8, revision, true);
  v.setUint32(12, commandId, true);
  v.setUint16(16, elapsedCs, true);
  v.setUint16(18, liveRpm, true);
  v.setUint16(20, liveCurrentMa, true);
  v.setUint16(22, liveVibCg, true);
  v.setUint16(24, unloadedRpm, true);
  v.setUint16(26, unloadedCurrentMa, true);
  v.setUint16(28, loadedRpm, true);
  v.setUint16(30, loadedCurrentMa, true);
  v.setUint16(32, heavyRpm, true);
  v.setUint16(34, heavyCurrentMa, true);
  v.setUint16(36, coastMs, true);
  v.setUint16(38, steadyVibCg, true);
  v.setUint16(40, voltageMv, true);
  raw[42] = loadPwmPct;
  raw[43] = pulseCyclesDone;
  v.setUint16(44, pulseSpreadRpm, true);
  v.setUint16(46, revJitterRpm, true);
  v.setUint16(48, magnetKeDeci, true);
  v.setUint32(60, dynoProtocol.crc32(raw.slice(0, 60)), true);

  return [0, 1, 2, 3].map((part) => {
    const pkt = new Uint8Array(20);
    pkt.set([0x44, 3, frameSeq, part], 0);
    pkt.set(raw.slice(part * 16, part * 16 + 16), 4);
    return pkt.buffer;
  });
}

test("dyno BLE v3 4-packet protocol assembles out-of-order frames, validates CRC-32, and maps form fields cleanly", () => {
  const pkts = makeV3Packets({
    loadedRpm: 27100,
    loadedCurrentMa: 2240,
    heavyRpm: 23300,
    heavyCurrentMa: 3850,
    voltageMv: 2990,
  });
  const asm = new dynoProtocol.Assembler();
  assert.equal(asm.push(pkts[2], 100), null);
  assert.equal(asm.push(pkts[0], 110), null);
  assert.equal(asm.push(pkts[3], 120), null);
  const snap = asm.push(pkts[1], 130);

  assert.equal(snap.state, "done");
  assert.equal(snap.inaOk, true);
  assert.equal(snap.imuOk, true);
  assert.equal(snap.unloadedRpm, 30900);
  assert.equal(snap.unloadedCurrent, 0.59);
  assert.equal(snap.loadedRpm, 27100);
  assert.equal(snap.loadedCurrent, 2.24);
  assert.equal(snap.heavyRpm, 23300);
  assert.equal(snap.heavyCurrent, 3.85);
  assert.equal(snap.coastSeconds, 1.68);
  assert.equal(snap.vibrationG, 0.14);
  assert.equal(snap.voltage, 2.99);
  assert.equal(snap.pulseCyclesDone, 4);
  assert.equal(snap.pulseSpreadRpm, 55);
  assert.equal(snap.revJitterRpm, 48);
  assert.equal(snap.magnetKe, 92.5);

  // Hardware revJitterRpm maps to revJitterRpm (not macro trace jitterRpm) and never mutates notes
  const fields = dynoProtocol.toFormFields(snap);
  assert.equal(fields.unloadedRpm, "30900");
  assert.equal(fields.current, "0.59");
  assert.equal(fields.loadedRpm, "27100");
  assert.equal(fields.heavyRpm, "23300");
  assert.equal(fields.testVoltage, "2.99");
  assert.equal(fields.pulseSpreadRpm, "55");
  assert.equal(fields.revJitterRpm, "48");
  assert.equal(fields.jitterRpm, undefined);
  assert.equal(fields.notes, undefined);

  // Encode startUnloaded (op = 4) and startLoaded (op = 5) commands in unified v3 protocol
  const cmdBytes = new Uint8Array(dynoProtocol.command("startUnloaded", snap, 42));
  assert.equal(cmdBytes[0], 0x44);
  assert.equal(cmdBytes[1], 3);
  assert.equal(cmdBytes[2], 4);
  const loadCmd = new Uint8Array(dynoProtocol.command("startLoaded", snap, 43));
  assert.equal(loadCmd[2], 5);

  // Zero spread across 4 pulses (pulseCyclesDone = 4, pulseSpreadRpm = 0) decodes to 0 rather than null
  const [z0, z1, z2, z3] = makeV3Packets({ pulseCyclesDone: 4, pulseSpreadRpm: 0 });
  const zAsm = new dynoProtocol.Assembler();
  zAsm.push(z0); zAsm.push(z1); zAsm.push(z2);
  const zSnap = zAsm.push(z3);
  assert.equal(zSnap.pulseSpreadRpm, 0);

  // Tampered CRC must throw
  const bad = new Uint8Array(pkts[0].slice(0));
  bad[6] ^= 0xff;
  assert.throws(() => {
    const a2 = new dynoProtocol.Assembler();
    a2.push(bad.buffer, 200);
    a2.push(pkts[1], 210);
    a2.push(pkts[2], 220);
    a2.push(pkts[3], 230);
  }, /校验失败/);
});

test("unified 10.5s Stage 1 (4x pulse + steady cruise + coast) and 6s dual-stage load analytics isolate glitches, fade, and foolproof unmeshed load", () => {
  const unlTrace = [];
  for (let i = 0; i <= 90; i += 1) {
    const t = +(i * 0.1).toFixed(1);
    const inPulse = t < 2.25;
    const on = !inPulse || ((t % 0.6) < 0.45);
    const spin = inPulse ? (on ? 31900 : 29200) : 32000;
    const cur = inPulse ? (on ? 1.8 : 0) : 0.60;
    const glitch = t === 5.0;
    unlTrace.push({ t, rpm: glitch ? 31300 : spin, current: glitch ? 0.78 : cur, vib: 0.17 });
  }
  unlTrace.push({ t: 9.2, rpm: 25000, current: 0, vib: 0 });
  unlTrace.push({ t: 10.0, rpm: 15000, current: 0, vib: 0 });
  unlTrace.push({ t: 10.8, rpm: 5000, current: 0, vib: 0 });

  const stats = analytics.analyzeUnloadedTrace(unlTrace);
  // Pulse-prefix chopper (<2.4s) is excluded from steady cruise stats
  assert.equal(stats.rpmMedian, 32000);
  assert.equal(stats.currentMedian, 0.60);
  assert.equal(stats.currentPeak, 0.78);
  assert.equal(stats.jitterRpm, 700);
  assert.equal(stats.glitchPoints.length, 1);
  assert.equal(stats.coastSeconds, 1.60);
  assert.equal(stats.vibrationG, 0.17);

  const diagGlitch = analytics.diagnoseMotor(stats);
  assert.equal(diagGlitch.stabilityKey, "glitch");
  assert.equal(diagGlitch.concentricityKey, "ok");
  assert.match(diagGlitch.humanHeadline, /清洗/);

  // Thermal binding fade trace: RPM drops while current creeps upward across 2.4..9.0s
  const fadeTrace = [];
  for (let i = 24; i <= 90; i += 1) {
    const t = +(i * 0.1).toFixed(1);
    fadeTrace.push({ t, rpm: 32000 - (t - 2.4) * 110, current: 0.60 + (t - 2.4) * 0.018, vib: 0.82 });
  }
  const fadeStats = analytics.analyzeUnloadedTrace(fadeTrace);
  const diagFade = analytics.diagnoseMotor(fadeStats);
  assert.equal(diagFade.stabilityKey, "fade");
  assert.equal(diagFade.concentricityKey, "bad");
  assert.equal(diagFade.healthTone, "bad");

  // Physical foolproof: forgot to push slider to ● Load -> loadedRpm barely dropped
  const unmeshed = analytics.diagnoseMotor({ unloadedRpm: 31800, current: 0.60, loadedRpm: 31550, loadedCurrent: 0.64 });
  assert.equal(unmeshed.loadEngagementSuspect, true);

  // 6s dual-stage load trace
  const loadTrace = [];
  for (let i = 0; i <= 60; i += 1) {
    const t = +(i * 0.1).toFixed(1);
    if (t < 3.0) loadTrace.push({ t, rpm: t < 0.5 ? 20000 : 27100, current: t < 0.5 ? 3.2 : 2.25 });
    else loadTrace.push({ t, rpm: t < 3.4 ? 25000 : 23350, current: t < 3.4 ? 3.0 : 3.86 });
  }
  const lStats = analytics.analyzeLoadedTrace(loadTrace);
  assert.equal(lStats.loadedRpm, 27100);
  assert.equal(lStats.loadedPeakCurrent, 2.25);
  assert.equal(lStats.heavyRpm, 23350);
  assert.equal(lStats.heavyCurrent, 3.86);
});

test("DynoBle connects, acknowledges sync/startUnloaded/startLoaded commands, and streams v3 snapshots", async () => {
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
      const stateByOp = { 0: 0, 4: 1, 5: 3 };
      const pkts = makeV3Packets({
        state: stateByOp[op] || 0,
        commandId: cmdId,
        revision: op + 1,
        progress: op === 0 ? 0 : 10,
        frameSeq: op + 1,
      });
      setImmediate(() => {
        for (const pkt of pkts) {
          valueCb({ deviceId: "dyno-1", serviceId: dynoProtocol.SERVICE, characteristicId: dynoProtocol.TX, value: pkt });
        }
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
  const started = await client.send("startUnloaded");
  assert.equal(started.state, "unloaded");
  const loaded = await client.send("startLoaded");
  assert.equal(loaded.state, "loaded");
  assert.equal(snapshots.length, 3);
  await client.disconnect();
});

test("single-authority motor-analytics computes 0-100 scores, category-aware magnet bands, and 2-point Ra/power", () => {
  const [p0, p1, p2, p3] = makeV3Packets();
  const asm = new dynoProtocol.Assembler();
  asm.push(p0); asm.push(p1); asm.push(p2);
  const snap = asm.push(p3);
  const fields = dynoProtocol.toFormFields(snap);

  // High-precision revJitterRpm drives 转速抖 score while macro jitterRpm still detects brush glitches independently
  const diagStrong = analytics.diagnoseMotor({ ...fields, category: "小红" });
  assert.equal(diagStrong.rpmSpreadScore, 97);
  assert.equal(diagStrong.rpmJitterScore, 98);
  assert.equal(diagStrong.concentricityScore, 97);
  assert.equal(diagStrong.magnetLabel, "强磁饱满");
  assert.equal(diagStrong.resLabel, "极低内阻");

  // Heat-demagnetized Hyper-Dash ("小红"): low Ke = 79.0 mV/kRPM -> flagged bad
  const diagDemag = analytics.diagnoseMotor({
    category: "小红",
    unloadedRpm: 34100,
    current: 0.65,
    magnetKe: 79.0,
    vibrationG: 0.16,
    coastSeconds: 1.55,
  });
  assert.equal(diagDemag.magnetLabel, "弱磁·疑退磁");
  assert.equal(diagDemag.healthTone, "bad");

  // Same Ke = 81.5 mV/kRPM on fewer-turn Mach-Dash ("大红") is strong flux
  const diagMach = analytics.diagnoseMotor({
    category: "大红",
    unloadedRpm: 35500,
    current: 0.72,
    magnetKe: 81.5,
  });
  assert.equal(diagMach.magnetLabel, "强磁饱满");

  // Uncalibrated category ("黄银") reports numeric magnetKe honestly without false "弱磁" label
  const diagUncalibrated = analytics.diagnoseMotor({
    category: "黄银",
    unloadedRpm: 28500,
    current: 0.52,
    magnetKe: 88.0,
  });
  assert.equal(diagUncalibrated.magnetKe, 88.0);
  assert.equal(diagUncalibrated.magnetLabel, "");

  // Two-point electromechanical solver computes Ke, Ra, shaft power (W) & efficiency (%)
  const diagTwoPt = analytics.diagnoseMotor({
    category: "小红",
    testVoltage: 3.00,
    unloadedRpm: 30000,
    current: 0.60,
    loadedRpm: 25500,
    loadedCurrent: 2.20,
  });
  assert.ok(diagTwoPt.magnetKe >= 94.0 && diagTwoPt.magnetKe <= 95.5);
  assert.ok(diagTwoPt.internalResMohm >= 260 && diagTwoPt.internalResMohm <= 272);
  assert.ok(diagTwoPt.peakPowerW > 3.2 && diagTwoPt.efficiencyPct > 50);
});
