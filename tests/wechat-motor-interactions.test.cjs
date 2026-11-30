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

test('attribute picker appends an add action and persists the new option before selecting it', () => {
  const { page, store, dialogs } = setup();
  page.openCreate();
  const oldOptions = Array.from(page.data.customAttributeOptions);
  assert.deepEqual(Array.from(page.data.attributePickerOptions), oldOptions.concat('＋ 新增选项'));
  const selectAdd = () => page.onAttributeChange({ detail: { value: String(page.data.customAttributeOptions.length) } });
  selectAdd();
  assert.equal(dialogs.at(-1).editable, true);
  dialogs.at(-1).success({ confirm: true, content: '  高扭力  ' });
  assert.equal(page.data.form.customAttributes[0], '高扭力');
  assert.equal(page.data.attributePickerOptions.at(-1), '＋ 新增选项');
  assert.equal(page.data.attributePickerOptions.at(-2), '高扭力');
  assert.ok(store.getMotorState().customAttributeOptions.includes('高扭力'));
  assert.ok(page.data.finderAttributeOptions.includes('高扭力'));
  selectAdd();
  dialogs.at(-1).success({ confirm: true, content: '高扭力' });
  assert.equal(page.data.customAttributeOptions.filter(value => value === '高扭力').length, 1);
  page.setData({ 'form.unloadedRpm': '31000', 'form.current': '0.6' });
  page.saveMotor();
  page.onShow();
  page.openEdit(eventFor(1));
  assert.equal(page.data.form.customAttributes[0], '高扭力');
  assert.equal(page.data.attributePickerOptions[page.data.selectedAttributeIndex], '高扭力');
  assert.ok(!store.getMotorState().customAttributeOptions.includes('＋ 新增选项'));
});

