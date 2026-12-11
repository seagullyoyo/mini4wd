const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..', 'wechat-miniprogram');

function setup(motors = []) {
  const saved = new Map();
  const dialogs = [];
  const actions = [];
  const scrolls = [];
  const wx = {
    getStorageSync(key) { return saved.has(key) ? structuredClone(saved.get(key)) : ''; },
    setStorageSync(key, value) { saved.set(key, structuredClone(value)); },
    getWindowInfo() { return { windowWidth: 375 }; },
    showModal(options) { dialogs.push(options); },
    showActionSheet(options) { actions.push(options); },
    showToast() {},
    pageScrollTo(options) { scrolls.push(options); },
    createSelectorQuery() { return { in() { return this; }, select() { return this; }, fields() { return this; }, exec(callback) { callback([]); } }; },
  };
  const storageModule = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'utils/storage.js'), 'utf8'), { wx, module: storageModule });
  const store = storageModule.exports;
  const state = store.getMotorState();
  state.motors = motors.map((motor) => ({ uses: 0, lastCleanedAtUses: 0, needsCleaning: false, calibrations: [], ...motor }));
  state.nextId = Math.max(1, ...motors.map((motor) => motor.id + 1));
  store.saveMotorState(state);
  let page;
  vm.runInNewContext(fs.readFileSync(path.join(root, 'pages/motors/index.js'), 'utf8'), {
    wx, require(name) { return name.endsWith('/storage') ? store : require(path.join(root, 'utils', name.split('/').pop() + '.js')); }, Page(value) { page = value; },
  });
  page.setData = function (values, callback) {
    for (const [key, value] of Object.entries(values)) {
      const keys = key.split('.'); let target = this.data;
      for (const part of keys.slice(0, -1)) target = target[part];
      target[keys[keys.length - 1]] = value;
    }
    if (callback) callback();
  };
  page.onShow();
  return { page, store, dialogs, actions, scrolls };
}
const eventFor = (id) => ({ currentTarget: { dataset: { id } } });

