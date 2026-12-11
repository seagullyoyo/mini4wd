const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..', 'wechat-miniprogram');
const plain = (value) => JSON.parse(JSON.stringify(value));

function setup() {
  const saved = new Map();
  const files = new Map();
  const dialogs = [];
  const exports = [];
  const control = {};
  const app = { globalData: {} };
  const wx = {
    env: { USER_DATA_PATH: '/sandbox' },
    getStorageSync(key) {
      if (control.readFailure === key) throw new Error('read failed');
      return saved.has(key) ? plain(saved.get(key)) : '';
    },
    setStorageSync(key, value) {
      if (control.writeFailure && control.writeFailure(key)) throw new Error('quota exceeded');
      saved.set(key, plain(value));
    },
    removeStorageSync(key) { saved.delete(key); },
    getFileSystemManager() { return {
      writeFile(options) { files.set(options.filePath, options.data); options.success(); },
      readFile(options) { options.success({ data: control.badRead ? '{}' : files.get(options.filePath) }); },
    }; },
    addFileToFavorites(options) { exports.push(options); },
    shareFileMessage(options) { exports.push(options); },
    showActionSheet(options) { options.success({ tapIndex: 0 }); },
    chooseMessageFile(options) { options.success({ tempFiles: [control.selectedFile] }); },
    showModal(options) { dialogs.push(options); },
    showToast() {},
    setClipboardData(options) { control.clipboard = options.data; options.success(); },
    getClipboardData(options) { options.success({ data: control.clipboard }); },
  };
  const storeModule = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'utils/storage.js'), 'utf8'), { wx, module: storeModule });
  const store = storeModule.exports;
  const backupModule = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'utils/motor-backup.js'), 'utf8'), {
    require(name) { return name.endsWith('/motor-fields') ? require(path.join(root, 'utils/motor-fields.js')) : store; },
    module: backupModule,
  });
  const backup = backupModule.exports;
  let page;
  vm.runInNewContext(fs.readFileSync(path.join(root, 'pages/mine/index.js'), 'utf8'), {
    wx, getApp() { return app; }, require(name) { return name.endsWith('/storage') ? store : backup; }, Page(value) { page = value; },
  });
  page.setData = function(values) { Object.assign(this.data, values); };
  page.refresh();
  return { store, backup, page, saved, files, dialogs, exports, control, app };
}

function seed(store) {
  const state = store.getMotorState();
  Object.assign(state, {
    nextId: 17, cleanInterval: 8, customAttributeOptions: ['冲刺', '备用'],
    motors: [{ id: 7, nickname: '主力', loadedCurrent: 1.23, notes: '磨合记录\n保留中文', category: '双轴', motorYear: '2025',
      unloadedRpm: 31800, loadedRpm: 28000, current: .63, uses: 14, lastCleanedAtUses: 10, needsCleaning: true,
      customAttributes: ['冲刺'], breakInMethod: '水磨', purchaseDate: '2026-09-01', activationDate: '2026-10-01',
      calibrations: [{ id: 'reading-1', at: '2026-10-01T03:00:00.000Z', unloadedRpm: 31000, loadedRpm: null, current: .6, loadedCurrent: 1.1, excluded: true, suspectedOutlier: true, notes: '待复测' }],
    }],
  });
  store.saveMotorState(state);
  const first = plain(store.getMotorState());
  store.addUser('另一位车友');
  store.saveMotorState({ ...store.getMotorState(), nextId: 2, motors: [{ id: 1, nickname: '备用', uses: 2, calibrations: [] }] });
  return [first, plain(store.getMotorState())];
}

test('file backup survives clearing all mini-program storage and restores every profile and field', () => {
  const { store, backup, saved } = setup();
  const expected = seed(store);
  const file = JSON.stringify(backup.createBackup());
  saved.clear(); // Simulate removal of all local mini-program data, including the registry.
  const parsed = backup.parseBackup(file);
  assert.deepEqual(plain(backup.summarize(parsed)), { users: 2, motors: 2 });
  backup.restoreBackup(parsed);
  const restored = store.getUsers().filter((user) => user.restoredBackupId);
  assert.deepEqual(plain(restored.map((user) => store.getMotorState(user.id))), expected);
  assert.equal(store.getCurrentUser().id, restored[1].id);
  assert.equal(store.getMotorState().nextId, 2);
});

test('restoring preserves existing records and repeated restore is idempotent', () => {
  const { store, backup } = setup();
  seed(store);
  const before = store.getUsers().map((user) => ({ id: user.id, state: plain(store.getMotorState(user.id)) }));
  const parsed = backup.parseBackup(JSON.stringify(backup.createBackup()));
  assert.equal(backup.restoreBackup(parsed).alreadyRestored, false);
  assert.equal(backup.restoreBackup(parsed).alreadyRestored, true);
  assert.equal(store.getUsers().length, 4);
  for (const original of before) assert.deepEqual(plain(store.getMotorState(original.id)), original.state);
});

test('old single-profile JSON restores original IDs and all calibration fields', () => {
  const { store, backup } = setup();
  const expected = seed(store)[0];
  const legacy = { format: 'mini4wd-kit/motor-manager', version: 1, ...expected };
  backup.restoreBackup(backup.parseBackup('\uFEFF' + JSON.stringify(legacy)));
  assert.deepEqual(plain(store.getMotorState()), expected);
});

