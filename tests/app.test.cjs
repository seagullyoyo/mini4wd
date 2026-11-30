const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const source = fs.readFileSync(path.join(root, "app.js"), "utf8");
const userSource = fs.readFileSync(path.join(root, "user-store.js"), "utf8");
const key = "mini4wd-kit.motor-manager.v1";

class Element {
  constructor() {
    this.handlers = {};
    this.value = "";
    this.dataset = {};
    this.attributes = {};
    this.hidden = false;
    this.innerHTML = "";
    this.textContent = "";
    this.children = new Map();
    this.classes = new Set();
    this.classList = { toggle: (name, active) => active ? this.classes.add(name) : this.classes.delete(name) };
  }
  addEventListener(type, handler) { (this.handlers[type] ||= []).push(handler); }
  fire(type, event = {}) {
    const fullEvent = { currentTarget: this, target: this, preventDefault() {}, ...event };
    for (const handler of this.handlers[type] || []) handler(fullEvent);
  }
  setAttribute(name, value) { this.attributes[name] = value; }
  querySelector(selector) {
    if (!this.children.has(selector)) this.children.set(selector, new Element());
    return this.children.get(selector);
  }
  reportValidity() { return true; }
  reset() {
    for (const id of ["calibrationUnloadedRpm", "calibrationLoadedRpm", "calibrationCurrent", "calibrationNotes"]) {
      this.formElements?.[id] && (this.formElements[id].value = "");
    }
  }
  showModal() { this.open = true; }
  close() { this.open = false; }
  focus() { this.focused = true; }
  select() {}
  scrollIntoView() {}
}