test('new motor form defaults activationDate to today, omits tier/break-in clutter, and supports save-and-next batch entry', () => {
  const { page, store } = setup([{ id: 2, category: '小红', unloadedRpm: 31000, current: 0.6 }]);
  page.openCreate();
  assert.equal(page.data.formIdText, '3');
  assert.equal(page.data.nextBatchIdText, '4');
  assert.match(page.data.form.activationDate, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(page.data.formAgeText, '新启用');

  page.selectFormCategory({ currentTarget: { dataset: { category: '小红' } } });
  page.selectFormYear({ currentTarget: { dataset: { year: 'jc2025' } } });
  page.setData({ 'form.unloadedRpm': '31900', 'form.current': '0.59', 'form.loadedRpm': '27100', 'form.heavyRpm': '23400' });
  page.saveMotorAndNext();

  // Motor #3 saved; form stays open at next monotonic id #4, inheriting category & year!
  assert.equal(page.data.formVisible, true);
  assert.equal(page.data.formIdText, '4');
  assert.equal(page.data.nextBatchIdText, '5');
  assert.equal(page.data.form.category, '小红');
  assert.equal(page.data.form.motorYear, 'jc2025');
  assert.equal(page.data.form.unloadedRpm, '');

  const savedFirst = store.getMotorState().motors.find((m) => m.id === 3);
  assert.equal(savedFirst.unloadedRpm, 31900);
  assert.equal(savedFirst.heavyRpm, 23400);
  assert.deepEqual(savedFirst.customAttributes, []);
});

test('spoken natural-language finder parses Chinese RPM, year, low current, high torque, concentricity and removable chips', () => {
  const { page } = setup([
    { id: 2, category: '小红', motorYear: 'jc2020', unloadedRpm: 30180, loadedRpm: 26320, heavyRpm: 23050, current: 0.55, vibrationG: 0.15 },
    { id: 5, category: '小红', motorYear: 'tmac2020', unloadedRpm: 29760, loadedRpm: 25480, heavyRpm: 22100, current: 0.59, vibrationG: 0.19 },
    { id: 8, category: '小红', motorYear: 'jc2020', unloadedRpm: 30400, loadedRpm: 24500, heavyRpm: 20600, current: 0.76, vibrationG: 0.29 },
    { id: 3, category: '小红', motorYear: 'jc2025', unloadedRpm: 32450, loadedRpm: 27400, heavyRpm: 23500, current: 0.60, vibrationG: 0.14 },
    { id: 9, category: '小红', motorYear: 'jc2025', unloadedRpm: 32300, loadedRpm: 27100, heavyRpm: 23200, current: 0.62, vibrationG: 0.55, driftRpm: -560, driftCurrent: 0.11 },
  ]);

  page.openFinder();
  page.onFinderInput({
    currentTarget: { dataset: { field: 'query' } },
    detail: { value: '30000转左右，电流小、扭力大的2020马达' },
  });

  // Matches both jc2020 & tmac2020 around 30,000 RPM, ranking low-current high-torque #2 first and high-current #8 last
  assert.deepEqual(Array.from(page.data.finderResults, (m) => m.id), [2, 5, 8]);
  assert.equal(page.data.finderChips.length, 4);

  // Dismissing the 'year' chip relaxes the 2020 constraint without clearing the spoken input
  page.dismissFinderChip({ currentTarget: { dataset: { key: 'year' } } });
  assert.equal(page.data.finderChips.some((c) => c.key === 'year'), false);

  // Test spoken Chinese numerals + concentricity ("不震手") + excludeBad
  page.onFinderInput({
    currentTarget: { dataset: { field: 'query' } },
    detail: { value: '3万2以上、不震手的小红' },
  });
  assert.deepEqual(Array.from(page.data.finderResults, (m) => m.id), [3]);
});

test('omnibox focus and keyboard voice dictation handle thousands commas, Chinese hundreds, and spoken filler words', () => {
  const { page } = setup([
    { id: 1, category: '小红', motorYear: 'jc2020', unloadedRpm: 30120, loadedRpm: 26200, heavyRpm: 23000, current: 0.56, vibrationG: 0.14 },
    { id: 2, category: '小红', motorYear: 'jc2025', unloadedRpm: 31650, loadedRpm: 27100, heavyRpm: 23300, current: 0.61, vibrationG: 0.16 },
  ]);

  page.openFinder();
  page.focusFinderInput();
  assert.equal(page.data.finderInputFocused, true);
  page.onFinderInputBlur();
  assert.equal(page.data.finderInputFocused, false);

  // Simulate iOS/WeChat keyboard voice dictation with filler phrase, thousands comma ("30,000") and trailing period
  page.onFinderInput({
    currentTarget: { dataset: { field: 'query' } },
    detail: { value: '帮我找一颗30,000转左右，电流小、扭力大的2020马达。' },
  });
  assert.deepEqual(Array.from(page.data.finderResults, (m) => m.id), [1]);
  assert.equal(page.data.finderChips.some((c) => c.key === 'keyword'), false);

  // Simulate full Chinese spoken hundreds ("三万一千五百转以上不震手的小红！")
  page.onFinderInput({
    currentTarget: { dataset: { field: 'query' } },
    detail: { value: '来一颗三万一千五百转以上、不震手的小红！' },
  });
  assert.deepEqual(Array.from(page.data.finderResults, (m) => m.id), [2]);

  // Conversational ASR sentence with ungrounded words ("立交桥场地", "给力") + synonyms ("扭矩大", "耗电低", "25年") never hits a false 0-result wall
  page.onFinderInput({
    currentTarget: { dataset: { field: 'query' } },
    detail: { value: '今天去立交桥场地比赛，挑颗25年扭矩大、耗电低又给力的小红吧' },
  });
  assert.equal(page.data.finderResults[0].id, 2);
  assert.equal(page.data.finderResults[0].approximate, false);
  assert.match(page.data.finderFallbackHint, /立交桥场地/);

  // RPM range ("3万到3万1之间") + spoken decimal amps ("电流零点六安以内")
  page.onFinderInput({
    currentTarget: { dataset: { field: 'query' } },
    detail: { value: '3万到3万1之间、电流零点六安以内的小红' },
  });
  assert.deepEqual(Array.from(page.data.finderResults, (m) => m.id), [1]);

  // Over-constrained query ("34800转以上的2020小红") gracefully soft-relaxes to closest candidates instead of 0-result dead end
  page.onFinderInput({
    currentTarget: { dataset: { field: 'query' } },
    detail: { value: '34800转以上的2020小红' },
  });
  assert.ok(page.data.finderResults.length >= 1);
  assert.equal(page.data.finderResults[0].approximate, true);
  assert.match(page.data.finderFallbackHint, /接近程度/);
});

test('loaded current is saved, recalibrated, cleared and sorted with missing values last', () => {
  const { page, store } = setup([{ id: 1, loadedCurrent: 1.201, current: .6, uses: 7 }, { id: 2, loadedCurrent: 1.2 }, { id: 3 }, { id: 4, loadedCurrent: 0 }]);
  page.chooseSort({ currentTarget: { dataset: { mode: 'loadedCurrent-asc' } } });
  assert.deepEqual(Array.from(page.data.visibleMotors, motor => motor.id), [4, 2, 1, 3]);
  page.openEdit(eventFor(1));
  assert.equal(page.data.form.loadedCurrent, '1.201');
  page.setData({ 'form.loadedCurrent': '1.4' });
  page.saveMotor();
  let motor = store.getMotorState().motors[0];
  assert.equal(motor.loadedCurrent, 1.4);
  assert.equal(motor.current, .6);
  assert.equal(motor.uses, 7);
  assert.equal(motor.calibrations.at(-1).loadedCurrent, 1.4);
  page.openEdit(eventFor(1));
  page.setData({ 'form.loadedCurrent': '-1' });
  page.saveMotor();
  assert.equal(store.getMotorState().motors[0].loadedCurrent, 1.4);
  page.setData({ 'form.loadedCurrent': '' });
  page.saveMotor();
  page.onShow();
  assert.equal(store.getMotorState().motors[0].loadedCurrent, null);
  page.openCreate();
  page.setData({ 'form.unloadedRpm': '31000', 'form.current': '0.6', 'form.loadedCurrent': '1.25' });
  page.saveMotor();
  assert.equal(store.getMotorState().motors.at(-1).loadedCurrent, 1.25);
  const template = fs.readFileSync(path.join(root, 'pages/motors/index.wxml'), 'utf8');
  const form = template.slice(template.indexOf('class="modal-sheet motor-form"'), template.indexOf('class="modal-sheet finder-sheet"'));
  const fields = Array.from(form.matchAll(/data-field="(unloadedRpm|current|loadedRpm|loadedCurrent|heavyRpm|heavyCurrent)"/g), match => match[1]);
  assert.deepEqual(fields, ['unloadedRpm', 'current', 'loadedRpm', 'loadedCurrent', 'heavyRpm', 'heavyCurrent']);
  assert.doesNotMatch(form, /onAttributeChange|attribute-manage|attribute-add|data-field="uses"/);
});

test('entering motor management migrates notes to persistent loaded current and respects later clearing', () => {
  const { page, store } = setup([{ id: 1, notes: '负载电流1.2', current: .6 }]);
  const key = store.toolKey(store.getCurrentUser().id, 'motor-manager');
  assert.equal(store.read(key).motors[0].loadedCurrent, 1.2);
  assert.equal(page.data.motors[0].loadedCurrentText, '1.2');
  page.openEdit(eventFor(1));
  page.setData({ 'form.loadedCurrent': '' });
  page.saveMotor();
  page.onShow();
  assert.equal(store.read(key).motors[0].loadedCurrent, null);
  assert.equal(store.read(key).motors[0].notes, '负载电流1.2');
});

test('legacy notes migrate once across local users without changing notes, measurements or histories', () => {
  const { store } = setup();
  const legacy = [
    { id: 1, notes: '负载电流1.2', current: .6, calibrations: [{ id: 7, current: .5 }] },
    { id: 2, notes: '1.3' },
    { id: 3, notes: '负载电流：1.4 A，备用' },
    { id: 4, notes: '负载电流1.5', loadedCurrent: 1.8 },
    { id: 5, notes: '负载电流1.5', loadedCurrent: null },
    { id: 6, notes: '负载电流1.2-1.4' },
  ];
  store.saveMotorState({ ...store.getMotorState(), motors: legacy });
  const firstUser = store.getCurrentUser().id;
  store.addUser('迁移测试');
  store.saveMotorState({ ...store.getMotorState(), motors: [{ id: 1, notes: '负载电流：１．６A' }] });
  assert.equal(store.migrateMotorLoadedCurrents(), 4);
  const migrated = store.read(store.toolKey(firstUser, 'motor-manager')).motors;
  assert.deepEqual(Array.from(migrated, motor => motor.loadedCurrent), [1.2, 1.3, 1.4, 1.8, null, null]);
  assert.deepEqual(Array.from(migrated, motor => motor.notes), legacy.map(motor => motor.notes));
  assert.equal(migrated[0].current, .6);
  assert.equal(JSON.stringify(migrated[0].calibrations), JSON.stringify(legacy[0].calibrations));
  assert.equal(store.getMotorState().motors[0].loadedCurrent, 1.6);
  assert.equal(store.migrateMotorLoadedCurrents(), 0);
  for (const notes of ['2025', '电流0.6', '负载电流1.2/1.3', '负载电流1.2，负载电流1.3', '负载电流-1', '负载电流1.2mA', '负载电流1.2e3', '1.2 1.3']) {
    assert.equal(store.loadedCurrentFromNotes(notes), null, notes);
  }
});

test('motor IDs start at one, display without prefixes and search by exact number', () => {
  const { page, store } = setup();
  page.openCreate();
  page.setData({ 'form.unloadedRpm': '30000', 'form.current': '0.6' });
  assert.equal(page.data.formIdText, '1');
  page.saveMotor();
  page.openCreate(); page.setData({ 'form.unloadedRpm': '31000', 'form.current': '0.62' }); page.saveMotor();
  assert.deepEqual(Array.from(store.getMotorState().motors, (motor) => motor.id), [1, 2]);
  const state = store.getMotorState();
  state.motors.push({ id: 10, nickname: 'motor', notes: '备用', uses: 0 });
  store.saveMotorState(state);
  page.showCategories();
  page.onSearch({ detail: { value: '1' } });
  assert.deepEqual(Array.from(page.data.visibleMotors, (motor) => motor.id), [1]);
  assert.equal(page.data.visibleMotors[0].idText, '1');
  page.onSearch({ detail: { value: 'M-010' } });
  assert.equal(page.data.visibleMotors[0].id, 10);
  page.onSearch({ detail: { value: '备用' } });
  assert.equal(page.data.visibleMotors[0].id, 10);
  page.chooseFinderResult(eventFor(2));
  assert.equal(page.data.detailVisible, true);
  assert.equal(page.data.detailId, 2);
});

test('new motor requires unloaded RPM and current while optional fields may stay blank', () => {
  const { page, store } = setup();
  page.openCreate();
  page.saveMotor();
  assert.equal(store.getMotorState().motors.length, 0);
  page.setData({ 'form.unloadedRpm': '30000', 'form.current': '0.58' });
  page.saveMotor();
  const motor = store.getMotorState().motors[0];
  assert.equal(motor.unloadedRpm, 30000);
  assert.equal(motor.current, 0.58);
  assert.equal(motor.loadedRpm, null);
});

test('delete confirmation cancellation preserves all data', () => {
  const { page, store, dialogs } = setup([{ id: 1 }, { id: 2 }]);
  page.deleteMotor(eventFor(1));
  assert.match(dialogs[0].content, /编号 1/);
  dialogs[0].success({ confirm: false });
  assert.equal(store.getMotorState().motors.length, 2);
});

test('confirmed deletion retires its number and assigns the next monotonic ID without changing remaining records', () => {
  const { page, store, dialogs } = setup([{ id: 1 }, { id: 2 }]);
  page.deleteMotor(eventFor(2));
  dialogs[0].success({ confirm: true });
  assert.deepEqual(Array.from(store.getMotorState().motors, (motor) => motor.id), [1]);
  assert.equal(store.getMotorState().nextId, 3);
  page.openCreate();
  assert.equal(page.data.formIdText, '3');
  const retained = JSON.stringify(store.getMotorState().motors[0]);
  page.setData({ 'form.unloadedRpm': '31000', 'form.current': '0.6' });
  page.saveMotor();
  assert.deepEqual(Array.from(store.getMotorState().motors, motor => motor.id), [1, 3]);
  assert.equal(JSON.stringify(store.getMotorState().motors[0]), retained);
  assert.equal(store.getMotorState().motors[1].calibrations.length, 1);
  assert.equal(store.getMotorState().nextId, 4);
});

test('new motors continue monotonically from nextId across categories without filling gaps', () => {
  const { page, store } = setup([{ id: 1, category: '大红' }, { id: 3, category: '黄银' }, { id: 5, category: '小红' }]);
  store.saveMotorState({ ...store.getMotorState(), nextId: 100 });
  page.onShow();
  page.openCategory({ currentTarget: { dataset: { category: '小红' } } });
  for (const expected of [100, 101, 102]) {
    page.openCreate();
    assert.equal(page.data.formIdText, String(expected));
    page.setData({ 'form.unloadedRpm': '30000', 'form.current': '0.6' });
    page.saveMotor();
  }
  assert.deepEqual(Array.from(store.getMotorState().motors, motor => motor.id), [1, 3, 5, 100, 101, 102]);
});

test('deleting the last motor keeps its ID retired and saving rechecks occupied IDs', () => {
  const { page, store, dialogs } = setup([{ id: 1, notes: '旧档案', calibrations: [{ id: 99 }] }]);
  page.deleteMotor(eventFor(1));
  dialogs.at(-1).success({ confirm: true });
  page.onShow();
  page.openCreate();
  assert.equal(page.data.formIdText, '2');
  page.setData({ 'form.unloadedRpm': '30000', 'form.current': '0.6' });
  page.saveMotor();
  assert.equal(store.getMotorState().motors[0].id, 2);
  assert.equal(store.getMotorState().motors[0].notes, '');
  assert.equal(store.getMotorState().motors[0].calibrations.length, 1);
  page.openCreate();
  assert.equal(page.data.formIdText, '3');
  store.saveMotorState({ ...store.getMotorState(), motors: [...store.getMotorState().motors, { id: 3 }] });
  page.setData({ 'form.unloadedRpm': '30000', 'form.current': '0.6' });
  page.saveMotor();
  assert.deepEqual(Array.from(store.getMotorState().motors, motor => motor.id), [2, 3, 4]);
});

test('detail sheet toggles calibration history cleanly', () => {
  const { page } = setup([{ id: 1 }, { id: 2 }]);
  page.openMotorDetail(eventFor(2));
  assert.equal(page.data.detailVisible, true);
  assert.equal(page.data.detailMotor.id, 2);
  page.toggleHistory(eventFor(2));
  assert.equal(page.data.historyOpenId, 2);
  assert.equal(page.data.detailMotor.historyOpen, true);
  page.toggleHistory(eventFor(2));
  assert.equal(page.data.historyOpenId, null);
});

test('an open deletion cannot delete another user motor after account switching', () => {
  const { page, store, dialogs } = setup([{ id: 1 }]);
  page.deleteMotor(eventFor(1));
  store.addUser('测试用户');
  const state = store.getMotorState(); state.motors = [{ id: 1, uses: 0 }]; store.saveMotorState(state);
  dialogs[0].success({ confirm: true });
  assert.equal(store.getMotorState().motors.length, 1);
  store.switchUser('default');
  assert.equal(store.getMotorState().motors.length, 1);
});

test('recalibration keeps the motor ID and nickname, appending even identical readings', () => {
  const { page, store } = setup([{ id: 1, nickname: '保留名称', unloadedRpm: 30000, loadedRpm: 27000, current: .5 }]);
  page.openEdit(eventFor(1));
  assert.equal(page.data.formIdText, '1');
  page.saveMotor();
  const motor = store.getMotorState().motors[0];
  assert.equal(motor.id, 1);
  assert.equal(motor.nickname, '保留名称');
  assert.equal(motor.calibrations.length, 1);
  assert.equal(motor.calibrations[0].unloadedRpm, 30000);
  assert.equal(motor.calibrations[0].notes, '重新标定');
});

test('recalibration form updates the latest motor measurements and appends a dated history record', () => {
  const { page, store } = setup([{ id: 1, nickname: '测试马达', unloadedRpm: 30000, loadedRpm: 27000, current: .5 }]);
  page.openEdit(eventFor(1));
  assert.equal(page.data.formVisible, true);
  assert.equal(page.data.editingId, 1);
  assert.equal(page.data.form.unloadedRpm, '30000');
  page.setData({ 'form.unloadedRpm': '31800', 'form.loadedRpm': '28400', 'form.current': '0.62' });
  page.saveMotor();
  const motor = store.getMotorState().motors[0];
  assert.equal(motor.unloadedRpm, 31800);
  assert.equal(motor.loadedRpm, 28400);
  assert.equal(motor.current, .62);
  assert.equal(motor.calibrations.length, 1);
  assert.equal(motor.calibrations[0].unloadedRpm, 31800);
  assert.equal(motor.calibrations[0].loadedRpm, 28400);
  assert.equal(motor.calibrations[0].current, .62);
  assert.match(motor.calibrations[0].at, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(page.data.motors[0].unloadedText, '31,800');
});

test('capsule long press menu supports temporary mark, due status toggle, and confirmed deletion while suppressing release tap', () => {
  const { page, store, actions, dialogs } = setup([
    { id: 1, nickname: '主力1号', uses: 3, lastCleanedAtUses: 0, unloadedRpm: 31800, loadedRpm: 27200, current: 0.58, loadedCurrent: 1.42 },
    { id: 2, category: '大红', unloadedRpm: 29600, current: 0.62 },
  ]);

  // 1. Long-press opens 3-item action sheet: 临时标记 | 标记待清洗 | 删除马达
  page.onCapsuleTouchStart();
  page.onCapsuleLongPress(eventFor(1));
  assert.deepEqual(Array.from(actions.at(-1).itemList), ['临时标记', '标记待清洗', '删除马达']);

  // Trailing tap from lifting finger after long-press must NOT open detail sheet
  page.openMotorDetail(eventFor(1));
  assert.equal(page.data.detailVisible, false);

  // Select 0 -> 临时标记, and verify top marked filter
  actions.at(-1).success({ tapIndex: 0 });
  assert.equal(store.getMotorState().motors[0].tempMarked, true);
  assert.equal(page.data.markedCount, 1);
  page.toggleMarkedFilter();
  assert.deepEqual(Array.from(page.data.visibleMotors, (m) => m.id), [1]);
  page.toggleMarkedFilter();
  assert.deepEqual(Array.from(page.data.visibleMotors, (m) => m.id), [1, 2]);

  // 2. Long-press again -> 取消临时标记 | 标记待清洗 | 删除马达 -> Select 1 (标记待清洗)
  page.onCapsuleTouchStart();
  page.onCapsuleLongPress(eventFor(1));
  assert.deepEqual(Array.from(actions.at(-1).itemList), ['取消临时标记', '标记待清洗', '删除马达']);
  actions.at(-1).success({ tapIndex: 1 });
  assert.equal(store.getMotorState().motors[0].needsCleaning, true);
  assert.equal(page.data.motors[0].cleanKey, 'due');

  // 3. Long-press on due motor -> Select 1 (标记已清洗) resets cleaning baseline
  page.onCapsuleTouchStart();
  page.onCapsuleLongPress(eventFor(1));
  assert.deepEqual(Array.from(actions.at(-1).itemList), ['取消临时标记', '标记已清洗', '删除马达']);
  actions.at(-1).success({ tapIndex: 1 });
  assert.equal(store.getMotorState().motors[0].needsCleaning, false);
  assert.equal(store.getMotorState().motors[0].lastCleanedAtUses, 3);

  // 4. Long-press -> Select 2 (删除马达) triggers confirmation dialog
  page.onCapsuleTouchStart();
  page.onCapsuleLongPress(eventFor(2));
  actions.at(-1).success({ tapIndex: 2 });
  assert.match(dialogs.at(-1).content, /编号 2/);
  dialogs.at(-1).success({ confirm: true });
  assert.deepEqual(Array.from(store.getMotorState().motors, (m) => m.id), [1]);
});

test('clean confirmation clears a manual due mark and updates the cleaning baseline', () => {
  const { page, store } = setup([{ id: 1, uses: 12, lastCleanedAtUses: 0, needsCleaning: true }]);
  page.markClean(eventFor(1));
  const motor = store.getMotorState().motors[0];
  assert.equal(motor.lastCleanedAtUses, 12);
  assert.equal(motor.needsCleaning, false);
  assert.equal(page.data.motors[0].cleanKey, 'ok');
});

test('motor status can be manually switched between due and healthy', () => {
  const { page, store, actions } = setup([{ id: 1, uses: 12, lastCleanedAtUses: 0 }]);
  page.openStatusPicker(eventFor(1));
  assert.equal(Array.from(actions[0].itemList).join('|'), '待清洗|状态良好');
  actions[0].success({ tapIndex: 0 });
  assert.equal(store.getMotorState().motors[0].needsCleaning, true);
  page.openStatusPicker(eventFor(1));
  actions[1].success({ tapIndex: 1 });
  const healthy = store.getMotorState().motors[0];
  assert.equal(healthy.needsCleaning, false);
  assert.equal(healthy.lastCleanedAtUses, healthy.uses);
  assert.equal(page.data.motors[0].cleanLabel, '状态良好');
});

test('tapping a capsule opens full motor detail sheet with all recorded telemetry and prev/next navigation', () => {
  const { page, store } = setup([
    {
      id: 1,
      category: '小红',
      motorYear: 'jc2025',
      nickname: '弯道王',
      unloadedRpm: 31850,
      unloadedPeakRpm: 32120,
      loadedRpm: 27100,
      loadedPeakRpm: 27480,
      heavyRpm: 23400,
      heavyPeakRpm: 23890,
      current: 0.58,
      peakCurrent: 0.64,
      loadedCurrent: 1.42,
      loadedPeakCurrent: 1.56,
      heavyCurrent: 2.45,
      heavyPeakCurrent: 2.68,
      testVoltage: 2.85,
      vibrationG: 0.15,
      coastSeconds: 2.15,
      activationDate: '2026-10-15',
      uses: 2,
      needsCleaning: true,
      notes: '声音干净顺滑',
      calibrations: [{ id: 1, at: '2026-10-15T00:00:00.000Z', unloadedRpm: 31850, current: 0.58 }],
    },
    { id: 2, category: '大红', unloadedRpm: 29500, current: 0.65, breakInDate: '2026-08-20' },
  ]);

  // Verify label-free capsule summary exposes RPM, Torque %, Unloaded/Loaded Current, and Vibration
  const cap1 = page.data.visibleMotors[0];
  assert.equal(cap1.unloadedText, '31,850');
  assert.equal(cap1.torqueBadgeText, '85%');
  assert.equal(cap1.currentPairText, '0.58/1.42A');
  assert.equal(cap1.capsuleCornerText, '0.15g');

  // Tap capsule -> opens full detail sheet exposing peaks, heavy stage, voltage, coast-down, activationDate & notes
  page.onCapsuleTouchStart();
  page.openMotorDetail(eventFor(1));
  assert.equal(page.data.detailVisible, true);
  assert.equal(page.data.detailMotor.unloadedPeakText, '32,120');
  assert.equal(page.data.detailMotor.loadedCurrentText, '1.42');
  assert.equal(page.data.detailMotor.loadedPeakCurrentText, '1.56');
  assert.equal(page.data.detailMotor.heavyText, '23,400');
  assert.equal(page.data.detailMotor.heavyCurrentText, '2.45');
  assert.equal(page.data.detailMotor.heavyTorqueText, '73.5');
  assert.equal(page.data.detailMotor.voltageText, '2.85');
  assert.equal(page.data.detailMotor.coastText, '2.15');
  assert.equal(page.data.detailMotor.notes, '声音干净顺滑');

  // Detail controls mutate state cleanly
  page.toggleTempMark(eventFor(1));
  assert.equal(page.data.detailMotor.tempMarked, true);
  page.markClean({ currentTarget: { dataset: { id: 1 } } });
  assert.equal(store.getMotorState().motors[0].needsCleaning, false);

  // Step to next motor (#2 had no activationDate, so it defaults to breakInDate '2026-08-20')
  page.stepDetailMotor({ currentTarget: { dataset: { step: 1 } } });
  assert.equal(page.data.detailMotor.id, 2);
  assert.equal(page.data.detailMotor.activationDate, '2026-08-20');
  page.openEdit(eventFor(2));
  assert.equal(page.data.form.activationDate, '2026-08-20');
  page.closeForm();
});

test('motor list sorting supports ID, RPM, torque, unloaded/loaded current and concentricity vibration', () => {
  const { page } = setup([
    { id: 1, unloadedRpm: 32000, vibrationG: 0.25 },
    { id: 2, unloadedRpm: 28000, vibrationG: 0.14 },
    { id: 3, unloadedRpm: 30000, vibrationG: null },
  ]);
  page.openSortPicker();
  assert.equal(page.data.sortVisible, true);
  assert.equal(Array.from(page.data.sortOptions, (option) => option.label).join('|'), '编号从低到高|编号从高到低|转速从高到低|转速从低到高|扭力从高到低（弯道）|扭力从低到高（弯道）|重载扭力从高到低|空载电流从低到高|空载电流从高到低|负载电流从低到高|负载电流从高到低|同心震动从低到高');
  page.chooseSort({ currentTarget: { dataset: { mode: 'rpm-asc' } } });
  assert.deepEqual(Array.from(page.data.visibleMotors, (motor) => motor.id), [2, 3, 1]);
  assert.equal(page.data.currentSortShort, '转速↑');
  page.openSortPicker();
  page.chooseSort({ currentTarget: { dataset: { mode: 'rpm-desc' } } });
  assert.deepEqual(Array.from(page.data.visibleMotors, (motor) => motor.id), [1, 3, 2]);
  page.chooseSort({ currentTarget: { dataset: { mode: 'vib-asc' } } });
  assert.deepEqual(Array.from(page.data.visibleMotors, (motor) => motor.id), [2, 1, 3]);
});

test('torque and current sorting use unrounded values and always put missing measurements last', () => {
  const { page, store } = setup([
    { id: 1, unloadedRpm: 30000, loadedRpm: 24000, current: .62 },
    { id: 2, unloadedRpm: 30000, loadedRpm: 24001, current: .621 },
    { id: 3, unloadedRpm: 0, loadedRpm: 100, current: null },
    { id: 4, unloadedRpm: 30000, loadedRpm: null, current: 0 },
  ]);
  const before = JSON.stringify(store.getMotorState());
  for (const [mode, expected] of [['torque-asc', [1, 2, 3, 4]], ['torque-desc', [2, 1, 3, 4]], ['current-asc', [4, 1, 2, 3]], ['current-desc', [2, 1, 4, 3]]]) {
    page.chooseSort({ currentTarget: { dataset: { mode } } });
    assert.deepEqual(Array.from(page.data.visibleMotors, (motor) => motor.id), expected);
    assert.equal(page.data.sortVisible, false);
  }
  assert.equal(JSON.stringify(store.getMotorState()), before);
});

test('thumbnail header preserves category and version metadata without altering saved records', () => {
  const { page, store } = setup([{ id: 1, category: '小红', motorYear: 'jc2024' }, { id: 2, category: '小红', motorYear: 'jc2013' }, { id: 3, category: '大红', motorYear: '韩国大红' }]);
  assert.equal(page.data.visibleMotors[0].motorCategoryLabel, '小红');
  assert.equal(page.data.visibleMotors[0].motorYearLabel, 'JC 2024');
  assert.equal(page.data.visibleMotors[1].motorYearLabel, 'JC 2013');
  assert.equal(page.data.visibleMotors[2].motorCategoryLabel, '大红');
  assert.equal(page.data.visibleMotors[2].motorYearLabel, '韩国大红');
  assert.equal(store.getMotorState().motors[0].motorTone, undefined);
});

test('capsules render label-free typographic hierarchy without inner key columns', () => {
  const { motorAppearance } = require(path.join(root, 'utils/motor-appearance'));
  assert.equal(motorAppearance('大红', '老大红').motorCategoryLabel, '大红');
  assert.equal(motorAppearance('小红', 'tmac2025').motorYearLabel, 'TMAC 2025');
  assert.equal(motorAppearance('黄银', '').motorCategoryLabel, '黄银');
  assert.equal(motorAppearance('', '').motorCategoryLabel, '未分类');
  assert.equal(motorAppearance('', '').motorYearLabel, '');
  const template = fs.readFileSync(path.join(root, 'pages/motors/index.wxml'), 'utf8');
  const capsuleSection = template.slice(template.indexOf('class="motor-capsule-grid"'), template.indexOf('class="empty-card"'));
  assert.match(capsuleSection, /capsule-rpm mono/);
  assert.match(capsuleSection, /capsule-torque mono/);
  assert.match(capsuleSection, /capsule-currents mono/);
  assert.doesNotMatch(capsuleSection, /空流|保速|<image\b/);
  const styles = fs.readFileSync(path.join(root, 'pages/motors/index.wxss'), 'utf8');
  assert.match(styles, /\.motor-capsule-grid \{ display: grid; grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);/);
  assert.match(styles, /\.motor-capsule\.is-marked/);
  assert.match(styles, /\.motor-capsule\.is-due/);
});

test('home screen shows motor grid immediately alongside horizontal category tabs', () => {
  const { page } = setup([{ id: 1, category: '小红', needsCleaning: true }, { id: 2, category: '小红' }, { id: 3, category: '大红' }, { id: 4 }]);
  assert.equal(page.data.showCategoryFolders, false);
  assert.equal(page.data.selectedCategory, null);
  assert.deepEqual(Array.from(page.data.visibleMotors, (motor) => motor.id), [1, 2, 3, 4]);
  assert.deepEqual(Array.from(page.data.categoryFolders, (folder) => [folder.category, folder.totalCount, folder.dueCount]), [['小红', 2, 1], ['大红', 1, 0], ['', 1, 0]]);
  page.openCategory({ currentTarget: { dataset: { category: '小红' } } });
  assert.equal(page.data.selectedCategory, '小红');
  assert.equal(page.data.displayTotalCount, 2);
  assert.deepEqual(Array.from(page.data.visibleMotors, (motor) => motor.id), [1, 2]);
  // Tapping active category tab again toggles back to 全部 (null)
  page.openCategory({ currentTarget: { dataset: { category: '小红' } } });
  assert.equal(page.data.selectedCategory, null);
  assert.deepEqual(Array.from(page.data.visibleMotors, (motor) => motor.id), [1, 2, 3, 4]);
  page.openCategory({ currentTarget: { dataset: { category: '小红' } } });
  page.toggleDue();
  assert.deepEqual(Array.from(page.data.visibleMotors, (motor) => motor.id), [1]);
  page.showCategories();
  assert.deepEqual(Array.from(page.data.categoryFolders, (folder) => folder.category), ['小红']);
  page.toggleDue();
  page.openCategory({ currentTarget: { dataset: { category: '' } } });
  assert.equal(page.data.selectedCategoryLabel, '未分类');
  assert.deepEqual(Array.from(page.data.visibleMotors, (motor) => motor.id), [4]);
  assert.equal(setup().page.data.categoryFolders.length, 0);
});

test('search and sorting stay within the active category tab, while finder results open motor detail in its category', () => {
  const { page } = setup([{ id: 1, category: '小红', current: .4 }, { id: 2, category: '大红', current: .5 }, { id: 3, category: '小红', current: .7 }]);
  page.openCategory({ currentTarget: { dataset: { category: '小红' } } });
  page.chooseSort({ currentTarget: { dataset: { mode: 'current-desc' } } });
  assert.deepEqual(Array.from(page.data.visibleMotors, (motor) => motor.id), [3, 1]);
  page.onSearch({ detail: { value: '2' } });
  assert.equal(page.data.visibleMotors.length, 0);
  assert.equal(page.data.selectedCategory, '小红');
  page.chooseFinderResult(eventFor(2));
  assert.equal(page.data.selectedCategory, '大红');
  assert.equal(page.data.detailVisible, true);
  assert.equal(page.data.detailMotor.id, 2);
});

test('removing the last record in an active category falls back to all remaining motors', () => {
  const { page, dialogs, store } = setup([{ id: 1, category: '小红' }, { id: 2, category: '大红' }]);
  page.openCategory({ currentTarget: { dataset: { category: '小红' } } });
  page.deleteMotor(eventFor(1));
  dialogs.at(-1).success({ confirm: true });
  assert.equal(page.data.selectedCategory, null);
  assert.deepEqual(Array.from(page.data.visibleMotors, (motor) => motor.id), [2]);
  assert.deepEqual(Array.from(page.data.categoryFolders, (folder) => folder.category), ['大红']);
  assert.equal(store.getMotorState().nextId, 3);
});

test('new profiles enter their own motor grid home rather than retaining another user view', () => {
  const { page, store } = setup([{ id: 1, category: '小红' }]);
  page.openCategory({ currentTarget: { dataset: { category: '小红' } } });
  page.openMotorDetail(eventFor(1));
  store.addUser('测试档案');
  store.saveMotorState({ ...store.getMotorState(), nextId: 2, motors: [{ id: 1, category: '黄银', uses: 0 }] });
  page.onShow();
  assert.equal(page.data.selectedCategory, null);
  assert.equal(page.data.detailVisible, false);
  assert.deepEqual(Array.from(page.data.visibleMotors, (motor) => motor.id), [1]);
  assert.deepEqual(Array.from(page.data.categoryFolders, (folder) => folder.category), ['黄银']);
});

test('finder notes search combines with category filters without filtering the main page', () => {
  const { page } = setup([{ id: 1, category: '小红', notes: '备用 Sprint' }, { id: 2, category: '大红', notes: '备用' }, { id: 3, category: '小红', notes: '比赛' }]);
  page.openFinder();
  page.onFinderInput({ currentTarget: { dataset: { field: 'notes' } }, detail: { value: ' 备用 ' } });
  page.runFinder();
  assert.deepEqual(Array.from(page.data.finderResults, motor => motor.id), [1, 2]);
  page.setData({ 'finder.category': '小红' });
  page.runFinder();
  assert.deepEqual(Array.from(page.data.finderResults, motor => motor.id), [1]);
  page.setData({ 'finder.notes': 'SPRINT' });
  page.runFinder();
  assert.deepEqual(Array.from(page.data.finderResults, motor => motor.id), [1]);
  page.closeFinder();
  assert.equal(page.data.searchText, '');
  page.openFinder();
  assert.equal(page.data.finder.notes, '');
  const template = fs.readFileSync(path.join(root, 'pages/motors/index.wxml'), 'utf8');
  assert.ok(template.indexOf('class="voice-omnibox"') > template.indexOf('class="modal-sheet finder-sheet"'));
  assert.doesNotMatch(template, /bindinput="onSearch"|motor-backup-link/);
  const toolbar = template.slice(template.indexOf('class="category-navigation"'), template.indexOf('<view wx:if="{{visibleMotors.length'));
  assert.match(toolbar, /bindtap="showCategories"/);
  assert.match(toolbar, /bindtap="openCategory"/);
  assert.match(toolbar, /bindtap="openSortPicker"/);
  assert.doesNotMatch(template, /选择品类，查看马达|category-folder-grid/);
  assert.doesNotMatch(toolbar, /selectedCategoryLabel|visibleMotors.length/);
  assert.equal((template.match(/bindtap="openSortPicker"/g) || []).length, 1);
  assert.doesNotMatch(template, /filter-row|filter-chip/);
  assert.match(template, /inventory-total"[^>]*data-filter="all"[^>]*bindtap="setFilter"/);
  page.toggleDue();
  assert.equal(page.data.statusFilter, 'due');
  page.setData({ searchText: '1' });
  page.setFilter({ currentTarget: { dataset: { filter: 'all' } } });
  assert.equal(page.data.statusFilter, 'all');
  assert.equal(page.data.searchText, '');
});

test('saving recalibration always returns to the updated category capsule grid with history preserved', () => {
  const { page, store } = setup([{ id: 1, category: '小红', unloadedRpm: 31000, current: .6, needsCleaning: true, tempMarked: true, calibrations: [{ id: 1, at: '2026-01-01T00:00:00.000Z', unloadedRpm: 30000 }] }]);
  page.openMotorDetail(eventFor(1));
  page.openEdit(eventFor(1));
  page.setData({ 'form.category': '大红', 'form.motorYear': '新大红', 'form.unloadedRpm': '32000' });
  page.saveMotor();
  assert.equal(page.data.selectedCategory, '大红');
  assert.equal(page.data.formVisible, false);
  assert.equal(page.data.detailVisible, false);
  assert.equal(page.data.historyOpenId, null);
  assert.equal(store.getMotorState().motors[0].calibrations.length, 2);
  assert.equal(store.getMotorState().motors[0].needsCleaning, true);
  assert.equal(store.getMotorState().motors[0].tempMarked, true);
  assert.deepEqual(Array.from(page.data.categoryFolders, (folder) => folder.category), ['大红']);
  page.openCreate();
  assert.equal(page.data.form.category, '大红');
});

test('motor category controls year choices and filters saved metadata', () => {
  const { page, store } = setup([{ id: 1, category: '小红', motorYear: 'HD' }, { id: 2, category: '大红', motorYear: '老大红' }]);
  page.openCreate();
  page.onCategoryChange({ detail: { value: 1 } });
  assert.ok(page.data.yearOptions.includes('HD'));
  page.onYearChange({ detail: { value: page.data.yearOptions.indexOf('HD') } });
  page.setData({ 'form.unloadedRpm': '30000', 'form.current': '0.6' });
  page.saveMotor();
  const saved = store.getMotorState().motors.at(-1);
  assert.equal(saved.category, '小红');
  assert.equal(saved.motorYear, 'HD');
  page.openFinder();
  page.setData({ 'finder.unloadedRpm': '30000' });
  page.onFinderCategoryChange({ detail: { value: 1 } });
  page.onFinderYearChange({ detail: { value: page.data.finderYearOptions.indexOf('HD') } });
  page.runFinder();
  assert.ok(page.data.finderResults.length >= 1);
  assert.ok(page.data.finderResults.every((motor) => motor.category === '小红'));
});

test('new motor defaults to 小红 category', () => {
  const { page } = setup();
  page.openCreate();
  assert.equal(page.data.form.category, '小红');
  assert.equal(page.data.categoryOptions[page.data.categoryIndex].value, '小红');
});

test('removing the latest calibration deletes it from the motor history', () => {
  const { page, store } = setup([{ id: 1, unloadedRpm: 31000, calibrations: [
    { id: 1, at: '2026-01-01T00:00:00.000Z', unloadedRpm: 30000 },
    { id: 2, at: '2026-01-02T00:00:00.000Z', unloadedRpm: 31000 },
  ] }]);
  page.removeLatestCalibration({ currentTarget: { dataset: { motorId: 1 } } });
  assert.deepEqual(store.getMotorState().motors[0].calibrations.map((record) => record.id), [1]);
});

test('unified automated dyno SOP runs pulse+steady+coast in one Step 1 pass, launches Step 2 in 1 click, and reminds slider reset on batch next', () => {
  const { page } = setup();
  page.openCreate();
  assert.equal(page.data.dynoView, 'unloaded');
  assert.equal(page.data.dynoStageTag, '就绪 · 可拨轴验光');
  assert.equal(page.data.dynoLiveRpmText, '0');
  assert.equal(page.data.dynoLiveCurrentText, '0.00');

  // Idle optical check before starting
  page.onDynoSnapshot({ state: 'idle', runId: 0, liveRpm: 31240, liveCurrent: 0.58, voltage: 3.0 });
  assert.equal(page.data.dynoConnected, true);
  assert.equal(page.data.dynoRunning, false);
  assert.equal(page.data.dynoLiveRpmText, '31,240');
  assert.equal(page.data.form.testVoltage, '3.00');

  // Unified Step 1: 0..2.25s 4x pulse consistency -> 2.4..9.0s steady cruise -> coast-down + magnet BEMF
  page.onDynoSnapshot({ state: 'unloaded', runId: 1, elapsedSeconds: 1.1, pulseCyclesDone: 2, motorActive: true, liveRpm: 31820, liveCurrent: 0.60, voltage: 3.0 });
  assert.equal(page.data.dynoStageTag, '测启停一致 2/4');
  page.onDynoSnapshot({ state: 'unloaded', runId: 1, elapsedSeconds: 4.0, pulseCyclesDone: 4, pulseSpreadRpm: 38, revJitterRpm: 29, motorActive: true, liveRpm: 31800, liveCurrent: 0.60, liveVibrationG: 0.14 });
  page.onDynoSnapshot({ state: 'unloaded', runId: 1, elapsedSeconds: 7.5, pulseCyclesDone: 4, pulseSpreadRpm: 38, revJitterRpm: 29, motorActive: true, liveRpm: 31860, liveCurrent: 0.61, liveVibrationG: 0.14 });
  assert.equal(page.data.dynoStageTag, '测持续极速与震动');
  assert.equal(page.data.dynoGuidedButtonText, '■ 停止测试');

  page.onDynoSnapshot({ state: 'coast', runId: 1, elapsedSeconds: 9.6, liveRpm: 18400, liveCurrent: 0.02, magnetKe: 93.2 });
  assert.equal(page.data.dynoStageTag, '滑行测同心与磁力');
  assert.equal(page.data.dynoLiveCurrentText, '0.00');

  page.onDynoSnapshot({ state: 'done', runId: 1, unloadedRpm: 31830, unloadedCurrent: 0.60, pulseSpreadRpm: 38, revJitterRpm: 29, magnetKe: 93.2, vibrationG: 0.14, coastSeconds: 1.66, liveRpm: 0, liveCurrent: 0 });
  assert.equal(page.data.dynoRunning, false);
  assert.equal(page.data.dynoPhase, 'ready_loaded');
  assert.equal(page.data.dynoStageTag, '空载体检完成');
  assert.equal(page.data.dynoGuidedButtonText, '● 已推至负载档 → 测扭力 (6秒)');
  assert.match(page.data.formDiag.humanHeadline, /空载状态优秀/);

  // 1-click launch into Step 2 (no intermediate 2-tap tab dance!)
  const sentOps = [];
  page._dyno = { send(op) { sentOps.push(op); return Promise.resolve(); } };
  page.handleGuidedDynoAction();
  assert.deepEqual(sentOps, ['startLoaded']);
  assert.equal(page.data.dynoView, 'loaded');

  // Step 2: 0..3s corner mid-load -> 3..6s climb heavy-load -> auto lands on Step 3 plain-Chinese verdict!
  page.onDynoSnapshot({ state: 'loaded', runId: 2, elapsedSeconds: 1.0, heavyStage: false, liveRpm: 27050, liveCurrent: 2.22 });
  page.onDynoSnapshot({ state: 'loaded', runId: 2, elapsedSeconds: 2.0, heavyStage: false, liveRpm: 27150, liveCurrent: 2.26 });
  assert.equal(page.data.dynoStageTag, '模拟过弯负载');

  page.onDynoSnapshot({ state: 'loaded', runId: 2, elapsedSeconds: 4.0, heavyStage: true, liveRpm: 23350, liveCurrent: 3.84 });
  page.onDynoSnapshot({ state: 'loaded', runId: 2, elapsedSeconds: 5.0, heavyStage: true, liveRpm: 23450, liveCurrent: 3.88 });
  assert.equal(page.data.dynoStageTag, '模拟爬坡重载');

  page.onDynoSnapshot({ state: 'done', runId: 2, unloadedRpm: 31830, loadedRpm: 27100, heavyRpm: 23400, liveRpm: 0, liveCurrent: 0 });
  assert.equal(page.data.dynoPhase, 'done');
  assert.equal(page.data.dynoView, 'summary');
  assert.equal(page.data.dynoStageTag, '体检完成');
  assert.match(page.data.formDiag.humanHeadline, /过弯保速 85%/);

  // Batch save-and-next activates physical slider reset reminder so the next motor isn't tested with load engaged
  page.saveMotorAndNext();
  assert.equal(page.data.formIdText, '2');
  assert.equal(page.data.sliderResetReminder, true);
});

test('stale BLE done heartbeats do not pollute a new blank motor form, category switch updates magnet verdict live, and edit-clear deletes optional telemetry', () => {
  const { page, store } = setup();
  page.openCreate();

  // Stale 1 Hz "done" heartbeat from previous motor (runId 77) must NOT leak into blank form
  page.onDynoSnapshot({
    state: 'done',
    runId: 77,
    unloadedRpm: 33100,
    unloadedCurrent: 0.71,
    magnetKe: 85.4,
    revJitterRpm: 22,
    pulseSpreadRpm: 34,
    voltage: 2.98,
    liveRpm: 0,
    liveCurrent: 0,
  });
  assert.equal(page.data.form.unloadedRpm, '');
  assert.equal(page.data.form.magnetKe, '');
  assert.equal(page.data.dynoStageTag, '就绪 · 可拨轴验光');

  // Active unified Step 1 run (runId 78) with Ke = 81.5 mV/kRPM: weak on 小红, strong when switched up-front to 大红!
  page.onDynoSnapshot({ state: 'unloaded', runId: 78, elapsedSeconds: 0.8, pulseCyclesDone: 2, motorActive: true, liveRpm: 34900, liveCurrent: 0.68, voltage: 3.0 });
  page.onDynoSnapshot({
    state: 'done',
    runId: 78,
    unloadedRpm: 34920,
    unloadedCurrent: 0.68,
    pulseSpreadRpm: 42,
    revJitterRpm: 31,
    magnetKe: 81.5,
    vibrationG: 0.15,
    coastSeconds: 1.66,
    voltage: 3.0,
  });
  assert.equal(page.data.formDiag.magnetLabel, '弱磁·疑退磁');
  page.selectFormCategory({ currentTarget: { dataset: { category: '大红' } } });
  assert.equal(page.data.formDiag.magnetLabel, '强磁饱满');
  assert.equal(page.data.form.jitterRpm, '');
  assert.equal(page.data.formPreview.scoreCards[0].value, '99分');
  assert.equal(page.data.formPreview.scoreCards[1].value, '100分');

  page.saveMotor();
  const saved = store.getMotorState().motors[0];
  assert.equal(saved.pulseSpreadRpm, 42);
  assert.equal(saved.revJitterRpm, 31);
  assert.equal(saved.vibrationG, 0.15);

  // Clearing optional telemetry fields in edit mode removes them cleanly from the stored motor record
  page.openEdit({ currentTarget: { dataset: { id: saved.id } } });
  page.onFormInput({ currentTarget: { dataset: { field: 'vibrationG' } }, detail: { value: '' } });
  page.onFormInput({ currentTarget: { dataset: { field: 'pulseSpreadRpm' } }, detail: { value: '' } });
  page.saveMotor();
  const edited = store.getMotorState().motors[0];
  assert.equal('vibrationG' in edited, false);
  assert.equal('pulseSpreadRpm' in edited, false);
});
