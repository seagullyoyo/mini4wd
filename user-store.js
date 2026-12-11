(() => {
  "use strict";

  const USERS_KEY = "mini4wd-kit.users.v1";
  const LEGACY_MOTORS_KEY = "mini4wd-kit.motor-manager.v1";
  const listeners = new Set();
  let registry = null;
  try {
    const raw = localStorage.getItem(USERS_KEY);
    registry = raw ? JSON.parse(raw) : null;
  } catch (error) {
    registry = null;
  }
  if (!registry || typeof registry !== "object") {
    registry = {
      version: 1,
      activeId: "default",
      users: [{ id: "default", name: "默认用户" }],
    };
  }
  if (!Array.isArray(registry.users) || !registry.users.length ||
      registry.users.some((user) => !user || typeof user.id !== "string" || !/^[a-zA-Z0-9-]+$/.test(user.id) || typeof user.name !== "string") ||
      new Set(registry.users.map((user) => user.id)).size !== registry.users.length) {
    throw new Error("本地用户档案格式不正确，请保留浏览器数据并恢复备份。");
  }
  if (!registry.users.some((user) => user.id === registry.activeId)) registry.activeId = registry.users[0].id;

  function toolKey(userId, tool) {
    if (!/^[a-z0-9-]+$/.test(tool)) throw new Error("工具标识不正确");
    return `mini4wd-kit.user.${userId}.${tool}.v1`;
  }

  // Copy the old single-user archive before recording migration completion.
  if (!registry.legacyMotorMigrated) {
    const legacy = localStorage.getItem(LEGACY_MOTORS_KEY);
    const key = toolKey("default", "motor-manager");
    if (legacy && localStorage.getItem(key) == null) localStorage.setItem(key, legacy);
    registry.legacyMotorMigrated = true;
  }
  localStorage.setItem(USERS_KEY, JSON.stringify(registry));

  function commit(next, activeChanged) {
    localStorage.setItem(USERS_KEY, JSON.stringify(next));
    registry = next;
    listeners.forEach((listener) => listener({ activeChanged, user: current() }));
  }

  function current() {
    return { ...registry.users.find((user) => user.id === registry.activeId) };
  }

  function validName(value) {
    const name = String(value ?? "").trim();
    if (!name || name.length > 40) throw new Error("昵称需为 1 至 40 个字符。");
    return name;
  }

  const users = {
    current,
    list: () => registry.users.map((user) => ({ ...user })),
    create(name) {
      const user = { id: crypto.randomUUID(), name: validName(name) };
      commit({ ...registry, activeId: user.id, users: [...registry.users, user] }, true);
      return { ...user };
    },
    rename(name) {
      const updatedName = validName(name);
      commit({ ...registry, users: registry.users.map((user) => user.id === registry.activeId ? { ...user, name: updatedName } : user) }, false);
    },
    switchTo(id) {
      if (!registry.users.some((user) => user.id === id)) throw new Error("用户不存在。");
      if (id !== registry.activeId) commit({ ...registry, activeId: id }, true);
    },
    readTool(tool) {
      const saved = localStorage.getItem(toolKey(registry.activeId, tool));
      if (saved == null) return null;
      try {
        return JSON.parse(saved);
      } catch (error) {
        return null;
      }
    },
    writeTool(tool, value) {
      localStorage.setItem(toolKey(registry.activeId, tool), JSON.stringify(value));
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };

  window.Mini4wdKit = { users };
})();
