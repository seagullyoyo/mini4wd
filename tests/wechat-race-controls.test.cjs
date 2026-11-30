const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const root = path.resolve(__dirname, '../wechat-miniprogram');

function setup() {
  const clock = { now: 1000 }, scheduled = new Map(), scrolls = [];
  let nextTimer = 1, page;
  let state = { timer: { status: 'idle', elapsedMs: 0, startedAt: 0, laps: [] }, records: [] };
  const storage = {
    getCurrentUser() { return { id: 'test', name: '测试' }; },
    getRaceState() { return structuredClone(state); },
    saveRaceState(value) { state = structuredClone(value); },
  };
  class TestDate extends Date { static now() { return clock.now; } }
  vm.runInNewContext(fs.readFileSync(path.join(root, 'pages/race/index.js'), 'utf8'), {
    Page(value) { page = value; }, Date: TestDate,
    require(name) { return name.endsWith('storage') ? storage : require(path.resolve(root, 'pages/race', name)); },
    wx: { pageScrollTo(value) { scrolls.push(value); }, showToast() {} },
    setInterval() { return 10000; }, clearInterval() {},
    setTimeout(fn, delay) { const id = nextTimer++; scheduled.set(id, { fn, delay }); return id; },
    clearTimeout(id) { scheduled.delete(id); },
  });
  page.setData = function(values, done) { Object.assign(this.data, values); if (done) done(); };
  page.onShow();
  return { page, clock, scheduled, scrolls, storage };
}

