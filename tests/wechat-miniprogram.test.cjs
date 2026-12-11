const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const os = require("node:os");
const vm = require("node:vm");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "..", "wechat-miniprogram");
const app = JSON.parse(fs.readFileSync(path.join(root, "app.json"), "utf8"));

test("importing the repository root resolves the Mini Program app.json", () => {
  const projectRoot = path.resolve(root, "..");
  const config = JSON.parse(fs.readFileSync(path.join(projectRoot, "project.config.json"), "utf8"));
  assert.equal(path.resolve(projectRoot, config.miniprogramRoot), root);
  assert.ok(fs.existsSync(path.join(projectRoot, config.miniprogramRoot, "app.json")));
});

const compilerDirectory = "/Applications/wechatwebdevtools.app/Contents/Resources/app.asar.unpacked/node_modules/wcc-exec";
const wcc = process.env.WECHAT_WCC || path.join(compilerDirectory, "wcc");
test("all WXML pages compile with the WeChat compiler", { skip: !fs.existsSync(wcc) && "Set WECHAT_WCC to the WeChat WXML compiler path" }, () => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "mini4wd-wxml-"));
  try {
    const result = spawnSync(wcc, ["-o", path.join(temporary, "pages.js"), ...app.pages.map((page) => "./" + page + ".wxml")], { cwd: root, encoding: "utf8" });
    assert.equal(result.status, 0, result.error?.message || result.stderr || result.stdout);
    assert.ok(fs.statSync(path.join(temporary, "pages.js")).size > 0);
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
});

test("native Mini Program pages, tab bar, and page assets are complete", () => {
  assert.equal(app.pages.length, 10);
  assert.equal(app.tabBar.list.length, 5);
  assert.equal(app.tabBar.borderStyle, "black");
  assert.equal(app.tabBar.list.at(-1).pagePath, "pages/mine/index");
  assert.equal(app.tabBar.list.at(-1).text, "我的");
  for (const item of app.tabBar.list) {
    assert.ok(item.iconPath && fs.existsSync(path.join(root, item.iconPath)), "Missing tab icon " + item.iconPath);
    assert.ok(item.selectedIconPath && fs.existsSync(path.join(root, item.selectedIconPath)), "Missing active tab icon " + item.selectedIconPath);
  }
  assert.equal(app.plugins, undefined);
  assert.equal(app.permission, undefined);
  for (const page of app.pages) {
    for (const ext of [".js", ".json", ".wxml", ".wxss"]) {
      assert.ok(fs.existsSync(path.join(root, page + ext)), "Missing " + page + ext);
    }
  }
});

test("video replay enables cover-view for native video overlays", () => {
  const config = JSON.parse(fs.readFileSync(path.join(root, "project.private.config.json"), "utf8"));
  assert.equal(config.setting.coverView, true);
});

test("WXML event handlers exist in the matching page scripts", () => {
  for (const page of app.pages) {
    const base = path.join(root, page);
    const wxml = fs.readFileSync(base + ".wxml", "utf8");
    const script = fs.readFileSync(base + ".js", "utf8");
    const handlers = new Set([...wxml.matchAll(/\b(?:bind|catch)(?:tap|input|change|blur|load|longpress|touchstart|touchmove|touchend|touchcancel|longpress)="([A-Za-z_$][\w$]*)"/g)].map((match) => match[1]));
    for (const handler of handlers) {
      assert.match(script, new RegExp("\\b" + handler + "\\s*\\("), page + " is missing handler " + handler);
    }
  }
});

test("Mini Program WXML uses built-in component tags", () => {
  const builtins = new Set("view text button input label picker textarea image scroll-view swiper swiper-item movable-view movable-area cover-view cover-image icon rich-text progress form checkbox checkbox-group radio slider switch navigator block template slot map canvas video camera ad open-data official-account".split(" "));
  for (const page of app.pages) {
    const wxml = fs.readFileSync(path.join(root, page + ".wxml"), "utf8");
    for (const [, tag] of wxml.matchAll(/<\/?([a-z][\w-]*)\b/g)) assert.ok(builtins.has(tag), page + " uses unsupported WXML tag <" + tag + ">");
  }
});

test("Mini Program storage partitions every tool by active user", () => {
  const map = new Map();
  global.wx = {
    getStorageSync: (key) => map.has(key) ? map.get(key) : "",
    setStorageSync: (key, value) => map.set(key, value),
  };
  const storagePath = path.join(root, "utils", "storage.js");
  delete require.cache[require.resolve(storagePath)];
  const storage = require(storagePath);
  assert.deepEqual(storage.getCurrentUser(), { id: "default", name: "默认用户" });
  const first = storage.getMotorState();
  first.motors.push({ id: 1, uses: 2, lastCleanedAtUses: 0 });
  first.nextId = 2;
  storage.saveMotorState(first);
  const friend = storage.addUser("朋友");
  assert.equal(storage.getMotorState().motors.length, 0);
  storage.switchUser("default");
  assert.equal(storage.getMotorState().motors[0].id, 1);
  assert.notEqual(storage.toolKey("default", "roadbooks"), storage.toolKey(friend.id, "roadbooks"));
});

test("each Mini Program foreground resets the stopwatch but preserves saved race records", () => {
  const map = new Map();
  const wx = {
    getStorageSync: (key) => map.has(key) ? map.get(key) : "",
    setStorageSync: (key, value) => map.set(key, value),
  };
  const storageModule = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(root, "utils/storage.js"), "utf8"), { module: storageModule, exports: storageModule.exports, wx });
  const storage = storageModule.exports;
  const record = { id: "saved-race", durationTenths: 123, laps: [], note: "保存成绩" };
  storage.saveRaceState({ timer: { status: "running", elapsedMs: 45600, startedAt: 1, finishedAt: "", laps: [{ durationTenths: 12 }] }, records: [record] });
  let definition;
  vm.runInNewContext(fs.readFileSync(path.join(root, "app.js"), "utf8"), {
    require(request) { assert.equal(request, "./utils/storage"); return storage; },
    App(value) { definition = value; },
  });
  const appInstance = { globalData: { activeUser: null } };
  definition.onLaunch.call(appInstance);
  definition.onShow.call(appInstance);
  let state = storage.getRaceState();
  assert.equal(state.timer.status, "idle");
  assert.equal(state.timer.elapsedMs, 0);
  assert.equal(state.timer.laps.length, 0);
  assert.equal(state.records[0].id, record.id);
  state.timer = { status: "running", elapsedMs: 10, startedAt: Date.now(), finishedAt: "", laps: [] };
  storage.saveRaceState(state);
  definition.onShow.call(appInstance);
  state = storage.getRaceState();
  assert.equal(state.timer.status, "idle");
  assert.equal(state.timer.elapsedMs, 0);
  assert.equal(state.records[0].id, record.id);
});