test('cancelled, blank and stale attribute additions preserve the previous selection and storage', () => {
  const { page, store, dialogs } = setup();
  page.openCreate();
  const original = page.data.form.customAttributes[0];
  const before = JSON.stringify(store.getMotorState());
  for (const answer of [{ confirm: false }, { confirm: true, content: '  ' }]) {
    page.onAttributeChange({ detail: { value: String(page.data.customAttributeOptions.length) } });
    dialogs.at(-1).success(answer);
    assert.equal(page.data.form.customAttributes[0], original);
    assert.equal(JSON.stringify(store.getMotorState()), before);
  }
  page.promptNewAttribute();
  page.closeForm();
  dialogs.at(-1).success({ confirm: true, content: '过期输入' });
  assert.equal(JSON.stringify(store.getMotorState()), before);
  page.openCreate();
  page.promptNewAttribute();
  store.addUser('另一档案');
  dialogs.at(-1).success({ confirm: true, content: '不应串用户' });
  assert.ok(!store.getMotorState().customAttributeOptions.includes('不应串用户'));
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
  const fields = Array.from(form.matchAll(/data-field="(unloadedRpm|current|loadedRpm|loadedCurrent)"/g), match => match[1]);
  assert.deepEqual(fields, ['unloadedRpm', 'current', 'loadedRpm', 'loadedCurrent']);
  assert.match(form, /<picker[^>]*bindchange="onAttributeChange"/);
  assert.doesNotMatch(form, /attribute-manage|attribute-add|data-field="uses"/);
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

function swipe(page, id, dx, dy = 0, cancel = false) {
  page.onCardTouchStart({ ...eventFor(id), touches: [{ clientX: 150, clientY: 200 }] });
  page.onCardTouchMove({ touches: [{ clientX: 150 + dx, clientY: 200 + dy }] });
  if (cancel) page.onCardTouchCancel();
  else page.onCardTouchEnd({ changedTouches: [{ clientX: 150 + dx, clientY: 200 + dy }] });
}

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
  assert.equal(page.data.searchText, '2');
  assert.equal(page.data.visibleMotors.length, 1);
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

test('right swipe reveals deletion, does not delete, cancellation preserves all data', () => {
  const { page, store, dialogs } = setup([{ id: 1 }, { id: 2 }]);
  swipe(page, 1, 70, 4);
  assert.equal(page.data.swipeId, 1);
  assert.equal(page.data.swipeOffset, 144);
  assert.equal(dialogs.length, 0);
  assert.equal(store.getMotorState().motors.length, 2);
  page.deleteMotor(eventFor(1));
  assert.match(dialogs[0].content, /编号 1/);
  dialogs[0].success({ confirm: false });
  assert.equal(store.getMotorState().motors.length, 2);
  assert.equal(page.data.swipeId, null);
});

test('confirmed deletion releases its number for a fresh motor without changing remaining records', () => {
  const { page, store, dialogs } = setup([{ id: 1 }, { id: 2 }]);
  page.deleteMotor(eventFor(2));
  dialogs[0].success({ confirm: true });
  assert.deepEqual(Array.from(store.getMotorState().motors, (motor) => motor.id), [1]);
  page.openCreate();
  assert.equal(page.data.formIdText, '2');
  const retained = JSON.stringify(store.getMotorState().motors[0]);
  page.setData({ 'form.unloadedRpm': '31000', 'form.current': '0.6' });
  page.saveMotor();
  assert.deepEqual(Array.from(store.getMotorState().motors, motor => motor.id), [1, 2]);
  assert.equal(JSON.stringify(store.getMotorState().motors[0]), retained);
  assert.equal(store.getMotorState().motors[1].calibrations.length, 1);
});

test('new motors fill the smallest gap across categories despite old nextId values', () => {
  const { page, store } = setup([{ id: 1, category: '大红' }, { id: 3, category: '黄银' }, { id: 5, category: '小红' }]);
  store.saveMotorState({ ...store.getMotorState(), nextId: 100 });
  page.onShow();
  page.openCategory({ currentTarget: { dataset: { category: '小红' } } });
  for (const expected of [2, 4, 6]) {
    page.openCreate();
    assert.equal(page.data.formIdText, String(expected));
    page.setData({ 'form.unloadedRpm': '30000', 'form.current': '0.6' });
    page.saveMotor();
  }
  assert.deepEqual(Array.from(store.getMotorState().motors, motor => motor.id), [1, 2, 3, 4, 5, 6]);
});

test('deleting the last motor restarts numbering at one and saving rechecks occupied IDs', () => {
  const { page, store, dialogs } = setup([{ id: 1, notes: '旧档案', calibrations: [{ id: 99 }] }]);
  page.deleteMotor(eventFor(1));
  dialogs.at(-1).success({ confirm: true });
  page.onShow();
  page.openCreate();
  assert.equal(page.data.formIdText, '1');
  page.setData({ 'form.unloadedRpm': '30000', 'form.current': '0.6' });
  page.saveMotor();
  assert.equal(store.getMotorState().motors[0].id, 1);
  assert.equal(store.getMotorState().motors[0].notes, '');
  assert.equal(store.getMotorState().motors[0].calibrations.length, 1);
  page.openCreate();
  assert.equal(page.data.formIdText, '2');
  store.saveMotorState({ ...store.getMotorState(), motors: [...store.getMotorState().motors, { id: 2 }] });
  page.setData({ 'form.unloadedRpm': '30000', 'form.current': '0.6' });
  page.saveMotor();
  assert.deepEqual(Array.from(store.getMotorState().motors, motor => motor.id), [1, 2, 3]);
});

test('left swipe opens the correct history, scrolls to it and suppresses trailing tap', () => {
  const { page, scrolls } = setup([{ id: 1 }, { id: 2 }]);
  swipe(page, 2, -65, 3);
  assert.equal(page.data.historyOpenId, 2);
  assert.equal(page.data.visibleMotors.find((motor) => motor.id === 2).historyOpen, true);
  assert.equal(page.data.swipeOffset, 0);
  assert.equal(scrolls.at(-1).selector, '#motor-history-2');
  page.toggleHistory(eventFor(2));
  assert.equal(page.data.historyOpenId, 2);
});

test('vertical scroll, short movement, interrupted touches and button gestures do not act', () => {
  const { page, dialogs } = setup([{ id: 1 }]);
  for (const [dx, dy] of [[12, 100], [4, 2], [-20, 70]]) {
    swipe(page, 1, dx, dy);
    assert.equal(page.data.historyOpenId, null);
    assert.equal(page.data.swipeOffset, 0);
  }
  swipe(page, 1, 90, 0, true);
  assert.equal(page.data.swipeOffset, 0);
  page.onCardTouchStart({ ...eventFor(1), touches: [{ clientX: 150, clientY: 200 }] });
  page.ignoreCardSwipe();
  page.onCardTouchEnd({ changedTouches: [{ clientX: 20, clientY: 200 }] });
  assert.equal(page.data.historyOpenId, null);
  assert.equal(dialogs.length, 0);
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

test('long press marks the selected motor as needing cleaning without editing its other fields', () => {
  const { page, store, dialogs } = setup([{ id: 1, nickname: '长按目标', uses: 12, lastCleanedAtUses: 0, unloadedRpm: 30000 }]);
  page.onCardLongPress(eventFor(1));
  assert.equal(store.getMotorState().motors[0].needsCleaning, false);
  assert.match(dialogs[0].content, /编号 1/);
  dialogs[0].success({ confirm: true });
  const motor = store.getMotorState().motors[0];
  assert.equal(motor.lastCleanedAtUses, 0);
  assert.equal(motor.needsCleaning, true);
  assert.equal(motor.nickname, '长按目标');
  assert.equal(motor.unloadedRpm, 30000);
  assert.equal(page.data.motors[0].cleanKey, 'due');
});

test('cancelling the long press cleaning confirmation keeps the motor unchanged', () => {
  const { page, store, dialogs } = setup([{ id: 1, uses: 12, lastCleanedAtUses: 0 }]);
  page.onCardLongPress(eventFor(1));
  dialogs[0].success({ confirm: false });
  const motor = store.getMotorState().motors[0];
  assert.equal(motor.needsCleaning, false);
  assert.equal(page.data.motors[0].cleanKey, 'due');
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

test('motor card action handlers mutate state when invoked from their bound controls', () => {
  const { page, store } = setup([{ id: 1, uses: 2, needsCleaning: true, unloadedRpm: 30000, current: .6, calibrations: [
    { id: 1, at: '2026-01-01T00:00:00.000Z', unloadedRpm: 30000, current: .6 },
  ] }]);
  page.openEdit(eventFor(1));
  assert.equal(page.data.formVisible, true);
  page.changeUses({ currentTarget: { dataset: { id: 1, step: 1 } } });
  assert.equal(store.getMotorState().motors[0].uses, 3);
  page.toggleDetails({ currentTarget: { dataset: { id: 1, explicit: 'true' } } });
  assert.equal(page.data.detailsOpenId, 1);
  page.toggleHistory({ currentTarget: { dataset: { id: 1, explicit: 'true' } } });
  assert.equal(page.data.historyOpenId, 1);
  page.markClean({ currentTarget: { dataset: { id: 1 } } });
  assert.equal(store.getMotorState().motors[0].needsCleaning, false);
});

test('thumbnail mode shows a compact grid and opens the selected motor detail', () => {
  const { page, scrolls } = setup([{ id: 1, unloadedRpm: 32000, current: .6 }]);
  assert.equal(page.data.viewMode, 'grid');
  page.toggleViewMode();
  assert.equal(page.data.viewMode, 'list');
  page.toggleViewMode();
  assert.equal(page.data.viewMode, 'grid');
  page.showMotorDetail(eventFor(1));
  assert.equal(page.data.viewMode, 'list');
  assert.equal(page.data.detailsOpenId, 1);
  assert.equal(scrolls.at(-1).selector, '#motor-card-1');
});

test('motor list sorting supports ID and unloaded RPM in both directions', () => {
  const { page, actions } = setup([
    { id: 1, unloadedRpm: 32000 },
    { id: 2, unloadedRpm: 28000 },
    { id: 3, unloadedRpm: 30000 },
  ]);
  page.openSortPicker();
  assert.equal(page.data.sortVisible, true);
  assert.equal(Array.from(page.data.sortOptions, (option) => option.label).join('|'), '编号从低到高|编号从高到低|空载转速从低到高|空载转速从高到低|扭力比从低到高|扭力比从高到低|空载电流从低到高|空载电流从高到低|负载电流从低到高');
  page.chooseSort({ currentTarget: { dataset: { mode: 'rpm-asc' } } });
  assert.deepEqual(Array.from(page.data.visibleMotors, (motor) => motor.id), [2, 3, 1]);
  page.openSortPicker();
  page.chooseSort({ currentTarget: { dataset: { mode: 'rpm-desc' } } });
  assert.deepEqual(Array.from(page.data.visibleMotors, (motor) => motor.id), [1, 3, 2]);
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

test('thumbnail header shows only the right-aligned year at RPM size and keeps cards compact', () => {
  const { motorAppearance } = require(path.join(root, 'utils/motor-appearance'));
  assert.equal(motorAppearance('大红', '老大红').motorCategoryLabel, '大红');
  assert.equal(motorAppearance('小红', 'tmac2025').motorYearLabel, 'TMAC 2025');
  assert.equal(motorAppearance('黄银', '').motorCategoryLabel, '黄银');
  assert.equal(motorAppearance('', '').motorCategoryLabel, '未分类');
  assert.equal(motorAppearance('', '').motorYearLabel, '');
  const template = fs.readFileSync(path.join(root, 'pages/motors/index.wxml'), 'utf8');
  const thumbnail = template.slice(template.indexOf('class="motor-grid-list"'), template.indexOf('class="empty-card"'));
  assert.doesNotMatch(thumbnail, /thumb-model/);
  assert.match(thumbnail, /thumb-version mono/);
  assert.doesNotMatch(thumbnail, /<image\b|motorImage|thumb-status|thumb-year-watermark|motor-tone/);
  const styles = fs.readFileSync(path.join(root, 'pages/motors/index.wxss'), 'utf8');
  assert.match(styles, /\.thumb-version \{[^}]*font-size: 18rpx;[^}]*text-align: right;/);
  assert.match(styles, /\.thumb-metric text:last-child \{[^}]*font-size: 18rpx;/);
  const cardStyle = styles.match(/\.motor-thumb \{([^}]+)\}/)[1];
  assert.doesNotMatch(cardStyle, /min-height:/);
  assert.match(cardStyle, /padding: 8rpx 7rpx 4rpx;/);
  assert.match(styles, /\.motor-thumb\.thumb-due \{ background: #381c22;/);
});

test('initial category folders include only actual categories, including uncategorized records', () => {
  const { page } = setup([{ id: 1, category: '小红', needsCleaning: true }, { id: 2, category: '小红' }, { id: 3, category: '大红' }, { id: 4 }]);
  assert.equal(page.data.showCategoryFolders, true);
  assert.equal(page.data.selectedCategory, null);
  assert.deepEqual(Array.from(page.data.categoryFolders, (folder) => [folder.category, folder.totalCount, folder.dueCount]), [['小红', 2, 1], ['大红', 1, 0], ['', 1, 0]]);
  page.openCategory({ currentTarget: { dataset: { category: '小红' } } });
  assert.equal(page.data.showCategoryFolders, false);
  assert.equal(page.data.viewMode, 'grid');
  assert.equal(page.data.displayTotalCount, 2);
  assert.deepEqual(Array.from(page.data.visibleMotors, (motor) => motor.id), [1, 2]);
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

test('search and sorting stay within the active folder, while finder results can open another category', () => {
  const { page } = setup([{ id: 1, category: '小红', current: .4 }, { id: 2, category: '大红', current: .5 }, { id: 3, category: '小红', current: .7 }]);
  page.openCategory({ currentTarget: { dataset: { category: '小红' } } });
  page.chooseSort({ currentTarget: { dataset: { mode: 'current-desc' } } });
  assert.deepEqual(Array.from(page.data.visibleMotors, (motor) => motor.id), [3, 1]);
  page.onSearch({ detail: { value: '2' } });
  assert.equal(page.data.visibleMotors.length, 0);
  assert.equal(page.data.selectedCategory, '小红');
  page.chooseFinderResult(eventFor(2));
  assert.equal(page.data.selectedCategory, '大红');
  assert.equal(page.data.viewMode, 'grid');
  assert.deepEqual(Array.from(page.data.visibleMotors, (motor) => motor.id), [2]);
});

test('removing the last record in an open category returns to remaining folders', () => {
  const { page, dialogs, store } = setup([{ id: 1, category: '小红' }, { id: 2, category: '大红' }]);
  page.openCategory({ currentTarget: { dataset: { category: '小红' } } });
  page.deleteMotor(eventFor(1));
  dialogs.at(-1).success({ confirm: true });
  assert.equal(page.data.showCategoryFolders, true);
  assert.deepEqual(Array.from(page.data.categoryFolders, (folder) => folder.category), ['大红']);
  assert.equal(store.getMotorState().nextId, 3);
});

test('new profiles enter their own category folder home rather than retaining another user view', () => {
  const { page, store } = setup([{ id: 1, category: '小红' }]);
  page.openCategory({ currentTarget: { dataset: { category: '小红' } } });
  page.showMotorDetail(eventFor(1));
  store.addUser('测试档案');
  store.saveMotorState({ ...store.getMotorState(), nextId: 2, motors: [{ id: 1, category: '黄银', uses: 0 }] });
  page.onShow();
  assert.equal(page.data.showCategoryFolders, true);
  assert.equal(page.data.viewMode, 'grid');
  assert.equal(page.data.detailsOpenId, null);
  assert.deepEqual(Array.from(page.data.categoryFolders, (folder) => folder.category), ['黄银']);
});

test('thumbnail long press marks only its motor due and consumes the release tap without opening details', () => {
  const { page, store, dialogs } = setup([{ id: 1, category: '小红', uses: 2, notes: '保留备注', calibrations: [{ id: 9, unloadedRpm: 31000 }] }, { id: 2, category: '小红' }]);
  page.openCategory({ currentTarget: { dataset: { category: '小红' } } });
  const before = store.getMotorState().motors[0];
  page.onThumbTouchStart();
  page.onThumbLongPress(eventFor(1));
  assert.equal(dialogs.length, 0);
  assert.deepEqual(JSON.parse(JSON.stringify(store.getMotorState().motors[0])), JSON.parse(JSON.stringify({ ...before, needsCleaning: true })));
  assert.equal(store.getMotorState().motors[1].needsCleaning, false);
  assert.equal(page.data.visibleMotors[0].cleanKey, 'due');
  page.showMotorDetail(eventFor(1));
  assert.equal(page.data.viewMode, 'grid');
  page.onThumbTouchStart();
  page.onThumbLongPress(eventFor(1));
  assert.equal(page.data.visibleMotors[0].cleanKey, 'ok');
  assert.equal(store.getMotorState().motors[0].lastCleanedAtUses, 2);
  page.showMotorDetail(eventFor(1));
  assert.equal(page.data.viewMode, 'grid');
  page.onThumbTouchStart();
  page.showMotorDetail(eventFor(1));
  assert.equal(page.data.viewMode, 'list');
  page.markClean(eventFor(1));
  assert.equal(page.data.visibleMotors[0].cleanKey, 'ok');
});

test('long press restores automatically due motors and resets their cleaning interval', () => {
  const { page, store } = setup([{ id: 1, uses: 10, lastCleanedAtUses: 0 }, { id: 2, category: '大红', uses: 2 }, { id: 3, category: '黄银', needsCleaning: true }]);
  assert.deepEqual(Array.from(page.data.motors, (motor) => motor.cleanKey), ['due', 'ok', 'due']);
  page.onThumbLongPress(eventFor(1));
  assert.equal(store.getMotorState().motors[0].lastCleanedAtUses, 10);
  assert.equal(page.data.motors[0].cleanKey, 'ok');
  page.onShow();
  assert.equal(page.data.motors[0].cleanKey, 'ok');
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
  assert.ok(template.indexOf('placeholder="搜索备注"') > template.indexOf('class="modal-sheet finder-sheet"'));
  assert.doesNotMatch(template, /bindinput="onSearch"|motor-backup-link|点击查看 · 长按标记待清洗/);
  const toolbar = template.match(/class="category-navigation"[\s\S]*?(?=\n)/)[0];
  assert.match(toolbar, /bindtap="showCategories"/);
  assert.match(toolbar, /bindtap="openSortPicker"/);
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

test('saving recalibration always returns to the updated category thumbnail grid with history preserved', () => {
  const { page, store } = setup([{ id: 1, category: '小红', unloadedRpm: 31000, current: .6, needsCleaning: true, calibrations: [{ id: 1, at: '2026-01-01T00:00:00.000Z', unloadedRpm: 30000 }] }]);
  page.showMotorDetail(eventFor(1));
  page.openEdit(eventFor(1));
  page.setData({ 'form.category': '大红', 'form.motorYear': '新大红', 'form.unloadedRpm': '32000' });
  page.saveMotor();
  assert.equal(page.data.viewMode, 'grid');
  assert.equal(page.data.selectedCategory, '大红');
  assert.equal(page.data.showCategoryFolders, false);
  assert.equal(page.data.formVisible, false);
  assert.equal(page.data.detailsOpenId, null);
  assert.equal(page.data.historyOpenId, null);
  assert.equal(store.getMotorState().motors[0].calibrations.length, 2);
  assert.equal(store.getMotorState().motors[0].needsCleaning, true);
  assert.deepEqual(Array.from(page.data.categoryFolders, (folder) => folder.category), ['大红']);
  page.openCreate();
  assert.equal(page.data.form.category, '大红');
});

test('motor category controls year choices and filters saved metadata', () => {
  const { page, store } = setup([{ id: 1, category: '小红', motorYear: 'HD', constitution: '高转' }, { id: 2, category: '大红', motorYear: '老大红', constitution: '耐久' }]);
  page.openCreate();
  page.onCategoryChange({ detail: { value: 1 } });
  assert.ok(page.data.yearOptions.includes('HD'));
  page.onYearChange({ detail: { value: page.data.yearOptions.indexOf('HD') } });
  page.setData({ 'form.unloadedRpm': '30000', 'form.current': '0.6', 'form.customAttributes': ['高转'], selectedAttributes: ['高转'] });
  page.saveMotor();
  const saved = store.getMotorState().motors.at(-1);
  assert.equal(saved.category, '小红');
  assert.equal(saved.motorYear, 'HD');
  assert.deepEqual(saved.customAttributes, ['高转']);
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

test('swiping up in an open motor detail moves to the next visible motor', () => {
  const { page, scrolls } = setup([{ id: 1, unloadedRpm: 30000 }, { id: 2, unloadedRpm: 31000 }]);
  page.setData({ detailsOpenId: 1 });
  page.onCardTouchStart({ ...eventFor(1), touches: [{ clientX: 150, clientY: 300 }] });
  page.onCardTouchMove({ touches: [{ clientX: 150, clientY: 220 }] });
  page.onCardTouchEnd({ changedTouches: [{ clientX: 150, clientY: 220 }] });
  assert.equal(page.data.detailsOpenId, 2);
  assert.equal(scrolls.at(-1).selector, '#motor-card-2');
});

test('removing the latest calibration deletes it from the motor history', () => {
  const { page, store } = setup([{ id: 1, unloadedRpm: 31000, calibrations: [
    { id: 1, at: '2026-01-01T00:00:00.000Z', unloadedRpm: 30000 },
    { id: 2, at: '2026-01-02T00:00:00.000Z', unloadedRpm: 31000 },
  ] }]);
  page.removeLatestCalibration({ currentTarget: { dataset: { motorId: 1 } } });
  assert.deepEqual(store.getMotorState().motors[0].calibrations.map((record) => record.id), [1]);
});