test('the single stopwatch trigger is in a bottom dock, with one usage instruction and content clearance', () => {
  const template = fs.readFileSync(path.join(root, 'pages/race/index.wxml'), 'utf8');
  const styles = fs.readFileSync(path.join(root, 'pages/race/index.wxss'), 'utf8');
  const dock = template.indexOf('class="stopwatch-dock');
  assert.ok(dock > template.indexOf('class="records-heading"'));
  assert.equal((template.match(/bindtap="handleMainAction"/g) || []).length, 1);
  assert.ok(template.indexOf('bindtap="handleMainAction"') > dock);
  const lapPanel = template.indexOf('class="panel race-card"');
  assert.ok(lapPanel > dock && lapPanel < template.indexOf('class="ui-button stopwatch-face'));
  assert.equal((template.match(/class="panel race-card"/g) || []).length, 1);
  assert.equal((template.match(/单击记录圈速 · 长按结束计时/g) || []).length, 1);
  assert.doesNotMatch(template, /计时开始后可点按记录圈速|之后每次记录一圈/);
  assert.match(styles, /\.stopwatch-dock \{[^}]*position: fixed;[^}]*bottom: 0;/);
  assert.match(styles, /\.stopwatch-dock \{[^}]*padding: 16rpx 24rpx 0;/);
  assert.match(styles, /\.race-page \.stopwatch-dock \.stopwatch-face \{[^}]*height: calc\(412rpx \+ env\(safe-area-inset-bottom\)\)/);
  assert.match(styles, /has-stopwatch-dock[^}]*padding-bottom:[^}]*safe-area-inset-bottom/);
  const faceHeight = Number(styles.match(/\.race-page \.stopwatch-dock \.stopwatch-face \{ min-height: (\d+)rpx/)[1]);
  assert.ok(faceHeight >= 370, 'the bottom stopwatch must be at least as tall as the original face');
  assert.ok(Number(styles.match(/\.stopwatch-dock \.stopwatch-orbit \{ width: (\d+)rpx/)[1]) >= 345);
  assert.match(styles, /\.stopwatch-dock\.is-finished \{ position: static;/);
});

test('bottom trigger touch bindings still start the clock and finish exactly five lap intervals', () => {
  const { page, clock, storage, scrolls } = setup();
  const tap = (time) => {
    clock.now = time; page.onStopwatchTouchStart();
    clock.now += 25; page.onStopwatchTouchEnd(); page.handleMainAction();
  };
  tap(1000);
  assert.equal(page.data.status, 'running');
  for (let lap = 1; lap <= 5; lap++) tap(1000 + lap * 1200);
  assert.equal(page.data.status, 'finished');
  assert.equal(page.data.lapCount, 5);
  assert.equal(storage.getRaceState().timer.elapsedMs, 6000);
  assert.deepEqual(storage.getRaceState().timer.laps.map((lap) => lap.durationTenths), [12, 12, 12, 12, 12]);
  assert.equal(scrolls.at(-1).selector, '#finish-note');
});

test('bottom trigger long press finishes at initial contact and does not record an extra release tap', () => {
  const { page, clock, scheduled, storage } = setup();
  page.handleMainAction();
  clock.now = 2500; page.onStopwatchTouchStart();
  clock.now = 3400; scheduled.get(page._longPressTimer).fn();
  page.onStopwatchTouchEnd(); page.handleMainAction();
  assert.equal(page.data.status, 'finished');
  assert.equal(storage.getRaceState().timer.elapsedMs, 1500);
  assert.equal(storage.getRaceState().timer.laps.length, 0);
});

test('hardware snapshots preserve exact laps, save into existing records and block duplicate imports', () => {
  const { page, storage } = setup();
  const state = { status: 'finished', count: 5, raceId: 42, revision: 6, battery: 75, elapsedMs: 6170, laps: [1234,1234,1234,1234,1234] };
  page.receiveDeviceState(state, 'device-A');
  assert.equal(page.data.status, 'finished');
  assert.deepEqual(Array.from(page.data.lapTexts), ['1.2','1.2','1.2','1.2','1.2']);
  page.setData({ note: '测试红车', isMyCar: true });
  let resetCount = 0;
  page.sendDeviceCommand = (op) => { assert.equal(op, 'reset'); resetCount += 1; };
  page.saveFinish();
  const record = storage.getRaceState().records[0];
  assert.equal(record.id, 'sticks3:device-A:42'); assert.equal(record.durationMs, 6170);
  assert.equal(record.durationTenths, 61); assert.equal(record.laps[0].durationMs, 1234);
  assert.equal(record.isMyCar, true); assert.equal(resetCount, 1);
  page.receiveDeviceState(state, 'device-A'); page.setData({ note: '重复' }); page.saveFinish();
  assert.equal(storage.getRaceState().records.length, 1);
});

test('hardware mode delegates commands, never creates phone laps while disconnected', () => {
  const { page } = setup();
  const state = { status: 'running', count: 1, raceId: 42, revision: 2, battery: 75, elapsedMs: 1500, laps: [1234] };
  page.receiveDeviceState(state, 'device-A');
  const ops = [];
  page.sendDeviceCommand = (op) => ops.push(op);
  page.handleMainAction(); page.finishTimerAt(2000);
  assert.deepEqual(ops, ['lap', 'finish']); assert.equal(page._timer.laps.length, 1);
  page.setData({ deviceConnected: false }); page.startTicker(); assert.equal(page._tickId, null);
  page.onHide(); assert.equal(page._visible, false);
});

test('batch import saves before ACK; interrupted ACK can be retried without duplicate records', async()=>{
  const {page,storage}=setup();
  const incoming={type:'record',raceId:8,deviceUid:'010203040506',elapsedMs:6170,laps:[1234,1234,1234,1234,1234],checksum:55,label:'蓝车'};
  let acknowledgements=0,failAck=true;
  page._ble={deviceId:'mock-id',async send(op,target){
    if(op==='historyNext')return acknowledgements?{type:'end'}:incoming;
    assert.equal(op,'historyAck');assert.equal(storage.getRaceState().records.length,1);
    assert.equal(target.revision,55);
    if(failAck)throw new Error('连接中断');acknowledgements++;return {};
  }};
  page.setData({deviceConnected:true});
  await page.importDeviceHistory();assert.equal(acknowledgements,0);assert.equal(storage.getRaceState().records.length,1);
  failAck=false;await page.importDeviceHistory();assert.equal(acknowledgements,1);assert.equal(storage.getRaceState().records.length,1);
});
test('batch import never ACKs a result when local persistence fails', async()=>{
  const {page,storage}=setup(); let ack=false;
  storage.saveRaceState=()=>{throw new Error('disk full');};
  page._ble={deviceId:'mock-id',async send(op){
    if(op==='historyAck'){ack=true;return {};}
    return {type:'record',raceId:9,deviceUid:'010203040506',elapsedMs:1000,laps:[1000],checksum:44,label:''};
  }};
  page.setData({deviceConnected:true}); await page.importDeviceHistory();
  assert.equal(ack,false); assert.match(page.data.historyMessage,/disk full/);
});
