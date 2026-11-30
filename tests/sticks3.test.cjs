const test = require('node:test');
const assert = require('node:assert/strict');
const protocol = require('../wechat-miniprogram/utils/sticks3-protocol');
const { StickS3 } = require('../wechat-miniprogram/utils/sticks3-ble');

function snapshot({ status = 2, count = 5, raceId = 42, revision = 6, commandId = 0, result = 0 } = {}) {
  const bytes = new Uint8Array(40), v = new DataView(bytes.buffer);
  bytes.set([status, count, 75, result]);
  v.setUint32(4, raceId, true); v.setUint32(8, revision, true);
  v.setUint32(12, status === 0 ? 0 : 6170, true);
  for (let i = 0; i < count; i++) v.setUint32(16 + 4 * i, 1234, true);
  v.setUint32(36, commandId, true);
  return bytes.buffer;
}
function packets(buffer, frame = 7) {
  return [0, 1, 2].map((i) => {
    const body = new Uint8Array(buffer).slice(i * 16, (i + 1) * 16);
    const packet = new Uint8Array(body.length + 4); packet.set([0x35, 1, frame, i]); packet.set(body, 4); return packet.buffer;
  });
}

test('BLE protocol assembles out-of-order <=20 byte packets, never mixes snapshots', () => {
  const a = new protocol.Assembler(), p = packets(snapshot());
  assert.equal(a.push(p[2], 0), null); assert.equal(a.push(p[0], 1), null);
  const state = a.push(p[1], 2); assert.equal(state.elapsedMs, 6170); assert.deepEqual(state.laps, [1234,1234,1234,1234,1234]);
  assert.equal(a.push(p[0], 3), null);
  const q = packets(snapshot({ raceId: 55 }), 8);
  assert.equal(a.push(q[1], 4), null); assert.equal(a.push(q[2], 5), null);
  assert.equal(a.push(q[0], 6).raceId, 55);
  assert.equal(a.push(p[0], 10), null); assert.equal(a.push(p[1], 3000), null); assert.equal(a.push(p[2], 3001), null);
});
test('protocol rejects malformed state, preserves millisecond precision and compatible totals', () => {
  const b = snapshot(); new Uint8Array(b)[1] = 6; assert.throws(() => protocol.decode(b));
  const c = snapshot(); new DataView(c).setUint32(12, 6000, true); assert.throws(() => protocol.decode(c));
  const timer = protocol.toTimer(protocol.decode(snapshot()), 'device-A', 10000);
  assert.equal(timer.laps.reduce((sum,l) => sum+l.durationTenths, 0), 61);
  assert.equal(timer.laps[0].durationMs, 1234); assert.equal(timer.source, 'sticks3');
  assert.equal(timer.finishedAt, new Date(10000).toISOString());
  const cmd = new DataView(protocol.command('lap', { raceId: 42, revision: 2 }, 8));
  assert.equal(cmd.byteLength, 16); assert.equal(cmd.getUint8(2), 2);
  assert.equal(cmd.getUint32(4,true),42); assert.equal(cmd.getUint32(8,true),2); assert.equal(cmd.getUint32(12,true),8);
});