function setup(motors) {
  const elements = Object.fromEntries([...html.matchAll(/\bid="([^"]+)"/g)].map((match) => [match[1], new Element()]));
  const tabs = ["motor", "pace", "roadbook", "slowMotion", "rampSim", "cornerSim"].map((name) => {
    const tab = elements[`${name}Tab`];
    tab.dataset.tab = `${name}Panel`;
    tab.textContent = name;
    return tab;
  });
  elements.torquePreference.value = "any";
  elements.currentLimit.value = "any";
  elements.cleanFilter.value = "all";
  elements.calibrationTime = elements.calibrationTime || new Element();
  elements.calibrationUnloadedRpm = new Element();
  elements.calibrationLoadedRpm = new Element();
  elements.calibrationCurrent = new Element();
  elements.calibrationNotes = new Element();
  elements.calibrationForm.formElements = elements;
  const storage = new Map([[key, JSON.stringify({ nextId: 100, cleanInterval: 10, motors })]]);
  const document = {
    getElementById(id) { assert.ok(elements[id], `Missing element ${id}`); return elements[id]; },
    querySelector() { return new Element(); },
    querySelectorAll(selector) { return selector === ".primary-tab" ? tabs : []; },
    addEventListener() {},
  };
  const context = vm.createContext({
    document,
    localStorage: { getItem: (name) => storage.get(name), setItem: (name, value) => storage.set(name, value) },
    window: { confirm: () => true, setTimeout: () => 1, clearTimeout() {} },
    crypto: require("node:crypto").webcrypto,
    console,
  });
  vm.runInContext(userSource, context);
  vm.runInContext(source, context);
  const users = context.window.Mini4wdKit.users;
  return {
    elements,
    users,
    storage,
    context,
    state: () => users.readTool("motor-manager"),
    search(unloaded, loaded = "", preference = "any", current = "any") {
      elements.targetUnloadedRpm.value = String(unloaded);
      elements.targetRpm.value = String(loaded);
      elements.torquePreference.value = preference;
      elements.currentLimit.value = current;
      elements.finderForm.fire("submit");
      return elements.finderResults.innerHTML;
    },
    calibrate({ at = "2026-10-09", unloaded = 32000, loaded = 26000, current = "0.65", notes = "" } = {}) {
      elements.calibrationTime.value = at.slice(0, 10);
      elements.calibrationUnloadedRpm.value = String(unloaded);
      elements.calibrationLoadedRpm.value = String(loaded);
      elements.calibrationCurrent.value = current;
      elements.calibrationNotes.value = notes;
      elements.calibrationForm.fire("submit");
    },
  };
}

function motor(id, unloadedRpm, loadedRpm = null, current = null, uses = 0) {
  return { id, unloadedRpm, loadedRpm, current, uses, nickname: `Motor ${id}`, notes: "", lastCleanedAtUses: 0 };
}

test("only no-load speed is required and arbitrary numeric speeds are valid", () => {
  const finderForm = html.match(/<form id="finderForm"[\s\S]*?<\/form>/)[0];
  const inputs = [...finderForm.matchAll(/<input\b[^>]*>/g)].map((match) => match[0]);
  const required = inputs.filter((input) => /\brequired\b/.test(input));
  assert.equal(required.length, 1);
  assert.match(required[0], /id="targetUnloadedRpm"/);
  assert.match(required[0], /step="any"/);
  assert.match(html, /<select id="torquePreference"><option value="any"/);
});

test("only no-load measurements are needed when optional filters are blank", () => {
  const app = setup([motor(1, 24051), motor(2, 25051), motor(3, 23051), motor(4, 25052)]);
  const result = app.search(24051);
  assert.match(result, /M-001/);
  assert.match(result, /M-002/);
  assert.match(result, /M-003/);
  assert.doesNotMatch(result, /M-004/);
  assert.match(result, /100%/);
});

test("all optional conditions are ANDed, with strict current limits and no fallback", () => {
  const app = setup([
    motor(1, 24051, 20000, 0.55),
    motor(2, 24051, 20000, 0.60),
    motor(3, 24051, 21501, 0.50),
    motor(4, 25100, 20000, 0.50),
    motor(5, 24051, null, 0.50),
    motor(6, 24051, 17000, 0.50),
    motor(7, 24051, 20000, null),
  ]);
  const result = app.search(24051, 20000, "high", "0.6");
  assert.match(result, /M-001/);
  for (const id of [2, 3, 4, 5, 6, 7]) assert.doesNotMatch(result, new RegExp(`M-00${id}`));
  const empty = app.search(32000, "", "any", "0.6");
  assert.match(empty, /NO MATCH/);
  assert.doesNotMatch(empty, /M-001/);
});

test("results rank by precise mean speed distance before rounding the displayed score", () => {
  const app = setup([motor(1, 24501, 18000), motor(2, 24500, 18000), motor(3, 24000, 18500)]);
  const result = app.search(24000, 18000);
  assert.ok(result.indexOf("M-002") < result.indexOf("M-003"));
  assert.ok(result.indexOf("M-003") < result.indexOf("M-001"));
});

test("the candidate list includes every match, including more than five", () => {
  const app = setup(Array.from({ length: 12 }, (_, index) => motor(index + 1, 24000 + index * 30)));
  const result = app.search(24000);
  for (let id = 1; id <= 12; id++) assert.match(result, new RegExp(`M-${String(id).padStart(3, "0")}`));
});

test("due count toggles the list and remains a way back after cleaning the last due motor", () => {
  const app = setup([motor(1, 24000, 20000, 0.5, 10), motor(2, 24000, 20000, 0.5, 8)]);
  const { elements } = app;
  assert.equal(elements.totalCount.textContent, "2");
  assert.equal(elements.dueCount.textContent, "1");
  elements.showDueButton.fire("click");
  assert.equal(elements.visibleCount.textContent, "1");
  assert.doesNotMatch(elements.motorRows.innerHTML, /M-002/);
  const button = { dataset: { action: "clean", id: "1" }, closest() { return this; } };
  elements.motorRows.fire("click", { target: button });
  assert.equal(elements.dueCount.textContent, "0");
  assert.equal(elements.visibleCount.textContent, "0");
  assert.equal(elements.showDueButton.disabled, false);
  elements.showDueButton.fire("click");
  assert.equal(elements.visibleCount.textContent, "2");
  assert.equal(app.state().motors[0].uses, 10);
});

test("tabs switch panels and tool actions without losing the motor filter", () => {
  const app = setup([motor(1, 24000, 20000, 0.5, 10), motor(2, 24000, 20000, 0.5, 1)]);
  const { elements } = app;
  elements.showDueButton.fire("click");
  elements.paceTab.fire("click");
  assert.equal(elements.motorPanel.hidden, true);
  assert.equal(elements.pacePanel.hidden, false);
  assert.equal(elements.motorActions.hidden, true);
  elements.paceTab.fire("keydown", { key: "ArrowRight" });
  assert.equal(elements.roadbookPanel.hidden, false);
  elements.rampSimTab.fire("click");
  assert.equal(elements.rampSimPanel.hidden, false);
  assert.equal(elements.motorPanel.hidden, true);
  assert.equal(elements.motorActions.hidden, true);
  assert.match(html, /id="rampSimFrame"[^>]*src="ramp-simulator\/vehicle-ramp-simulator\.html"/);
  elements.cornerSimTab.fire("click");
  assert.equal(elements.cornerSimPanel.hidden, false);
  assert.equal(elements.rampSimPanel.hidden, true);
  assert.equal(elements.motorActions.hidden, true);
  assert.match(html, /id="cornerSimFrame"[^>]*src="corner-simulator\/vehicle-corner-simulator\.html"/);
  elements.motorTab.fire("click");
  assert.equal(elements.motorPanel.hidden, false);
  assert.equal(elements.motorActions.hidden, false);
  assert.equal(elements.cleanFilter.value, "due");
  assert.equal(elements.visibleCount.textContent, "1");
});

test("cancelling draft criteria keeps the previous recommendation", () => {
  const app = setup([motor(1, 24000), motor(2, 30000)]);
  app.search(24000);
  app.elements.openMotorFinder.fire("click");
  app.elements.targetUnloadedRpm.value = "30000";
  app.elements.closeFinderDialog.fire("click");
  app.elements.searchInput.value = "Motor";
  app.elements.searchInput.fire("input");
  assert.match(app.elements.finderResults.innerHTML, /M-001/);
  assert.doesNotMatch(app.elements.finderResults.innerHTML, /M-002/);
});

test("decrement stops at zero and reconciles the cleaning baseline", () => {
  const app = setup([{ ...motor(1, 24000, 20000, 0.5, 2), lastCleanedAtUses: 2 }]);
  const button = { dataset: { action: "unuse", id: "1" }, closest() { return this; } };
  app.elements.motorRows.fire("click", { target: button });
  assert.equal(app.state().motors[0].uses, 1);
  assert.equal(app.state().motors[0].lastCleanedAtUses, 1);
  for (let i = 0; i < 3; i++) app.elements.motorRows.fire("click", { target: button });
  assert.equal(app.state().motors[0].uses, 0);
  assert.equal(app.state().motors[0].lastCleanedAtUses, 0);
  assert.match(app.elements.motorRows.innerHTML, /data-action="unuse"[^>]*disabled/);
});

test("old archives migrate once and each user owns independent motors and tool data", () => {
  const app = setup([motor(1, 24000, 20000, 0.5, 10)]);
  const original = app.storage.get(key);
  const first = app.users.current().id;
  app.users.writeTool("pace-assist", { speed: 5 });
  app.search(24000);
  app.elements.showDueButton.fire("click");
  const second = app.users.create("朋友");
  assert.equal(app.elements.totalCount.textContent, "0");
  assert.equal(app.elements.finderResults.hidden, true);
  assert.equal(app.elements.targetUnloadedRpm.value, "");
  assert.equal(app.elements.cleanFilter.value, "all");
  assert.equal(app.users.readTool("pace-assist"), null);
  app.elements.addMotorButton.fire("click");
  assert.equal(app.state().motors[0].id, 1);
  assert.equal(app.state().motors[0].uses, 0);
  app.users.rename("新昵称");
  assert.equal(app.users.current().id, second.id);
  app.users.switchTo(first);
  assert.equal(app.state().motors[0].uses, 10);
  assert.equal(app.users.readTool("pace-assist").speed, 5);
  app.users.writeTool("motor-manager", { motors: [], nextId: 1, cleanInterval: 10 });
  vm.runInContext(userSource, app.context);
  assert.equal(app.context.window.Mini4wdKit.users.readTool("motor-manager").motors.length, 0);
  assert.equal(app.storage.get(key), original);
});

test("an asynchronous import cannot leak into a newly selected user", async () => {
  const app = setup([motor(1, 24000)]);
  let resolveFile;
  const file = { text: () => new Promise((resolve) => { resolveFile = resolve; }) };
  app.elements.importFile.fire("change", { target: { files: [file], value: "file" } });
  app.users.create("另一位用户");
  resolveFile(JSON.stringify({ motors: [motor(22, 30000)] }));
  await new Promise(setImmediate);
  assert.equal(app.state(), null);
  assert.equal(app.elements.totalCount.textContent, "0");
  assert.match(app.elements.toastRegion.innerHTML, /用户已切换/);
});

test("motor IDs open their own calibration history, and calibration values update the table snapshot", () => {
  const app = setup([motor(1, 30000, 24000, 0.6)]);
  const { elements } = app;
  const button = { dataset: { action: "history", id: "1" }, closest() { return this; } };
  elements.motorRows.fire("click", { target: button });
  assert.equal(elements.calibrationDialog.open, true);
  assert.match(elements.calibrationHistory.innerHTML, /最近一次未记录历史/);
  app.calibrate({ unloaded: 31234, loaded: 26123, current: "0.67", notes: "冷却后复测" });
  assert.equal(app.state().motors[0].unloadedRpm, 31234);
  assert.equal(app.state().motors[0].loadedRpm, 26123);
  assert.equal(app.state().motors[0].current, 0.67);
  assert.equal(app.state().motors[0].calibrations.length, 1);
  assert.equal(app.state().motors[0].calibrations[0].notes, "冷却后复测");
  assert.match(elements.motorRows.innerHTML, /31,234/);
  assert.match(elements.calibrationChart.innerHTML, /空载转速、负载转速和电流历史折线图/);
  assert.match(elements.calibrationChart.innerHTML, /20000 至 40000 RPM/);
  assert.match(elements.calibrationChart.innerHTML, /0 至 1\.0 A/);
  assert.match(elements.calibrationChart.innerHTML, /chart-current-title/);
  assert.doesNotMatch(elements.calibrationChart.innerHTML, /20,000–40,000 RPM/);
  assert.equal((elements.calibrationChart.innerHTML.match(/<polyline /g) || []).length, 3);
  assert.match(elements.calibrationHistory.innerHTML, /冷却后复测/);
  assert.match(elements.calibrationHistory.innerHTML, /2026\/10\/09/);
  assert.doesNotMatch(elements.calibrationHistory.innerHTML, /17:00|17:22/);
  assert.doesNotMatch(html, /calibrationVoltage|测试电压/);
});

test("RPM outliers remain in history, stay out of the chart, and can be restored", () => {
  const history = [
    { id: 1, at: "2026-10-01T12:00:00.000Z", unloadedRpm: 32000, loadedRpm: 26000, current: 0.6 },
    { id: 2, at: "2026-10-03T12:00:00.000Z", unloadedRpm: 31900, loadedRpm: 25900, current: 0.61 },
    { id: 3, at: "2026-10-05T12:00:00.000Z", unloadedRpm: 32100, loadedRpm: 26100, current: 0.62 },
  ];
  const app = setup([{ ...motor(1, 32100, 26100, 0.62), calibrations: history }]);
  const historyButton = { dataset: { action: "history", id: "1" }, closest() { return this; } };
  app.elements.motorRows.fire("click", { target: historyButton });
  app.calibrate({ at: "2026-10-09", unloaded: 52000, loaded: 12000, notes: "疑似误录" });
  const saved = app.state().motors[0];
  const outlier = saved.calibrations.find((item) => item.id === 4);
  assert.equal(outlier.suspectedOutlier, true);
  assert.equal(outlier.excluded, true);
  assert.match(outlier.outlierReason, /较近期中位数偏离/);
  assert.equal(saved.unloadedRpm, 32100);
  assert.equal((app.elements.calibrationChart.innerHTML.match(/<circle /g) || []).length, 9);
  assert.match(app.elements.calibrationHistory.innerHTML, /疑似异常 · 已剔除/);
  const restore = { dataset: { toggleCalibration: "4" }, closest() { return this; } };
  app.elements.calibrationDialog.fire("click", { target: restore });
  assert.equal(app.state().motors[0].calibrations.find((item) => item.id === 4).excluded, false);
  assert.equal(app.state().motors[0].unloadedRpm, 52000);
  assert.equal((app.elements.calibrationChart.innerHTML.match(/<circle /g) || []).length, 10);
  assert.equal((app.elements.calibrationChart.innerHTML.match(/class="chart-outside-point"/g) || []).length, 2);
  const excludeAgain = { dataset: { toggleCalibration: "4" }, closest() { return this; } };
  app.elements.calibrationDialog.fire("click", { target: excludeAgain });
  assert.equal(app.state().motors[0].unloadedRpm, 32100);
});

test("calibration histories stay isolated by user and survive a reload of the user store", () => {
  const app = setup([motor(1, 30000, 24000, 0.6)]);
  const owner = app.users.current().id;
  const rowButton = { dataset: { action: "history", id: "1" }, closest() { return this; } };
  app.elements.motorRows.fire("click", { target: rowButton });
  app.calibrate({ unloaded: 31000, loaded: 25100, notes: "个人记录" });
  const other = app.users.create("朋友");
  app.elements.addMotorButton.fire("click");
  assert.equal(app.state().motors[0].calibrations.length, 0);
  app.users.switchTo(owner);
  assert.equal(app.state().motors[0].calibrations.length, 1);
  assert.equal(app.state().motors[0].calibrations[0].notes, "个人记录");
  vm.runInContext(userSource, app.context);
  assert.equal(app.context.window.Mini4wdKit.users.readTool("motor-manager").motors[0].calibrations.length, 1);
  assert.ok(other.id);
});

test("the first demo motor starts with twelve sample calibrations and three chart series", () => {
  const app = setup([{ ...motor(1, 32700, 26380, 0.65), isDemo: true }]);
  assert.equal(app.state().motors[0].calibrations.length, 12);
  assert.match(app.state().motors[0].calibrations[0].notes, /演示标定/);
  const historyButton = { dataset: { action: "history", id: "1" }, closest() { return this; } };
  app.elements.motorRows.fire("click", { target: historyButton });
  assert.equal((app.elements.calibrationChart.innerHTML.match(/<polyline /g) || []).length, 3);
  assert.equal((app.elements.calibrationChart.innerHTML.match(/<circle /g) || []).length, 36);
  const demoFile = JSON.parse(fs.readFileSync(path.join(root, "demo-motors-50.json"), "utf8"));
  assert.equal(demoFile.motors[0].calibrations.length, 12);
});