test('damaged files, unsupported versions and invalid legacy IDs fail before any write', () => {
  const { store, backup, saved } = setup();
  seed(store);
  const snapshot = backup.createBackup();
  const before = JSON.stringify([...saved]);
  for (const text of ['{', 'null', JSON.stringify({ ...snapshot, version: 2 }), JSON.stringify({ ...snapshot, profiles: [] }),
    JSON.stringify({ format: 'mini4wd-kit/motor-manager', version: 1, motors: [{ id: 1 }, { id: 1 }] }),
    JSON.stringify({ format: 'mini4wd-kit/motor-manager', version: 1, motors: [{ id: 1, calibrations: [null] }] }),
    JSON.stringify({ format: 'mini4wd-kit/motor-manager', version: 1, nextId: 1, motors: [{ id: 7 }] })]) {
    assert.throws(() => backup.parseBackup(text));
    assert.equal(JSON.stringify([...saved]), before);
  }
});

test('storage failures during either staging or registry commit roll back and preserve active user', () => {
  for (const failAt of ['profile', 'registry']) {
    const { store, backup, saved, control } = setup();
    seed(store);
    const parsed = backup.parseBackup(JSON.stringify(backup.createBackup()));
    const before = JSON.stringify([...saved]);
    let staged = 0;
    control.writeFailure = (key) => failAt === 'registry' ? key.endsWith('.users.v1') : key.includes('restore-') && ++staged === 2;
    assert.throws(() => backup.restoreBackup(parsed), /现有档案未改动/);
    assert.equal(JSON.stringify([...saved]), before);
  }
});

test('failed reads cannot silently export empty motor archives', () => {
  const { store, backup, control } = setup();
  seed(store);
  control.readFailure = store.toolKey('default', 'motor-manager');
  assert.throws(() => backup.createBackup(), /无法完整读取/);
});

test('backup reminder detects edits to any profile but not just changing current user', () => {
  const { store, backup } = setup();
  seed(store);
  assert.equal(backup.getBackupStatus().changed, true);
  backup.markExported(backup.createBackup());
  assert.equal(backup.getBackupStatus().changed, false);
  store.switchUser('default');
  assert.equal(backup.getBackupStatus().changed, false);
  const state = store.getMotorState(); state.motors[0].notes = '更新'; store.saveMotorState(state);
  assert.equal(backup.getBackupStatus().changed, true);
});

test('export writes and verifies a real JSON file; only successful external export records the date', () => {
  const { store, backup, page, files, exports } = setup();
  seed(store);
  page.exportMotorFile();
  assert.equal(exports.length, 1);
  assert.equal(page.data.backupBusy, true);
  const parsed = backup.parseBackup(files.get(exports[0].filePath));
  assert.equal(parsed.profiles.length, 2);
  assert.equal(backup.getBackupStatus().exportedAt, '');
  exports[0].success();
  assert.equal(page.data.backupBusy, false);
  assert.equal(backup.getBackupStatus().changed, false);
});

test('cancelled export, failed export, copy-only and bad file readback never mark backup as saved', () => {
  for (const outcome of ['cancel', 'failure', 'copy', 'badRead']) {
    const { backup, page, control, exports, dialogs } = setup();
    if (outcome === 'copy') page.exportMotors();
    else {
      control.badRead = outcome === 'badRead';
      page.writeBackupFile('shareFileMessage');
      if (outcome !== 'badRead') exports[0].fail({ errMsg: outcome === 'cancel' ? 'shareFileMessage:fail cancel' : 'failed' });
    }
    assert.equal(backup.getBackupStatus().exportedAt, '');
    assert.equal(page.data.backupBusy, false);
    if (outcome === 'badRead') { assert.equal(exports.length, 0); assert.match(dialogs.at(-1).content, /不完整/); }
  }
});

test('file import requires confirmation, restores all profiles, and updates app active user', () => {
  const { store, backup, page, files, control, saved, dialogs, app } = setup();
  seed(store);
  const text = JSON.stringify(backup.createBackup());
  files.set('/chat/backup.json', text);
  control.selectedFile = { path: '/chat/backup.json', size: Buffer.byteLength(text) };
  saved.clear();
  page.importMotors();
  assert.equal(store.getUsers().length, 1);
  dialogs.at(-1).success({ confirm: true });
  assert.equal(store.getUsers().length, 3);
  assert.equal(store.getCurrentUser().name, '另一位车友');
  assert.equal(app.globalData.activeUser.id, store.getCurrentUser().id);
});

test('cancel, account switch and oversized file leave existing archives untouched', () => {
  for (const outcome of ['cancel', 'switch', 'oversized']) {
    const { store, backup, page, files, control, dialogs } = setup();
    seed(store);
    const text = JSON.stringify(backup.createBackup());
    files.set('/chat/backup.json', text);
    control.selectedFile = { path: '/chat/backup.json', size: outcome === 'oversized' ? backup.MAX_FILE_BYTES + 1 : Buffer.byteLength(text) };
    page.importMotors();
    if (outcome === 'switch') store.switchUser('default');
    if (outcome !== 'oversized') dialogs.at(-1).success({ confirm: outcome !== 'cancel' });
    assert.equal(store.getUsers().length, 2);
    assert.equal(store.getMotorState('default').motors[0].nickname, '主力');
  }
});