function fakeBLE() {
  let valueHandler, connectionHandler, frame = 0, lastWrite;
  const api = {};
  const ok = (args) => args.success({});
  ['openBluetoothAdapter','createBLEConnection','closeBLEConnection','notifyBLECharacteristicValueChange'].forEach((name) => api[name] = ok);
  api.onBLECharacteristicValueChange = (fn) => valueHandler = fn;
  api.offBLECharacteristicValueChange = (fn) => { if (valueHandler === fn) valueHandler = null; };
  api.onBLEConnectionStateChange = (fn) => connectionHandler = fn;
  api.offBLEConnectionStateChange = (fn) => { if (connectionHandler === fn) connectionHandler = null; };
  api.getBLEDeviceServices = (args) => args.success({ services: [{ uuid: protocol.SERVICE.toUpperCase() }] });
  api.getBLEDeviceCharacteristics = (args) => args.success({ characteristics: [{ uuid: protocol.TX, properties: { notify: true } }, { uuid: protocol.RX, properties: { write: true } }] });
  api.writeBLECharacteristicValue = (args) => {
    lastWrite = args.value; args.success({});
    if (new Uint8Array(args.value)[2] === 0) queueMicrotask(() => emit(snapshot({ commandId: new DataView(args.value).getUint32(12,true) })));
  };
  function emit(buffer, deviceId = 'device-A') {
    packets(buffer, ++frame).forEach((value) => valueHandler && valueHandler({ deviceId, serviceId: protocol.SERVICE, characteristicId: protocol.TX, value }));
  }
  return { api, emit, disconnect() { connectionHandler({ deviceId: 'device-A', connected: false }); }, get lastWrite() { return lastWrite; } };
}
test('BLE discovers capabilities, requires device acknowledgement and rejects stale commands', async () => {
  const f = fakeBLE(), states = []; let disconnected = false;
  const client = new StickS3(f.api, (s) => states.push(s), () => disconnected = true);
  await client.connect('device-A'); assert.equal(states.length, 1);
  const pending = client.send('reset');
  await assert.rejects(client.send('reset'), /上一条/);
  const id = new DataView(f.lastWrite).getUint32(12, true);
  f.emit(snapshot({ commandId: id, result: 1 })); await assert.rejects(pending, /状态已变化/);
  f.emit(snapshot({ revision: 2 })); assert.equal(client.state.revision, 6);
  f.emit(snapshot({ raceId: 99 }), 'another-device'); assert.equal(client.state.raceId, 42);
  const reset = client.send('reset');
  f.emit(snapshot({ status: 0, count: 0, raceId: 99, revision: 0, commandId: new DataView(f.lastWrite).getUint32(12,true) }));
  await reset; assert.equal(client.state.raceId, 99);
  const abandoned = client.send('start'); f.disconnect(); await assert.rejects(abandoned, /已关闭/); assert.equal(disconnected, true);
});

const { saveImportedRecord } = require('../wechat-miniprogram/utils/sticks3-import');
function historyPacket({raceId=8,label='红色一号车'}={}) {
  const b=new Uint8Array(128),v=new DataView(b.buffer),name=Buffer.from(label);
  b[0]=1;b[1]=5;b[2]=name.length;v.setUint32(4,raceId,true);v.setUint32(8,6170,true);
  for(let i=0;i<5;i++)v.setUint32(12+4*i,1234,true);
  b.set([1,2,3,4,5,6],32);b.set(name,48);
  v.setUint32(124,protocol.crc32(b.slice(0,124)),true);
  v.setUint16(38,7,true);v.setUint32(40,123,true);return b;
}
test('history preserves Chinese labels, validates CRC and assembles all eight chunks',()=>{
  const raw=historyPacket(), state=protocol.decodeHistory(raw.buffer);
  assert.equal(state.label,'红色一号车');assert.equal(state.deviceUid,'010203040506');assert.equal(state.commandId,123);
  const a=new protocol.HistoryAssembler(); let assembled;
  for(const part of [7,0,4,1,6,3,2,5]) {
    const b=new Uint8Array(20);b.set([0x36,1,5,part]);b.set(raw.slice(part*16,part*16+16),4);
    assembled=a.push(b.buffer,part);
  }
  assert.equal(assembled.checksum,state.checksum);
  raw[12]^=1;assert.throws(()=>protocol.decodeHistory(raw.buffer),/校验/);
});
test('import is durable, idempotent across OS device IDs, and never trims previous results',()=>{
  let saved={timer:{},records:Array.from({length:150},(_,i)=>({id:'old'+i}))},user='alice';
  const storage={getCurrentUser:()=>({id:user}),getRaceState:()=>structuredClone(saved),saveRaceState:(s)=>saved=structuredClone(s)};
  const record=protocol.decodeHistory(historyPacket().buffer);
  const first=saveImportedRecord(storage,'alice',record,'ios-id',1000);
  assert.equal(first.note,'红色一号车');assert.equal(saved.records.length,151);
  saveImportedRecord(storage,'alice',record,'android-id',2000);assert.equal(saved.records.length,151);
  assert.equal(saved.records.at(-1).finishedAt,new Date(1000).toISOString());
  assert.throws(()=>saveImportedRecord(storage,'alice',{...record,elapsedMs:7000},'ios-id'),/不同成绩/);
  user='bob';assert.throws(()=>saveImportedRecord(storage,'alice',record,'ios-id'),/用户已切换/);
  user='alice';storage.saveRaceState=()=>{};
  assert.throws(()=>saveImportedRecord(storage,'alice',{...record,raceId:9},'ios-id'),/保存校验失败/);
});
