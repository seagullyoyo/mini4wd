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
  assert.equal(app.pages.length, 7);
  assert.equal(app.tabBar.list.length, 5);
  assert.deepEqual(app.tabBar.list.at(-1), { pagePath: "pages/mine/index", text: "我的" });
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

test("motor card actions remain directly clickable and due cards expose a clean check", () => {
  const template = fs.readFileSync(path.join(root, "pages", "motors", "index.wxml"), "utf8");
  assert.match(template, /class="ui-button recalibrate-button"[^>]*bindtap="openEdit"/);
  assert.doesNotMatch(template, /bindtap="changeUses"|data-field="uses"/);
  assert.match(template, /class="ui-button details-toggle"[^>]*bindtap="toggleDetails"/);
  assert.match(template, /class="ui-button clean-quick"[^>]*bindtap="markClean"/);
  assert.match(template, /class="history-toggle"[^>]*bindtap="toggleHistory"/);
  assert.match(template, /class="motor-gesture-zone"[^>]*bindtouchstart="onCardTouchStart"/);
  assert.match(template, /class="motor-gesture-zone"[^>]*bindlongpress="onCardLongPress"/);
  assert.match(template, /class="ui-button swipe-delete"[^>]*\bbindtap="deleteMotor"/);
  assert.doesNotMatch(template, /recalibrate-button[^>]*bindtap="openEdit"[^>]*catchtouch(?:start|end)/);
  assert.match(template, /剔除最新1条数据/);
  assert.match(template, /class="ui-button motor-status-pill pill[\s\S]*bindtap="openStatusPicker"/);
  assert.doesNotMatch(template, /即将清洗/);
  assert.match(template, /class="ui-button view-mode-button"[^>]*bindtap="toggleViewMode"/);
  assert.match(template, /class="ui-button view-mode-button sort-button"[^>]*bindtap="openSortPicker"/);
  assert.match(template, /class="motor-grid"/);
  assert.match(template, /bindtap="showMotorDetail"/);
  assert.doesNotMatch(template, /thumb-model/);
  assert.match(template, /thumb-version/);
  assert.match(template, /catchlongpress="onThumbLongPress"/);
  assert.match(template, /wx:if="\{\{item\.nickname\}\}" class="motor-nickname"/);
  assert.match(template, /马达品类/);
  assert.match(template, /马达年份 \/ 版本/);
  assert.match(template, /自定义属性/);
  assert.match(template, /自定义属性/);
  assert.match(template, /picker range="\{\{attributePickerOptions\}\}"/);
  assert.doesNotMatch(template, /bindtap="openFilter"/);
});

test("reserved tab combines roadbook and video analysis in expandable drawers", () => {
  const template = fs.readFileSync(path.join(root, "pages", "reserved", "index.wxml"), "utf8");
  const page = fs.readFileSync(path.join(root, "pages", "reserved", "index.js"), "utf8");
  assert.match(template, /data-module="roadbook"/);
  assert.match(template, /data-module="video"/);
  assert.match(template, /根据跑道图生成3D图形，并解析配速区间和最优走线方案/);
  assert.match(template, /精彩回放追踪目标车/);
  assert.match(template, /wx:if="\{\{openModule === 'roadbook'\}\}"/);
  assert.match(template, /wx:if="\{\{openModule === 'video'\}\}"/);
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

test('gear selection owns actual ratio and all reference values agree with calculator', () => {
  const page = loadPacePage();
  page.onNumberInput({ currentTarget: { dataset: { field: 'ratio' } }, detail: { value: '3.9' } });
  assert.equal(page.data.ratio, '3.5');
  page.onGearChange({ detail: { value: '1' } });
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

test('diagnostics placeholder switch preserves calculator input', () => {
  const page = loadPacePage();
  page.onNumberInput({ currentTarget: { dataset: { field: 'rpm' } }, detail: { value: '31234' } });
  const speed = page.data.speedText;
  page.switchTool({ currentTarget: { dataset: { tool: 'diagnostics' } } });
  assert.equal(page.data.toolView, 'diagnostics');
  page.switchTool({ currentTarget: { dataset: { tool: 'calculator' } } });
  assert.equal(page.data.rpm, '31234');
  assert.equal(page.data.speedText, speed);
});

test('race page uses one central action for start and five lap finishes', () => {
  const page = fs.readFileSync(path.join(root, 'pages/race/index.js'), 'utf8');
  const template = fs.readFileSync(path.join(root, 'pages/race/index.wxml'), 'utf8');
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
