const storage = require("./storage");
const { MEASURED_FIELDS } = require("./motor-fields");

const NON_NEGATIVE_FIELDS = MEASURED_FIELDS.concat(["uses", "lastCleanedAtUses"]);

const FORMAT = "mini4wd-kit/motor-backup";
const LEGACY_FORMAT = "mini4wd-kit/motor-manager";
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const EXPORT_KEY = "mini4wd-kit.wx.motor-backup-export.v1";
const clone = (value) => JSON.parse(JSON.stringify(value));
const object = (value) => value && typeof value === "object" && !Array.isArray(value);

// A non-cryptographic checksum detects accidental edits/truncated backup files.
function fingerprint(value) {
  const text = JSON.stringify(value);
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(16).padStart(8, "0") + "-" + text.length;
}

function currentProfiles() {
  return storage.getUsers(true).map((user) => ({ user: { id: user.id, name: user.name }, state: validateState(storage.getMotorState(user.id, true)) }));
}

function createBackup() {
  const profiles = currentProfiles();
  const payload = {
    format: FORMAT,
    version: 1,
    backupId: "motors-" + Date.now() + "-" + Math.random().toString(36).slice(2, 10),
    exportedAt: new Date().toISOString(),
    activeUserId: storage.getCurrentUser().id,
    profiles,
  };
  return { ...payload, checksum: fingerprint(payload) };
}

function validateState(state) {
  if (!object(state) || !Array.isArray(state.motors)) throw new Error("备份缺少马达档案列表");
  if (state.schemaVersion != null && state.schemaVersion !== 1) throw new Error("此档案版本暂不支持，请更新小程序");
  const ids = new Set();
  for (const motor of state.motors) {
    if (!object(motor) || !Number.isSafeInteger(motor.id) || motor.id < 1 || ids.has(motor.id)) throw new Error("马达编号无效或重复，无法完整恢复");
    ids.add(motor.id);
    for (const field of NON_NEGATIVE_FIELDS) {
      if (motor[field] != null && motor[field] !== "" && (!Number.isFinite(Number(motor[field])) || Number(motor[field]) < 0)) throw new Error("马达数据包含无效数值：" + field);
    }
    if (motor.tempMarked != null && typeof motor.tempMarked !== "boolean") throw new Error("马达临时标记格式不正确");
    if (motor.calibrations != null && (!Array.isArray(motor.calibrations) || motor.calibrations.some((item) => !object(item)))) throw new Error("测速历史格式不正确");
    if (motor.customAttributes != null && (!Array.isArray(motor.customAttributes) || motor.customAttributes.some((item) => typeof item !== "string"))) throw new Error("马达自定义属性格式不正确");
  }
  if (state.customAttributeOptions != null && (!Array.isArray(state.customAttributeOptions) || state.customAttributeOptions.some((item) => typeof item !== "string"))) throw new Error("自定义属性选项格式不正确");
  const nextId = state.motors.reduce((next, motor) => Math.max(next, motor.id + 1), 1);
  if (state.nextId != null && (!Number.isSafeInteger(state.nextId) || state.nextId < nextId)) throw new Error("备份的下一编号无效");
  return { ...clone(state), schemaVersion: 1, nextId: state.nextId == null ? nextId : state.nextId };
}

function parseBackup(text) {
  if (typeof text !== "string" || text.length > MAX_FILE_BYTES) throw new Error("备份文件过大或内容无效");
  let value;
  try { value = JSON.parse(text.replace(/^\uFEFF/, "")); } catch (error) { throw new Error("文件不是有效的 JSON 备份"); }
  if (!object(value)) throw new Error("文件不是马达备份");
  if (value.format === LEGACY_FORMAT && value.version === 1) {
    return {
      backupId: "legacy-" + fingerprint(value), activeIndex: 0, exportedAt: "",
      profiles: [{ user: { id: "legacy", name: "旧版马达备份" }, state: validateState(value) }],
    };
  }
  if (value.format !== FORMAT || value.version !== 1) throw new Error("不支持此备份格式或版本");
  const { checksum, ...payload } = value;
  if (typeof checksum !== "string" || checksum !== fingerprint(payload)) throw new Error("备份校验未通过，文件可能不完整或已被修改");
  if (typeof value.backupId !== "string" || !value.backupId || !Array.isArray(value.profiles) || !value.profiles.length || value.profiles.length > 200) throw new Error("备份用户列表无效");
  const ids = new Set();
  const profiles = value.profiles.map((profile) => {
    const user = profile && profile.user;
    if (!object(user) || typeof user.id !== "string" || !user.id || ids.has(user.id) || typeof user.name !== "string" || !user.name.trim()) throw new Error("备份用户信息无效或重复");
    ids.add(user.id);
    return { user: clone(user), state: validateState(profile.state) };
  });
  const activeIndex = profiles.findIndex((profile) => profile.user.id === value.activeUserId);
  if (activeIndex < 0) throw new Error("备份中的当前用户不存在");
  return { backupId: value.backupId, exportedAt: value.exportedAt, profiles, activeIndex };
}

function summarize(backup) {
  return { users: backup.profiles.length, motors: backup.profiles.reduce((sum, item) => sum + item.state.motors.length, 0) };
}

function restoreBackup(parsed) {
  // Validate again at the write boundary, without trusting a UI preview object.
  const profiles = parsed.profiles.map((profile) => ({ user: profile.user, state: validateState(profile.state) }));
  return storage.restoreMotorProfiles(profiles, parsed.activeIndex, parsed.backupId);
}

function markExported(backup) {
  storage.write(EXPORT_KEY, { exportedAt: backup.exportedAt, fingerprint: fingerprint(backup.profiles) });
}

function getBackupStatus() {
  const last = storage.read(EXPORT_KEY, null);
  try {
    return { exportedAt: last && last.exportedAt || "", changed: !last || last.fingerprint !== fingerprint(currentProfiles()) };
  } catch (error) { return { exportedAt: "", changed: true, error: error.message }; }
}

module.exports = { MAX_FILE_BYTES, createBackup, parseBackup, restoreBackup, summarize, markExported, getBackupStatus };
