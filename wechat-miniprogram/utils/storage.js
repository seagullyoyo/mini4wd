const USERS_KEY = "mini4wd-kit.wx.users.v1";
const CLEAN_INTERVAL = 10;

function read(key, fallback) {
  try {
    const value = wx.getStorageSync(key);
    return value === "" || value == null ? fallback : value;
  } catch (error) {
    return fallback;
  }
}

function write(key, value) {
  wx.setStorageSync(key, value);
}

function readStrict(key) {
  try {
    const value = wx.getStorageSync(key);
    return value === "" || value == null ? null : value;
  } catch (error) { throw new Error("无法完整读取本机档案，请重试；不要清理数据"); }
}

function registry(strict = false) {
  let saved = strict ? readStrict(USERS_KEY) : read(USERS_KEY, null);
  if (strict && saved && (!Array.isArray(saved.users) || !saved.users.length)) throw new Error("本机用户索引异常，无法生成完整备份");
  if (!saved || !Array.isArray(saved.users) || !saved.users.length) {
    saved = { version: 1, activeId: "default", users: [{ id: "default", name: "默认用户" }] };
    write(USERS_KEY, saved);
  }
  if (!saved.users.some((user) => user.id === saved.activeId)) saved.activeId = saved.users[0].id;
  return saved;
}

function toolKey(userId, tool) {
  return "mini4wd-kit.wx." + userId + "." + tool + ".v1";
}

function getCurrentUser() {
  const data = registry();
  const user = data.users.find((item) => item.id === data.activeId);
  return { ...user };
}

function getUsers(strict = false) {
  return registry(strict).users.map((user) => ({ ...user }));
}

function switchUser(id) {
  const data = registry();
  if (!data.users.some((user) => user.id === id)) throw new Error("找不到这个本地用户");
  data.activeId = id;
  write(USERS_KEY, data);
  return getCurrentUser();
}

function addUser(name) {
  const data = registry();
  const cleanName = String(name || "").trim().slice(0, 24);
  if (!cleanName) throw new Error("请填写用户昵称");
  const user = { id: "u" + Date.now() + Math.random().toString(36).slice(2, 7), name: cleanName };
  data.users.push(user);
  data.activeId = user.id;
  write(USERS_KEY, data);
  return { ...user };
}

function renameUser(id, name) {
  const data = registry();
  const cleanName = String(name || "").trim().slice(0, 24);
  if (!cleanName) throw new Error("请填写用户昵称");
  const target = data.users.find((user) => user.id === id);
  if (!target) throw new Error("找不到这个本地用户");
  target.name = cleanName;
  write(USERS_KEY, data);
  return { ...target };
}

function deleteUser(id) {
  const data = registry();
  if (data.users.length <= 1) throw new Error("至少需保留一位本地用户");
  if (!data.users.some((user) => user.id === id)) throw new Error("找不到这个本地用户");
  data.users = data.users.filter((user) => user.id !== id);
  if (data.activeId === id) data.activeId = data.users[0].id;
  write(USERS_KEY, data);
  for (const tool of ["motor-manager", "roadbooks", "race-tools", "brake-simulator", "corner-simulator", "battery-sorter"]) {
    try {
      if (typeof wx.removeStorageSync === "function") wx.removeStorageSync(toolKey(id, tool));
    } catch (error) { /* best effort cleanup */ }
  }
  return getCurrentUser();
}