test("pace calculator uses actual ratios and the expected theoretical speed formula", () => {
  const page = fs.readFileSync(path.join(root, "pages", "pace", "index.js"), "utf8");
  assert.match(page, /ratio:\s*3\.667/);
  assert.match(page, /ratio:\s*4\.05/);
  assert.match(page, /metersPerMinute \* 60 \/ 1000/);
  assert.match(page, /Math\.PI \* diameter/);
});

test("motor calibration history plots all three measurements and allows outlier recovery", () => {
  const template = fs.readFileSync(path.join(root, "pages", "motors", "index.wxml"), "utf8");
  const page = fs.readFileSync(path.join(root, "pages", "motors", "index.js"), "utf8");
  assert.match(template, /<canvas type="2d" id="motor-history-chart"/);
  assert.match(template, /bindtap="removeLatestCalibration"/);
  assert.match(page, /removeLatestCalibration\(event\)/);
  assert.match(page, /drawSeries\("unloadedRpm"/);
  assert.match(page, /drawSeries\("loadedRpm"/);
  assert.match(page, /drawSeries\("current"/);
  assert.match(page, /record\.excluded/);
  assert.match(page, /20000 \+ tick \* 5000/);
});

test("new motor form marks unloaded RPM and current as required", () => {
  const template = fs.readFileSync(path.join(root, "pages", "motors", "index.wxml"), "utf8");
  const page = fs.readFileSync(path.join(root, "pages", "motors", "index.js"), "utf8");
  assert.match(template, /空载转速 RPM[\s\S]*required-mark/);
  assert.match(template, /电流 A[\s\S]*required-mark/);
  assert.match(page, /新增马达需填写空载转速和空载电流/);
});

test("motor capsule collection and full detail sheet expose clean actions and plain terms", () => {
  const template = fs.readFileSync(path.join(root, "pages", "motors", "index.wxml"), "utf8");
  assert.match(template, /class="motor-capsule-grid"/);
  assert.match(template, /bindtap="openMotorDetail"/);
  assert.match(template, /catchlongpress="onCapsuleLongPress"/);
  assert.doesNotMatch(template, /toggleViewMode|motor-swipe|swipe-delete/);
  assert.match(template, /class="ui-button primary-button recalibrate-button detail-edit-btn"[^>]*bindtap="openEdit"/);
  assert.match(template, /class="ui-button clean-quick"[^>]*bindtap="markClean"/);
  assert.match(template, /class="history-toggle"[^>]*bindtap="toggleHistory"/);
  assert.match(template, /剔除最新1条数据/);
  assert.match(template, /class="ui-button motor-status-pill pill[\s\S]*bindtap="openStatusPicker"/);
  assert.match(template, /class="ui-button sort-pill-button"[^>]*bindtap="openSortPicker"/);
  assert.match(template, /bindtap="toggleTempMark"/);
  assert.match(template, /马达品类/);
  assert.match(template, /马达年份 \/ 版本/);
  assert.match(template, /启用日期/);
  assert.match(template, /id="dyno-live-chart"/);
  assert.doesNotMatch(template, /自定义属性|attributePickerOptions|磨合日期|磨合方式|购买日期|bindtap="changeUses"|detail-uses-stepper/);
  assert.doesNotMatch(template, /bindtap="openFilter"/);
});

test("reserved tab combines brake simulator, corner simulator, drivetrain diagnostics, roadbook, and video analysis in expandable drawers", () => {
  const template = fs.readFileSync(path.join(root, "pages", "reserved", "index.wxml"), "utf8");
  const page = fs.readFileSync(path.join(root, "pages", "reserved", "index.js"), "utf8");
  assert.match(template, /data-module="brake"/);
  assert.match(template, /data-module="corner"/);
  assert.match(template, /data-module="battery"/);
  assert.match(template, /data-module="diagnostics"/);
  assert.match(template, /data-module="roadbook"/);
  assert.match(template, /data-module="video"/);
  assert.match(template, /同车双坡难点冲突对比/);
  assert.match(template, /传动诊断/);
  assert.match(template, /根据跑道图生成3D图形，并解析配速区间和最优走线方案/);
  assert.match(template, /精彩回放追踪目标车/);
  assert.match(template, /wx:if="\{\{openModule === 'brake'\}\}"/);
  assert.match(template, /wx:if="\{\{openModule === 'diagnostics'\}\}"/);
  assert.match(template, /wx:if="\{\{openModule === 'roadbook'\}\}"/);
  assert.match(template, /wx:if="\{\{openModule === 'video'\}\}"/);
  assert.match(page, /openBrakeSimulator\(\)/);
  assert.match(page, /openRoadbook\(\)/);
  assert.match(page, /openVideoAnalysis\(\)/);
});

test("highlight replay uses local frame decoding, one target selection, and live tracking overlay", () => {
  const template = fs.readFileSync(path.join(root, "pages", "slow-motion", "index.wxml"), "utf8");
  const page = fs.readFileSync(path.join(root, "pages", "slow-motion", "index.js"), "utf8");
  const styles = fs.readFileSync(path.join(root, "pages", "slow-motion", "index.wxss"), "utf8");
  assert.match(template, /id="tracking-stage"/);
  assert.match(template, /<video id="source-video"/);
  assert.match(template, /bindloadedmetadata="onNativeVideoLoaded"/);
  assert.match(template, /<cover-view class="tracking-overlay"/);
  assert.match(template, /class="stage-badge video-error-badge"/);
  assert.match(template, /disabled="\{\{!ready \|\| !frameAvailable \|\| playing\}\}"/);
  assert.match(template, /bindtap="zoomIn"/);
  assert.match(template, /bindtap="zoomOut"/);
  assert.match(template, /bindtap="resetZoom"/);
  assert.match(template, /双指缩放\/移动/);
  assert.match(template, /class="live-target/);
  assert.match(template, /catchtouchstart="onSelectionStart"/);
  assert.match(template, /catchtouchmove="onSelectionMove"/);
  assert.match(template, /bindtap="beginSelection"/);
  assert.match(template, /逐帧跟踪并在遮挡后自动搜索恢复/);
  assert.doesNotMatch(template, /laneOptions|关键帧|方向键|highlight-video/);
  assert.match(page, /MAX_VIDEO_BYTES = 200 \* 1024 \* 1024/);
  assert.match(page, /MAX_VIDEO_SECONDS = 40/);
  assert.match(page, /mediaType: \["video"\]/);
  assert.match(page, /createVideoDecoder/);
  assert.match(page, /abortAudio: true/);
  assert.match(page, /getFrameData/);
  assert.match(page, /decodeError: message/);
  assert.match(template, /解码器返回：\{\{decodeError\}\}/);
  assert.match(template, /bindtap="retryDecoder"/);
  assert.doesNotMatch(page + template, /暂未切换到云端/);
  assert.match(page, /processFrame\(frame\)/);
  assert.match(page, /createVideoContext\("source-video", this\)/);
  assert.match(page, /this\.beginPinch\(touches\)/);
  assert.match(page, /this\.updatePinch\(touches\)/);
  assert.match(page, /this\.touchPosition\(touch\)/);
  assert.match(page, /clearPreviewTimer\(\)/);
  assert.match(page, /resetDecodePosition\(seconds\)/);
  assert.doesNotMatch(page, /putImageData\(imageData, 0, 0\)/);
  assert.match(styles, /\.tracking-overlay/);
  assert.match(styles, /\.live-target/);
});

test("local tracker follows appearance and reports searching after occlusion", () => {
  const track = require(path.join(root, "utils", "highlight-track.js"));
  const frame = (color) => {
    const data = new Uint8Array(32 * 24 * 4);
    for (let y = 8; y < 14; y += 1) for (let x = 12; x < 20; x += 1) {
      const i = (y * 32 + x) * 4;
      data[i] = color[0]; data[i + 1] = color[1]; data[i + 2] = color[2]; data[i + 3] = 255;
    }
    return { width: 32, height: 24, data: data.buffer, pkPts: 0 };
  };
  const tracker = new track.RobustLocalTracker({ maxSampleWidth: 64, maxLostFrames: 2 });
  const start = tracker.initialize(frame([220, 30, 30]), { x: 0.5, y: 0.46, width: 0.25, height: 0.25 });
  assert.equal(start.state, "tracking");
  const followed = tracker.update(frame([220, 30, 30]));
  assert.equal(followed.state, "tracking");
  const occluded = tracker.update({ width: 32, height: 24, data: new Uint8Array(32 * 24 * 4).buffer, pkPts: 33 });
  assert.equal(occluded.state, "searching");
  assert.ok(occluded.confidence < followed.confidence);
});

test("highlight selection stores a normalized target box", () => {
  let page;
  const toastCalls = [];
  const wx = { showToast(options) { toastCalls.push(options); } };
  const script = fs.readFileSync(path.join(root, "pages", "slow-motion", "index.js"), "utf8");
  vm.runInNewContext(script, {
    Page(definition) { page = definition; },
    wx,
    require(request) { return request.includes("highlight-track") ? require(path.join(root, "utils", "highlight-track.js")) : {}; },
    Date,
    Math,
    String,
    Number,
  });
  page.setData = function (values, callback) { Object.assign(this.data, values); if (callback) callback(); };
  Object.assign(page.data, { stageWidth: 300, stageHeight: 200, ready: true, selecting: true, selectionFrameReady: true });
  page._lastFrame = { width: 32, height: 24, data: new Uint8Array(32 * 24 * 4).buffer, pkPts: 0 };
  page._stageRect = { left: 20, top: 40, width: 300, height: 200 };
  page.onSelectionStart({ touches: [{ clientX: 110, clientY: 90 }] });
  assert.ok(page._selectionStart, "drag start is applied synchronously");
  page.onSelectionMove({ touches: [{ clientX: 170, clientY: 150 }] });
  assert.ok(page.data.selectionWidth > 0);
  page.onSelectionEnd({ touches: [], changedTouches: [{ clientX: 170, clientY: 150 }] });
  assert.equal(page.data.hasTarget, true);
  assert.equal(page.data.selecting, false);
  assert.ok(Math.abs(page._tracker.box.width - 0.2) < 1e-9);
  assert.ok(Math.abs(page._tracker.box.height - 0.3) < 1e-9);
  page._lastPtsRaw = null;
  page._ptsScale = null;
  assert.equal(page.frameTime({ pkPts: 0 }), 0);
  assert.equal(page.frameTime({ pkPts: 33333 }), 0.033333);
  page._lastPtsRaw = null;
  page._ptsScale = null;
  assert.equal(page.frameTime({ pkPts: 0 }), 0);
  assert.equal(page.frameTime({ pkPts: 33 }), 0.033);
  Object.assign(page.data, { selecting: true, selectionFrameReady: true });
  page.onSelectionStart({ touches: [{ clientX: 70, clientY: 140 }, { clientX: 170, clientY: 140 }] });
  page.onSelectionMove({ touches: [{ clientX: 40, clientY: 140 }, { clientX: 220, clientY: 140 }] });
  assert.equal(page.data.zoomText, "1.8×");
  assert.equal(page.data.zoomPanX, 50);
  assert.ok(Math.abs(page.selectionPoint({ clientX: 220, clientY: 140 }).x - 0.5) < 1e-9);
  page.onSelectionEnd({ touches: [], changedTouches: [] });
  assert.equal(page._gestureMode, null);
  page.resetZoom();
  assert.equal(page.data.zoomScale, 1);
  assert.equal(page.data.zoomPanX, 0);
});

test("highlight decoder surfaces the native start error for diagnosis", async () => {
  let page;
  const canvas = { getContext: () => ({}) };
  const wx = {
    createVideoContext() { return { pause() {}, seek() {}, play() {} }; },
    createSelectorQuery() {
      const query = {
        in() { return query; },
        select(selector) { assert.equal(selector, "#tracking-stage"); return query; },
        boundingClientRect(callback) { query._callback = callback; return query; },
        exec() { query._callback({ width: 320, height: 180 }); },
      };
      return query;
    },
    createVideoDecoder() {
      return {
        on() {},
        start() { return Promise.reject({ errMsg: "start:fail unsupported codec" }); },
        stop() {},
        remove() {},
      };
    },
  };
  vm.runInNewContext(fs.readFileSync(path.join(root, "pages/slow-motion/index.js"), "utf8"), {
    Page(definition) { page = definition; },
    wx,
    require(request) { return request.includes("highlight-track") ? require(path.join(root, "utils/highlight-track.js")) : {}; },
    Date,
    Math,
    String,
    Number,
    Promise,
  });
  page.setData = function (values, callback) { Object.assign(this.data, values); if (callback) callback(); };
  Object.assign(page.data, { videoPath: "/temporary/race.mp4", stageWidth: 320, duration: 12 });
  page._source = { width: 640, height: 360 };
  await page.initDecoder();
  assert.equal(page.data.trackingState, "本地解码失败");
  assert.equal(page.data.decodeError, "unsupported codec");
  assert.match(page.data.trackingText, /没有云端跟踪服务/);
});

test("roadbook draws the selected defensive or aggressive path over the course image", () => {
  const template = fs.readFileSync(path.join(root, "pages", "roadbook", "index.wxml"), "utf8");
  const page = fs.readFileSync(path.join(root, "pages", "roadbook", "index.js"), "utf8");
  assert.match(template, /id="roadbook-route-canvas"/);
  assert.match(page, /currentRoute\.pathPoints/);
  assert.match(page, /this\.data\.routeView === "aggressive"/);
  assert.match(page, /drawRouteCanvas\(\)/);
});

function loadPacePage() {
  const vm = require('node:vm');
  let page;
  vm.runInNewContext(fs.readFileSync(path.join(root, 'pages/pace/index.js'), 'utf8'), {
    Page(definition) { page = definition; },
    wx: { pageScrollTo() {} },
  });
  page.setData = function (values) { Object.assign(this.data, values); };
  return page;
}

test('reference cell restores matching chassis, ratio, RPM, diameter and selected cell', () => {
  const page = loadPacePage();
  page.selectDrive({ currentTarget: { dataset: { type: 'single' } } });
  const table = page.data.referenceTables[1];
  const row = table.rows[2];
  const cell = row.values[2];
  page.useReference({ currentTarget: { dataset: { ratio: table.ratio, rpm: row.rpmValue, diameter: cell.diameter } } });
  assert.equal(page.data.driveType, 'midship');
  assert.equal(page.data.gearIndex, 1);
  assert.equal(page.data.diameter, '23');
  assert.equal(page.data.rpm, '30000');
  assert.equal(page.data.speedText, cell.speed);
  assert.equal(page.data.selectedReference, cell.key);
});

test('gear selection owns actual ratio, renders direct highlight cards without dropdown, and agrees with calculator', () => {
  const paceTemplate = fs.readFileSync(path.join(root, 'pages/pace/index.wxml'), 'utf8');
  assert.match(paceTemplate, /class="ui-button gear-card/);
  assert.match(paceTemplate, /bindtap="selectGear"/);
  assert.doesNotMatch(paceTemplate, /<picker\b/);
  const page = loadPacePage();
  page.onNumberInput({ currentTarget: { dataset: { field: 'ratio' } }, detail: { value: '3.9' } });
  assert.equal(page.data.ratio, '3.5');
  page.selectGear({ currentTarget: { dataset: { index: '1' } } });
  assert.equal(page.data.gearIndex, 1);
  assert.equal(page.data.ratio, '3.667');
  assert.match(page.data.gearLabel, /^3\.7:1\/.+蛋糕齿\+.+传动齿$/);
  assert.equal(page.data.speedText, (28000 / 3.667 * Math.PI * 22.5 * 60 / 1000000).toFixed(3));
  for (const table of page.data.referenceTables) for (const row of table.rows) for (const cell of row.values) {
    page.useReference({ currentTarget: { dataset: { ratio: table.ratio, rpm: row.rpmValue, diameter: cell.diameter } } });
    assert.equal(page.data.speedText, cell.speed);
  }
  page.onNumberInput({ currentTarget: { dataset: { field: 'rpm' } }, detail: { value: '' } });
  assert.equal(page.data.speedText, '—');
});

test('pace page places theoretical km/h result at top without tabs, m/s, or real-ground estimate', () => {
  const paceTemplate = fs.readFileSync(path.join(root, 'pages/pace/index.wxml'), 'utf8');
  const heroIdx = paceTemplate.indexOf('class="result-hero"');
  const driveIdx = paceTemplate.indexOf('class="panel drive-panel"');
  const calcIdx = paceTemplate.indexOf('class="panel calculator-panel"');
  assert.ok(heroIdx > 0 && heroIdx < driveIdx && driveIdx < calcIdx, 'result-hero must appear above drive and calculator panels');
  assert.doesNotMatch(paceTemplate, /pace-tool-tabs|传动诊断|m\/s|下地实跑/);
  assert.match(paceTemplate, /理论轮速/);
  assert.match(paceTemplate, /km\/h/);
  const page = loadPacePage();
  assert.equal(page.data.mpsText, undefined);
  assert.equal(page.data.realKmhText, undefined);
  page.onNumberInput({ currentTarget: { dataset: { field: 'rpm' } }, detail: { value: '30000' } });
  assert.equal(page.data.speedText, (30000 / 3.5 * Math.PI * 22.5 * 60 / 1000000).toFixed(3));
});

test('race page uses one central action for start and five lap finishes', () => {
  const page = fs.readFileSync(path.join(root, 'pages/race/index.js'), 'utf8');
  const template = fs.readFileSync(path.join(root, 'pages/race/index.wxml'), 'utf8');
  assert.match(template, /class="ui-button quiet-button sticks3-pill"/);
  assert.doesNotMatch(template, /StickS3 硬件秒表|以设备计时为准/);
  assert.match(template, /bindtap="handleMainAction"/);
  assert.match(template, /bindtap="resetTimer"/);
  assert.doesNotMatch(template, /暂停/);
  assert.match(page, /laps\.length === 5/);
  assert.match(page, /durationTenths/);
  assert.match(page, /round/);
  assert.match(page, /LANE_OPTIONS/);
  assert.match(page, /onLaneChange/);
  assert.match(page, /isMyCar/);
  assert.match(template, /bindtouchstart="onRecordTouchStart"/);
  assert.match(template, /catchtap="deleteRecord"/);
  assert.match(template, /bindtap="clearRecords"/);
  assert.match(page, /clearRecords\(\)/);
  assert.match(page, /vibrateShort/);
  assert.match(page, /vibrateLong/);
  assert.match(page, /playSystemSound/);
  assert.match(page, /_ignoreNextTap/);
  assert.match(page, /_lastActionAt/);
  assert.match(page, /900/);
  assert.match(page, /_stopwatchPressStartedAt/);
  assert.doesNotMatch(page, /this\._timer\.laps\.length !== 5/);
  assert.match(template, /pressPulse \? 'is-pulsing'/);
  assert.doesNotMatch(template, /bindlongpress="finishByLongPress"/);
  assert.match(template, /长按结束/);
  assert.match(template, /发车道次/);
  assert.match(template, /laneOptions/);
  assert.match(template, /item\.laneText/);
});

test('race lap splits use seconds-only formatting and color each lap against its average', () => {
  const page = fs.readFileSync(path.join(root, 'pages/race/index.js'), 'utf8');
  const template = fs.readFileSync(path.join(root, 'pages/race/index.wxml'), 'utf8');
  const styles = fs.readFileSync(path.join(root, 'pages/race/index.wxss'), 'utf8');
  assert.match(page, /formatLapDuration = \(tenths\) => .*toFixed\(1\)/);
  assert.match(page, /durationTenths \* laps\.length - lapTotal/);
  assert.match(template, /wx:for="\{\{item\.lapItems\}\}"/);
  assert.match(template, /lap-result-index/);
  assert.match(styles, /lap-below-average[\s\S]*lap-above-average[\s\S]*lap-equal-average/);
  assert.match(styles, /stopwatch-tap/);
  assert.match(styles, /stopwatch-orbit-pulse/);
  assert.match(styles, /stopwatch-finish-orbit/);
});

test("mobile brake simulator shares exact physics core, runs 3-stage setup/suggest/demo flow, and renders dual-ramp canvas + 2.8x touch loupe", async () => {
  const webCore = fs.readFileSync(path.resolve(root, "..", "ramp-simulator", "ramp-sim-core.js"), "utf8");
  const mpCore = fs.readFileSync(path.join(root, "utils", "ramp-sim-core.js"), "utf8");
  assert.equal(mpCore, webCore, "Mini Program ramp-sim-core.js must stay in exact sync with web ramp-sim-core.js");

  const storeMap = new Map();
  let drawOps = 0;
  let mat = { sx: 1, sy: 1, tx: 0, ty: 0 };
  const matStack = [];
  const recordedArcs = [];
  const mockCtx = {
    scale(sx, sy) {
      mat = { sx: mat.sx * sx, sy: mat.sy * sy, tx: mat.tx, ty: mat.ty };
    },
    clearRect() {
      recordedArcs.length = 0;
    },
    fillRect() { drawOps += 1; },
    beginPath() {},
    moveTo() {},
    lineTo() {},
    closePath() {},
    fill() { drawOps += 1; },
    stroke() { drawOps += 1; },
    clip() {},
    save() { matStack.push({ ...mat }); },
    restore() { if (matStack.length) mat = matStack.pop(); },
    arc(x, y, r) {
      drawOps += 1;
      recordedArcs.push({
        rawX: x,
        rawY: y,
        r,
        sx: mat.sx,
        screenX: mat.tx + mat.sx * x,
        screenY: mat.ty + mat.sy * y,
      });
    },
    rect() {},
    translate(dx, dy) {
      mat = { sx: mat.sx, sy: mat.sy, tx: mat.tx + mat.sx * dx, ty: mat.ty + mat.sy * dy };
    },
    setLineDash() {},
    fillText() { drawOps += 1; mockCtx._textOps = (mockCtx._textOps || 0) + 1; },
    measureText: (t) => ({ width: String(t).length * 6 }),
  };
  let wBacking = 0;
  const mockCanvasNode = {
    get width() { return wBacking; },
    set width(v) {
      wBacking = v;
      mat = { sx: 1, sy: 1, tx: 0, ty: 0 };
      matStack.length = 0;
    },
    height: 0,
    getContext: () => mockCtx,
  };
  const wxMock = {
    getStorageSync: (k) => (storeMap.has(k) ? storeMap.get(k) : ""),
    setStorageSync: (k, v) => storeMap.set(k, v),
    getWindowInfo: () => ({ pixelRatio: 2 }),
    vibrateShort() {},
    createSelectorQuery() {
      const q = {
        in() { return q; },
        select() { return q; },
        fields(_opts, cb) {
          q._cb = () => [{ node: mockCanvasNode, width: 340, height: 300 }];
          if (cb) q._userCb = cb;
          return q;
        },
        boundingClientRect(cb) {
          q._rectCb = cb;
          return q;
        },
        exec(cb) {
          if (q._rectCb) q._rectCb({ left: 10, top: 20, width: 340, height: 300 });
          if (cb && q._cb) cb(q._cb());
        },
      };
      return q;
    },
  };
  global.wx = wxMock;
  const storagePath = path.join(root, "utils", "storage.js");
  const rampCorePath = path.join(root, "utils", "ramp-sim-core.js");
  delete require.cache[require.resolve(storagePath)];
  delete require.cache[require.resolve(rampCorePath)];
  const mpStorage = require(storagePath);
  const mpRampSim = require(rampCorePath);

  function assertNoUndefined(val, pathStr = "setData") {
    assert.notEqual(val, undefined, pathStr + " must never be undefined in WeChat setData");
    if (val && typeof val === "object") {
      if (Array.isArray(val) || Object.prototype.toString.call(val) === "[object Array]") {
        Array.from(val).forEach((item, idx) => assertNoUndefined(item, `${pathStr}[${idx}]`));
      } else {
        for (const k of Object.keys(val)) {
          assertNoUndefined(val[k], `${pathStr}.${k}`);
        }
      }
    }
  }

  let page;
  vm.runInNewContext(fs.readFileSync(path.join(root, "pages", "brake", "index.js"), "utf8"), {
    Page(def) { page = def; },
    wx: wxMock,
    require(req) {
      if (req.includes("ramp-sim-core")) return mpRampSim;
      if (req.includes("storage")) return mpStorage;
      throw new Error("Unexpected require: " + req);
    },
    Promise,
    setTimeout,
    clearTimeout,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Map,
    Object,
  });
  page.setData = function (patch, cb) {
    assertNoUndefined(patch);
    Object.assign(this.data, patch);
    if (cb) cb();
  };

  page.onLoad();
  assert.equal(page.data.stage, "setup");
  assert.deepEqual(Array.from(page.data.rampOptions, (o) => o.label), ["超级BA", "45°坡弯", "自定义弧度"]);
  assert.equal(page.data.rampAKey, "super-ba");
  assert.equal(page.data.rampBKey, "bank-45");

  // Verify custom arc controls work cleanly
  page.selectRampPreset({ currentTarget: { dataset: { slot: "B", key: "custom" } } });
  page.stepCustomKappa({ currentTarget: { dataset: { slot: "B", delta: "0.0002" } } });
  assert.match(page.data.customRadiusTextB, /^R = \d+\.\d mm$/);
  page.selectRampPreset({ currentTarget: { dataset: { slot: "B", key: "bank-45" } } });

  // Stage 1: Adjust tire diameter and front/rear tray lifts
  page.selectWheelPreset({ currentTarget: { dataset: { val: "23.5" } } });
  assert.equal(page.data.form.wheelDiameter, "23.5");
  page.stepMountField({ currentTarget: { dataset: { side: "front", field: "lift", delta: "0.5" } } });
  page.stepMountField({ currentTarget: { dataset: { side: "rear", field: "length", delta: "-2" } } });
  assert.equal(page.data.form.frontLift, "0.5");
  assert.equal(page.data.form.rearLength, "48");

  // Stage 2: Run async slice-yielding 24-topology optimizer & verify fast completion + live progress
  const optStart = Date.now();
  const seenPcts = [];
  const origSetData = page.setData;
  page.setData = function (patch, cb) {
    if (typeof patch.computePct === "number") seenPcts.push(patch.computePct);
    origSetData.call(this, patch, cb);
  };
  page.runOptimize();
  while (page.data.computing && Date.now() - optStart < 2500) {
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  const optElapsed = Date.now() - optStart;
  assert.ok(optElapsed < 1500, `Expected fast non-blocking optimization (<1500ms), took ${optElapsed}ms`);
  assert.ok(seenPcts.length >= 2, "Expected incremental progress updates during async optimization");
  assert.equal(page.data.computing, false);
  assert.equal(page.data.stage, "suggest");
  assert.equal(page.data.hasSuggestion, true);
  assert.equal(page.data.suggestionFeasible, true);
  assert.equal(page.data.topPlans.length, 3);
  assert.ok(Number(page.data.activePlan.leftStrength) > 0);
  const brakeWxml = fs.readFileSync(path.join(root, "pages", "brake", "index.wxml"), "utf8");
  assert.match(brakeWxml, /设定清单/);
  assert.doesNotMatch(brakeWxml, /贴车施工清单/);
  assert.ok(page.data.activePlan.setupRows.length >= 1, "Expected structured aligned setupRows for enabled items");
  const opsAfterBlueprint = drawOps;
  assert.ok(opsAfterBlueprint > 10, "Blueprint 2D canvas should draw flat assembly");
  assert.equal(mockCtx._textOps || 0, 0, "Blueprint canvas must not draw floating text labels over the flat assembly diagram");

  // Test 3x front/rear closeup zoom & Top 2 plan switch
  page.setBlueprintZoom({ currentTarget: { dataset: { zoom: "rear" } } });
  assert.equal(page.data.blueprintZoom, "rear");
  assert.equal(mockCtx._textOps || 0, 0, "Closeup blueprint canvas must also stay free of floating text");
  page.selectPlanRank({ currentTarget: { dataset: { rank: "2" } } });
  assert.equal(page.data.selectedRank, 2);

  // Stage 3: Switch to dual-ramp demo, jump to peak brake, render touch 2.8x loupe, and tweak part in drawer
  page.switchStage({ currentTarget: { dataset: { stage: "demo" } } });
  assert.equal(page.data.stage, "demo");
  page.jumpToPeakBrake();
  assert.ok(page.data.progressPermille >= 0 && page.data.progressPermille <= 1000);

  // Find a wheel arc drawn on the top band (sx === 2 from dpr=2) before touching
  const mainWheelArc = recordedArcs.find((a) => Math.abs(a.sx - 2) < 1e-6 && a.r > 8 && a.rawY < 140);
  assert.ok(mainWheelArc, "Expected main wheel arc in top demo band");

  // Touch that exact wheel center using native WeChat CanvasTouch { x, y } (no clientX/clientY!)
  const opsBeforeLoupe = drawOps;
  page.onCanvasTouchStart({ touches: [{ identifier: 0, x: mainWheelArc.rawX, y: mainWheelArc.rawY }] });
  assert.ok(page._loupe, "CanvasTouch { x, y } should activate 2.8x offset loupe synchronously");
  assert.ok(drawOps > opsBeforeLoupe, "Loupe touch should re-render magnified scene");

  // Verify 1:1 optical alignment: the loupe lens rim (r === 56 at sx === 2) and the magnified wheel (sx === 2 * 2.8 = 5.6) share exact screen center!
  const loupeRim = recordedArcs.find((a) => Math.abs(a.sx - 2) < 1e-6 && a.r === 56);
  const zoomedWheel = recordedArcs.find((a) => Math.abs(a.sx - 5.6) < 1e-4 && Math.abs(a.r - mainWheelArc.r) < 1.5);
  assert.ok(loupeRim && zoomedWheel, "Expected loupe rim and zoomed wheel inside loupe");
  assert.ok(Math.abs(zoomedWheel.screenX - loupeRim.screenX) < 1e-6, `Loupe X mismatch: ${zoomedWheel.screenX} vs ${loupeRim.screenX}`);
  assert.ok(Math.abs(zoomedWheel.screenY - loupeRim.screenY) < 1e-6, `Loupe Y mismatch: ${zoomedWheel.screenY} vs ${loupeRim.screenY}`);

  page.onCanvasTouchEnd();
  assert.equal(page._loupe, null);

  // Manual tuner drawer
  page.openTuner();
  assert.equal(page.data.tunerOpen, true);
  page.stepBrakeField({ currentTarget: { dataset: { id: "rear", field: "edgeDist", delta: "0.5" } } });
  page.closeTuner();
  assert.equal(page.data.tunerOpen, false);

  // Per-user storage isolation
  mpStorage.addUser("二号车手");
  page.onShow();
  assert.equal(page.data.form.wheelDiameter, "22.8");
  page.onUnload();
});

test("mobile corner & auxiliary roller simulator pre-computes default plan, optimizes 5-lane targets non-blockingly, and renders 1:1 2.8x touch loupe", async () => {
  const webCore = fs.readFileSync(path.resolve(root, "..", "corner-simulator", "corner-sim-core.js"), "utf8");
  const mpCore = fs.readFileSync(path.join(root, "utils", "corner-sim-core.js"), "utf8");
  assert.equal(mpCore, webCore, "Mini Program corner-sim-core.js must stay in exact sync with web corner-sim-core.js");

  // Reserved page includes corner simulator drawer entry
  const reservedWxml = fs.readFileSync(path.join(root, "pages", "reserved", "index.wxml"), "utf8");
  const reservedJs = fs.readFileSync(path.join(root, "pages", "reserved", "index.js"), "utf8");
  assert.match(reservedWxml, /data-module="corner"/);
  assert.match(reservedJs, /openCornerSimulator\s*\(\)[\s\S]*\/pages\/corner\/index/);

  const storeMap = new Map();
  let drawOps = 0;
  let mat = { sx: 1, sy: 1, tx: 0, ty: 0 };
  const matStack = [];
  const recordedArcs = [];
  const mockCtx = {
    scale(sx, sy) {
      mat = { sx: mat.sx * sx, sy: mat.sy * sy, tx: mat.tx, ty: mat.ty };
    },
    clearRect() {
      recordedArcs.length = 0;
    },
    fillRect() { drawOps += 1; },
    strokeRect() { drawOps += 1; },
    beginPath() {},
    moveTo() {},
    lineTo() {},
    closePath() {},
    fill() { drawOps += 1; },
    stroke() { drawOps += 1; },
    clip() {},
    save() { matStack.push({ ...mat }); },
    restore() { if (matStack.length) mat = matStack.pop(); },
    arc(x, y, r) {
      drawOps += 1;
      recordedArcs.push({
        rawX: x,
        rawY: y,
        r,
        sx: mat.sx,
        screenX: mat.tx + mat.sx * x,
        screenY: mat.ty + mat.sy * y,
      });
    },
    rect() {},
    translate(dx, dy) {
      mat = { sx: mat.sx, sy: mat.sy, tx: mat.tx + mat.sx * dx, ty: mat.ty + mat.sy * dy };
    },
    setLineDash() {},
    fillText() { drawOps += 1; mockCtx._textOps = (mockCtx._textOps || 0) + 1; },
    measureText: (t) => ({ width: String(t).length * 6 }),
  };
  let wBacking = 0;
  const mockCanvasNode = {
    get width() { return wBacking; },
    set width(v) {
      wBacking = v;
      mat = { sx: 1, sy: 1, tx: 0, ty: 0 };
      matStack.length = 0;
    },
    height: 0,
    getContext: () => mockCtx,
  };
  const wxMock = {
    getStorageSync: (k) => (storeMap.has(k) ? storeMap.get(k) : ""),
    setStorageSync: (k, v) => storeMap.set(k, v),
    getWindowInfo: () => ({ pixelRatio: 2 }),
    vibrateShort() {},
    createSelectorQuery() {
      const q = {
        in() { return q; },
        select() { return q; },
        fields(_opts, cb) {
          q._cb = () => [{ node: mockCanvasNode, width: 340, height: 310 }];
          if (cb) q._userCb = cb;
          return q;
        },
        boundingClientRect(cb) {
          q._rectCb = cb;
          return q;
        },
        exec(cb) {
          if (q._rectCb) q._rectCb({ left: 10, top: 20, width: 340, height: 310 });
          if (cb && q._cb) cb(q._cb());
        },
      };
      return q;
    },
  };
  global.wx = wxMock;
  const storagePath = path.join(root, "utils", "storage.js");
  const cornerCorePath = path.join(root, "utils", "corner-sim-core.js");
  delete require.cache[require.resolve(storagePath)];
  delete require.cache[require.resolve(cornerCorePath)];
  const mpStorage = require(storagePath);
  const mpCornerSim = require(cornerCorePath);

  function assertNoUndefined(val, pathStr = "setData") {
    assert.notEqual(val, undefined, pathStr + " must never be undefined in WeChat setData");
    if (val && typeof val === "object") {
      if (Array.isArray(val) || Object.prototype.toString.call(val) === "[object Array]") {
        Array.from(val).forEach((item, idx) => assertNoUndefined(item, `${pathStr}[${idx}]`));
      } else {
        for (const k of Object.keys(val)) {
          assertNoUndefined(val[k], `${pathStr}.${k}`);
        }
      }
    }
  }

  let page;
  vm.runInNewContext(fs.readFileSync(path.join(root, "pages", "corner", "index.js"), "utf8"), {
    Page(def) { page = def; },
    wx: wxMock,
    require(req) {
      if (req.includes("corner-sim-core")) return mpCornerSim;
      if (req.includes("storage")) return mpStorage;
      throw new Error("Unexpected require: " + req);
    },
    Promise,
    setTimeout,
    clearTimeout,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Map,
    Set,
    Object,
  });
  page.setData = function (patch, cb) {
    assertNoUndefined(patch);
    Object.assign(this.data, patch);
    if (cb) cb();
  };

  // 1. Default pre-computed recommendation immediately available on load
  page.onLoad();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(page.data.stage, "plan");
  assert.equal(page.data.suggestionFeasible, true);
  assert.equal(page.data.topPlans.length, 3);
  assert.equal(page.data.activePlan.front.enabled, true);
  assert.equal(page.data.activePlan.rear.enabled, false);
  assert.deepEqual(Array.from(page.data.laneMatrix, (m) => m.wantTouch), [true, true, false, false, false]);
  assert.ok(Array.from(page.data.laneMatrix).every((m) => m.met === true), "All 5 lanes should meet default goal");
  assert.ok(drawOps > 8, "Top-down layout canvas should render immediately on load");

  async function waitCornerOpt() {
    const start = Date.now();
    while (page.data.computing && Date.now() - start < 2500) {
      await new Promise((r) => setTimeout(r, 12));
    }
  }

  // 2. Select [1, 5] touch & [2, 3, 4] non-touch (toggle Lane 2 off, Lane 5 on) -> NOW FEASIBLE via spring collapse + non-sync rear aux!
  page.toggleLaneTarget({ currentTarget: { dataset: { lane: "2" } } });
  await waitCornerOpt();
  page.toggleLaneTarget({ currentTarget: { dataset: { lane: "5" } } });
  await waitCornerOpt();
  assert.equal(page.data.computing, false);
  assert.equal(page.data.suggestionFeasible, true, "[1, 5] touch + [2, 3, 4] pass should be feasible with spring collapse");
  assert.equal(page.data.activePlan.hasCollapse, true);
  assert.equal(page.data.activePlan.front.enabled, true);
  assert.equal(page.data.activePlan.rear.enabled, true);
  assert.equal(page.data.activePlan.rear.syncCollapse, false);
  assert.deepEqual(Array.from(page.data.laneMatrix, (m) => m.wantTouch), [true, false, false, false, true]);
  assert.ok(Array.from(page.data.laneMatrix).every((m) => m.met === true), "All 5 lanes should meet [1, 5] touch & [2, 3, 4] pass goal");

  // 2b. Selecting [2, 3] touch & [1, 4, 5] pass (disconnected pass set [1] and [4, 5]) is physically infeasible with 1-tap quick-fix buttons
  page.toggleLaneTarget({ currentTarget: { dataset: { lane: "1" } } });
  await waitCornerOpt();
  page.toggleLaneTarget({ currentTarget: { dataset: { lane: "5" } } });
  await waitCornerOpt();
  page.toggleLaneTarget({ currentTarget: { dataset: { lane: "2" } } });
  await waitCornerOpt();
  page.toggleLaneTarget({ currentTarget: { dataset: { lane: "3" } } });
  await waitCornerOpt();
  assert.equal(page.data.suggestionFeasible, false);
  assert.equal(page.data.feasibleAlts.length, 2);
  page.applyFeasibleAlt({ currentTarget: { dataset: { id: "keep-pass" } } });
  await waitCornerOpt();
  assert.equal(page.data.suggestionFeasible, true);
  assert.deepEqual(Array.from(page.data.laneMatrix, (m) => m.wantTouch), [true, true, true, true, false]);

  // 3. Edit 4 main rollers & stay collapse cap (0 ~ 3.0mm), co-tuning toggle & switch to Plan #2
  page.toggleMainEditor();
  assert.equal(page.data.mainEditorOpen, true);
  page.toggleStayCollapse({ currentTarget: { dataset: { end: "front" } } });
  await waitCornerOpt();
  assert.equal(page.data.form.frontCollapseOn, true);
  assert.equal(page.data.form.frontCollapse, "2.0");
  page.stepStayCollapse({ currentTarget: { dataset: { end: "front", delta: "0.2" } } });
  await waitCornerOpt();
  assert.equal(page.data.form.frontCollapse, "2.2");
  page.stepMainField({ currentTarget: { dataset: { field: "frontMainY", delta: "-3" } } });
  await waitCornerOpt();
  assert.equal(page.data.form.frontMainY, "62");
  page.selectMainBand({ currentTarget: { dataset: { field: "frontMainDiameter", band: "17" } } });
  await waitCornerOpt();
  assert.equal(page.data.form.frontMainDiameter, "17.0");
  page.stepMainDiam({ currentTarget: { dataset: { field: "frontMainDiameter", delta: "0.2" } } });
  await waitCornerOpt();
  assert.equal(page.data.form.frontMainDiameter, "17.2");

  // Enable main+aux co-tuning
  page.toggleTuneMain();
  await waitCornerOpt();
  assert.equal(page.data.tuneMain, true);
  assert.equal(page.data.activePlan.mainChanged, true);

  page.selectPlanRank({ currentTarget: { dataset: { rank: "2" } } });
  assert.equal(page.data.selectedRank, 2);

  // 4. Enter dual-lane cornering simulation & verify 1:1 2.8x touch loupe alignment on right pane!
  page.goSimStage();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(page.data.stage, "sim");
  assert.equal(page.data.slotAId, "lane-1");
  assert.equal(page.data.slotBId, "lane-5");

  // Pick a roller arc drawn in the right pane (rawX > 170) at base dpr=2
  const rightRollerArc = recordedArcs.find((a) => Math.abs(a.sx - 2) < 1e-6 && a.r > 4.5 && a.rawX > 175);
  assert.ok(rightRollerArc, "Expected roller arc in right comparison pane");

  page.onCanvasTouchStart({ touches: [{ identifier: 0, x: rightRollerArc.rawX, y: rightRollerArc.rawY }] });
  assert.ok(page._loupe, "CanvasTouch { x, y } should activate 2.8x corner loupe synchronously");
  const loupeRim = recordedArcs.find((a) => Math.abs(a.sx - 2) < 1e-6 && a.r === 56);
  const zoomedRoller = recordedArcs.find((a) => Math.abs(a.sx - 5.6) < 1e-4 && Math.abs(a.r - rightRollerArc.r) < 1.2);
  assert.ok(loupeRim && zoomedRoller, "Expected loupe rim and magnified roller inside corner loupe");
  assert.ok(Math.abs(zoomedRoller.screenX - loupeRim.screenX) < 1e-6, `Corner loupe X mismatch: ${zoomedRoller.screenX} vs ${loupeRim.screenX}`);
  assert.ok(Math.abs(zoomedRoller.screenY - loupeRim.screenY) < 1e-6, `Corner loupe Y mismatch: ${zoomedRoller.screenY} vs ${loupeRim.screenY}`);

  page.onCanvasTouchEnd();
  assert.equal(page._loupe, null);

  // 5. Manual tuner drawer (syncCollapse toggle, stay collapse, coord step, strict <= 165mm length cap) & per-user storage isolation
  page.openTuner();
  assert.equal(page.data.tunerOpen, true);
  page.toggleTunerStay({ currentTarget: { dataset: { end: "rear" } } });
  if (!page.data.tuner.frontEnabled) page.toggleAuxEnd({ currentTarget: { dataset: { end: "front" } } });
  if (!page.data.tuner.rearEnabled) page.toggleAuxEnd({ currentTarget: { dataset: { end: "rear" } } });
  page.toggleAuxSync({ currentTarget: { dataset: { end: "rear" } } });
  assert.equal(page.data.tuner.rearSync, false);
  page.selectAuxBand({ currentTarget: { dataset: { end: "front", band: "19" } } });
  page.stepAuxDiam({ currentTarget: { dataset: { end: "front", delta: "0.1" } } });
  page.selectAuxBand({ currentTarget: { dataset: { end: "rear", band: "19" } } });
  for (let k = 0; k < 25; k += 1) {
    page.stepAuxCoord({ currentTarget: { dataset: { end: "front", axis: "y", delta: "1" } } });
    page.stepAuxCoord({ currentTarget: { dataset: { end: "rear", axis: "y", delta: "1" } } });
  }
  assert.deepEqual(mpCornerSim.validateRegulation(page._cfg), [], "Manual tuner with front & rear 19mm aux rollers must never exceed 165mm total length");
  assert.ok(mpCornerSim.solve(page._cfg).maxLength <= 165.0 + 1e-7);
  assert.ok(Number(page.data.tuner.maxLength) <= 165.0);
  page.stepAuxCoord({ currentTarget: { dataset: { end: "rear", axis: "x", delta: "0.05" } } });
  page.closeTuner();
  assert.equal(page.data.tunerOpen, false);

  mpStorage.addUser("三号车手");
  page.onShow();
  assert.equal(page.data.form.rollerBase, "130");
  page.onUnload();
});
