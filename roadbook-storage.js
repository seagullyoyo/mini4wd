(() => {
  "use strict";

  const DB_NAME = "mini4wd-kit-roadbooks";
  const STORE_NAME = "projects";
  let connection;

  function openDb() {
    if (connection) return connection;
    connection = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: "key" });
          store.createIndex("userId", "userId", { unique: false });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("无法打开本地路书库"));
    });
    return connection;
  }

  function requestResult(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("路书数据库操作失败"));
    });
  }

  async function list(userId) {
    const db = await openDb();
    const tx = db.transaction(STORE_NAME, "readonly");
    const rows = await requestResult(tx.objectStore(STORE_NAME).index("userId").getAll(userId));
    return rows.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async function get(userId, id) {
    const db = await openDb();
    const row = await requestResult(db.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME).get(`${userId}:${id}`));
    return row?.userId === userId ? row : null;
  }

  async function put(userId, project) {
    const db = await openDb();
    const row = { ...project, userId, key: `${userId}:${project.id}` };
    await requestResult(db.transaction(STORE_NAME, "readwrite").objectStore(STORE_NAME).put(row));
    return row;
  }

  async function remove(userId, id) {
    const db = await openDb();
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const existing = await requestResult(store.get(`${userId}:${id}`));
    if (existing?.userId === userId) store.delete(`${userId}:${id}`);
    return new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error || new Error("删除路书失败"));
      tx.onabort = () => reject(tx.error || new Error("删除路书失败"));
    });
  }

  window.Mini4wdKit.roadbooks = { list, get, put, remove };
})();