function numberOrNull(value) {
  if (value === "" || value == null) return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function loadedCurrentFromNotes(notes) {
  const text = String(notes || "").trim().replace(/[０-９]/g, (digit) => String(digit.charCodeAt(0) - 0xff10)).replace(/．/g, ".");
  const bare = text.match(/^(\d+\.\d+)\s*(?:A|安培|安)?$/i);
  if (bare) return numberOrNull(bare[1]);
  if ((text.match(/负载电流/g) || []).length !== 1) return null;
  const value = text.split("负载电流")[1].match(/^\s*[:：=]?\s*(\d+(?:\.\d+)?)\s*(A|安培|安)?(?=$|[，,；;。\n\r])/i);
  return value ? numberOrNull(value[1]) : null;
}

// Migrate each legacy record once, preserving its notes and all other saved fields.
function migrateMotorLoadedCurrents() {
  let count = 0;
  for (const user of getUsers(true)) {
    const key = toolKey(user.id, "motor-manager");
    const saved = readStrict(key);
    if (!saved || !Array.isArray(saved.motors)) continue;
    let changed = false;
    const motors = saved.motors.map((motor) => {
      if (Object.prototype.hasOwnProperty.call(motor, "loadedCurrent")) return motor;
      changed = true;
      const loadedCurrent = loadedCurrentFromNotes(motor.notes);
      if (loadedCurrent != null) count += 1;
      return { ...motor, loadedCurrent };
    });
    if (changed) write(key, { ...saved, motors });
  }
  return count;
}

function getMotorState(userId = getCurrentUser().id, strict = false) {
  const key = toolKey(userId, "motor-manager");
  const saved = strict ? readStrict(key) : read(key, null);
  if (strict && saved && !Array.isArray(saved.motors)) throw new Error("马达档案格式异常，无法生成完整备份");
  if (!saved || !Array.isArray(saved.motors)) {
    return { schemaVersion: 1, nextId: 1, cleanInterval: CLEAN_INTERVAL, customAttributeOptions: ["T1", "T2", "T3"], motors: [] };
  }
  const motors = saved.motors.map((motor) => {
    const uses = Math.max(0, Number(motor.uses) || 0);
    const fallbackActivation = !String(motor.activationDate || "").trim() && String(motor.breakInDate || "").trim()
      ? String(motor.breakInDate).trim()
      : undefined;
    return {
      ...motor,
      ...(fallbackActivation ? { activationDate: fallbackActivation } : {}),
      id: Math.max(1, Number(motor.id) || 1),
      category: String(motor.category || ""),
      motorYear: String(motor.motorYear || ""),
      constitution: String(motor.constitution || ""),
      customAttributes: Array.isArray(motor.customAttributes) ? motor.customAttributes.map((value) => String(value)).filter(Boolean) : (motor.constitution ? [String(motor.constitution)] : []),
      nickname: String(motor.nickname || ""),
      unloadedRpm: numberOrNull(motor.unloadedRpm),
      loadedRpm: numberOrNull(motor.loadedRpm),
      current: numberOrNull(motor.current),
      loadedCurrent: numberOrNull(motor.loadedCurrent),
      uses,
      lastCleanedAtUses: Math.min(uses, Math.max(0, Number(motor.lastCleanedAtUses) || 0)),
      needsCleaning: Boolean(motor.needsCleaning),
      calibrations: Array.isArray(motor.calibrations) ? motor.calibrations : [],
    };
  }).sort((a, b) => a.id - b.id);
  return {
    schemaVersion: 1,
    nextId: Math.max(Number(saved.nextId) || 1, ...motors.map((motor) => motor.id + 1)),
    cleanInterval: Math.max(1, Number(saved.cleanInterval) || CLEAN_INTERVAL),
    customAttributeOptions: Array.isArray(saved.customAttributeOptions) && saved.customAttributeOptions.length ? saved.customAttributeOptions.map((value) => String(value)).filter(Boolean) : ["T1", "T2", "T3"],
    motors,
  };
}

function saveMotorState(state) {
  write(toolKey(getCurrentUser().id, "motor-manager"), state);
}

// Commit the user registry last: partially written imports never become visible.
// Existing motor records are never overwritten by a restore.
function restoreMotorProfiles(profiles, activeIndex, backupId) {
  const saved = registry();
  const existing = saved.users.filter((user) => user.restoredBackupId === backupId);
  if (backupId && existing.length === profiles.length) return { count: existing.length, alreadyRestored: true };
  const restored = profiles.map((profile, index) => ({
    id: "restore-" + Date.now() + "-" + Math.random().toString(36).slice(2, 10) + "-" + index,
    name: String(profile.user.name).slice(0, 24),
    restoredBackupId: backupId,
  }));
  const staged = [];
  try {
    restored.forEach((user, index) => {
      const key = toolKey(user.id, "motor-manager");
      staged.push(key);
      write(key, profiles[index].state);
    });
    write(USERS_KEY, {
      ...saved,
      activeId: restored[Math.max(0, Math.min(restored.length - 1, activeIndex))].id,
      users: saved.users.concat(restored),
    });
  } catch (error) {
    staged.forEach((key) => { try { wx.removeStorageSync(key); } catch (cleanupError) { /* unreferenced import only */ } });
    throw new Error("恢复未完成，现有档案未改动。请检查本机存储空间后重试。");
  }
  return { count: restored.length, alreadyRestored: false };
}

function getRoadbooks() {
  return read(toolKey(getCurrentUser().id, "roadbooks"), []);
}

function saveRoadbooks(items) {
  write(toolKey(getCurrentUser().id, "roadbooks"), items);
}

const API_CONFIG_KEY = "mini4wd-kit.wx.api-config.v1";

function getRoadbookApiConfig() {
  const saved = read(API_CONFIG_KEY, null);
  return {
    mode: saved && (saved.mode === "custom" || saved.mode === "local" || saved.mode === "auto") ? saved.mode : "auto",
    customUrl: saved && typeof saved.customUrl === "string" ? saved.customUrl.trim() : "",
  };
}

function saveRoadbookApiConfig(cfg) {
  const next = {
    mode: cfg && (cfg.mode === "custom" || cfg.mode === "local" || cfg.mode === "auto") ? cfg.mode : "auto",
    customUrl: cfg && typeof cfg.customUrl === "string" ? cfg.customUrl.trim().replace(/\/+$/, "") : "",
  };
  write(API_CONFIG_KEY, next);
  return next;
}

function getRaceState() {
  const saved = read(toolKey(getCurrentUser().id, "race-tools"), null);
  const timer = saved && saved.timer || {};
  const status = ["idle", "running", "paused", "finished"].includes(timer.status) ? timer.status : "idle";
  return {
    timer: {
      status,
      ...(timer.source === "sticks3" ? { source: "sticks3", deviceId: String(timer.deviceId || ""), hardwareRaceId: Number(timer.hardwareRaceId) || 0 } : {}),
      elapsedMs: Math.max(0, Number(timer.elapsedMs) || 0),
      startedAt: status === "running" ? Math.max(0, Number(timer.startedAt) || 0) : 0,
      finishedAt: status === "finished" ? String(timer.finishedAt || "") : "",
      laps: Array.isArray(timer.laps) ? timer.laps.map((lap) => ({
        ...(Number.isFinite(lap.durationMs) ? { durationMs: lap.durationMs } : {}),
        durationTenths: Math.max(0, Number(lap.durationTenths) || 0),
        at: String(lap.at || ""),
      })).slice(0, 5) : [],
    },
    records: saved && Array.isArray(saved.records) ? saved.records : [],
  };
}

function saveRaceState(state) {
  write(toolKey(getCurrentUser().id, "race-tools"), state);
}

function resetRaceTimer() {
  const state = getRaceState();
  state.timer = { status: "idle", elapsedMs: 0, startedAt: 0, finishedAt: "", laps: [] };
  saveRaceState(state);
  return state.timer;
}

function getBrakeSimState(userId = getCurrentUser().id) {
  return read(toolKey(userId, "brake-simulator"), null);
}

function saveBrakeSimState(state, userId = getCurrentUser().id) {
  write(toolKey(userId, "brake-simulator"), state);
}

function getCornerSimState(userId = getCurrentUser().id) {
  return read(toolKey(userId, "corner-simulator"), null);
}

function saveCornerSimState(state, userId = getCurrentUser().id) {
  write(toolKey(userId, "corner-simulator"), state);
}

function getBatteryState(userId = getCurrentUser().id) {
  const saved = read(toolKey(userId, "battery-sorter"), null);
  if (saved && typeof saved === "object") {
    return {
      gridKey: saved.gridKey || "4x6",
      cells: Array.isArray(saved.cells) ? saved.cells : [],
      historyBatches: Array.isArray(saved.historyBatches) ? saved.historyBatches : [],
      customCeilingV: saved.customCeilingV || "",
    };
  }
  return { gridKey: "4x6", cells: [], historyBatches: [], customCeilingV: "" };
}

function saveBatteryState(state, userId = getCurrentUser().id) {
  write(toolKey(userId, "battery-sorter"), state);
}

function cleanStatus(motor, interval) {
  const usesSinceClean = Math.max(0, motor.uses - motor.lastCleanedAtUses);
  if (motor.needsCleaning || usesSinceClean >= interval) return { key: "due", label: "待清洗", usesSinceClean };
  return { key: "ok", label: "状态良好", usesSinceClean };
}

module.exports = {
  addUser,
  cleanStatus,
  deleteUser,
  getBatteryState,
  getBrakeSimState,
  getCornerSimState,
  getCurrentUser,
  getMotorState,
  getRoadbookApiConfig,
  getRoadbooks,
  getRaceState,
  getUsers,
  loadedCurrentFromNotes,
  migrateMotorLoadedCurrents,
  read,
  renameUser,
  resetRaceTimer,
  restoreMotorProfiles,
  saveBatteryState,
  saveBrakeSimState,
  saveCornerSimState,
  saveMotorState,
  saveRoadbookApiConfig,
  saveRoadbooks,
  saveRaceState,
  switchUser,
  toolKey,
  write,
};
