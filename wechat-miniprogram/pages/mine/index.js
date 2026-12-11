const storage = require("../../utils/storage");
const backup = require("../../utils/motor-backup");

Page({
  data: {
    currentUser: {},
    users: [],
    motorCount: 0,
    raceRecordCount: 0,
    roadbookCount: 0,
    backupBusy: false,
    backupChanged: true,
    backupStatus: "尚未导出文件备份",
  },

  onShow() { this.refresh(); },

  refresh() {
    const currentUser = storage.getCurrentUser();
    const status = backup.getBackupStatus();
    this.setData({
      currentUser,
      users: storage.getUsers().map((user) => ({
        ...user,
        active: user.id === currentUser.id,
        initial: String(user.name || "M").slice(0, 1),
      })),
      motorCount: storage.getMotorState().motors.length,
      raceRecordCount: storage.getRaceState().records.length,
      roadbookCount: storage.getRoadbooks().length,
      backupChanged: status.changed,
      backupStatus: status.error || (status.exportedAt ? "最近导出：" + new Date(status.exportedAt).toLocaleString("zh-CN") + (status.changed ? " · 有更新待备份" : "") : "尚未导出文件备份"),
    });
  },

  addUser() {
    wx.showModal({
      title: "新增本地用户",
      editable: true,
      placeholderText: "输入朋友的昵称",
      confirmText: "创建并切换",
      success: (result) => {
        if (!result.confirm) return;
        try {
          const user = storage.addUser(result.content);
          const app = typeof getApp === "function" ? getApp() : null;
          if (app && app.globalData) app.globalData.activeUser = user;
          this.refresh();
          wx.showToast({ title: "已切换到新用户", icon: "success" });
        } catch (error) {
          wx.showToast({ title: error.message || "创建失败", icon: "none" });
        }
      },
    });
  },

  manageUser(event) {
    const id = event.currentTarget.dataset.id;
    const target = (this.data.users || []).find((u) => u.id === id);
    if (!target) return;
    const canDelete = (this.data.users || []).length > 1;
    const itemList = canDelete ? ["修改昵称", "删除此本地用户"] : ["修改昵称"];
    wx.showActionSheet({
      itemList,
      success: (res) => {
        if (res.tapIndex === 0) {
          wx.showModal({
            title: "修改用户昵称",
            editable: true,
            content: target.name,
            placeholderText: "输入新昵称",
            success: (modalRes) => {
              if (!modalRes.confirm) return;
              try {
                const updated = storage.renameUser(id, modalRes.content);
                const app = typeof getApp === "function" ? getApp() : null;
                if (app && app.globalData && this.data.currentUser.id === id) app.globalData.activeUser = updated;
                this.refresh();
                wx.showToast({ title: "昵称已更新", icon: "success" });
              } catch (err) {
                wx.showToast({ title: err.message || "修改失败", icon: "none" });
              }
            },
          });
        } else if (res.tapIndex === 1 && canDelete) {
          wx.showModal({
            title: "删除本地用户",
            content: "确定删除“" + target.name + "”及其名下的马达、成绩和模拟配置吗？删除前建议先导出备份文件。",
            confirmColor: "#e58f84",
            success: (modalRes) => {
              if (!modalRes.confirm) return;
              try {
                const active = storage.deleteUser(id);
                const app = typeof getApp === "function" ? getApp() : null;
                if (app && app.globalData) app.globalData.activeUser = active;
                this.refresh();
                wx.showToast({ title: "已删除该用户", icon: "none" });
              } catch (err) {
                wx.showToast({ title: err.message || "删除失败", icon: "none" });
              }
            },
          });
        }
      },
    });
  },

  switchUser(event) {
    const id = event.currentTarget.dataset.id;
    if (id === this.data.currentUser.id) return;
    const user = storage.switchUser(id);
    getApp().globalData.activeUser = user;
    this.refresh();
    wx.showToast({ title: "已切换：" + user.name, icon: "none" });
  },

  exportMotors() {
    if (this.data.backupBusy) return;
    try {
      wx.setClipboardData({
        data: JSON.stringify(backup.createBackup(), null, 2),
        success: () => wx.showModal({ title: "备份文本已复制", content: "请粘贴并保存到小程序之外的文件或笔记。仅放在剪贴板中不算完成备份。", showCancel: false }),
        fail: () => this.backupError("复制失败，请重试"),
      });
    } catch (error) { this.backupError(error.message); }
  },

  exportMotorFile() {
    if (this.data.backupBusy) return;
    const actions = [];
    if (typeof wx.addFileToFavorites === "function") actions.push({ name: "收藏备份文件（推荐）", method: "addFileToFavorites" });
    if (typeof wx.shareFileMessage === "function") actions.push({ name: "发送备份文件到聊天", method: "shareFileMessage" });
    if (!actions.length) return this.backupError("微信版本不支持文件导出，请更新微信或使用复制备份文本");
    wx.showActionSheet({ itemList: actions.map((action) => action.name), success: (result) => {
      const action = actions[result.tapIndex];
      if (action) this.writeBackupFile(action.method);
    } });
  },

  writeBackupFile(method) {
    if (this.data.backupBusy) return;
    this.setData({ backupBusy: true });
    let snapshot;
    let content;
    try {
      snapshot = backup.createBackup();
      content = JSON.stringify(snapshot, null, 2);
      // Enforce UTF-8 size, matching the file import limit.
      if (encodeURIComponent(content).replace(/%[A-F\d]{2}/g, "x").length > backup.MAX_FILE_BYTES) throw new Error("档案超过 10 MB，请先联系开发者扩展备份容量");
    } catch (error) { return this.backupError(error.message); }
    const fs = wx.getFileSystemManager();
    const filePath = wx.env.USER_DATA_PATH + "/mini4wd-motors-backup.json";
    const fileName = "四驱车马达备份-" + snapshot.exportedAt.replace(/[:.]/g, "-") + ".json";
    fs.writeFile({ filePath, data: content, encoding: "utf8", success: () => {
      fs.readFile({ filePath, encoding: "utf8", success: (read) => {
        try {
          if (read.data !== content) throw new Error("备份文件写入不完整，请重试");
          backup.parseBackup(read.data);
        } catch (error) { return this.backupError(error.message); }
        wx[method]({ filePath, fileName, success: () => {
          // Do not mark copied or cancelled exports as an external backup.
          try { backup.markExported(snapshot); } catch (error) { /* file has already been exported */ }
          this.setData({ backupBusy: false });
          this.refresh();
          wx.showModal({ title: "备份文件已导出", content: "请确认文件已保存在微信收藏或下载到电脑。清理全部微信数据前，请另存一份到微信之外。恢复时可将文件发到聊天，再选择“从文件恢复”。", showCancel: false });
        }, fail: (error) => {
          this.setData({ backupBusy: false });
          if (!/cancel/i.test(error.errMsg || "")) this.backupError("文件未导出，请重试或改用备份文本");
        } });
      }, fail: () => this.backupError("无法校验备份文件，请重试") });
    }, fail: () => this.backupError("备份文件写入失败，请检查存储空间") });
  },

  backupError(message) {
    this.setData({ backupBusy: false });
    wx.showModal({ title: "备份与恢复", content: String(message || "操作失败，请重试"), showCancel: false });
  },

  confirmRestore(text, userId) {
    let parsed;
    try { parsed = backup.parseBackup(text); } catch (error) { return this.backupError(error.message); }
    const counts = backup.summarize(parsed);
    this.setData({ backupBusy: false });
    wx.showModal({
      title: "恢复马达档案",
      content: "文件含 " + counts.users + " 位用户、" + counts.motors + " 颗马达。恢复到独立的本机用户档案，保留原编号及测速历史，不覆盖现有资料。同一文件重复恢复不会重复添加。",
      confirmText: "恢复档案",
      success: (result) => {
        if (!result.confirm) return;
        if (storage.getCurrentUser().id !== userId) return this.backupError("当前用户已切换，请重新选择备份文件");
        try {
          const restored = backup.restoreBackup(parsed);
          getApp().globalData.activeUser = storage.getCurrentUser();
          this.refresh();
          wx.showToast({ title: restored.alreadyRestored ? "该备份已恢复过" : "马达档案已恢复", icon: "success" });
        } catch (error) { this.backupError(error.message); }
      },
    });
  },

  restoreClipboard() {
    if (this.data.backupBusy) return;
    const userId = storage.getCurrentUser().id;
    wx.getClipboardData({ success: (result) => this.confirmRestore(result.data, userId), fail: () => this.backupError("无法读取剪贴板") });
  },

  importMotors() {
    if (this.data.backupBusy) return;
    const userId = storage.getCurrentUser().id;
    wx.chooseMessageFile({
      count: 1,
      type: "file",
      extension: ["json"],
      success: (result) => {
        const file = result.tempFiles && result.tempFiles[0];
        if (!file) return;
        if (Number(file.size) > backup.MAX_FILE_BYTES) return this.backupError("备份文件不能超过 10 MB");
        this.setData({ backupBusy: true });
        wx.getFileSystemManager().readFile({
          filePath: file.path,
          encoding: "utf8",
          success: (data) => this.confirmRestore(data.data, userId),
          fail: () => this.backupError("无法读取这个文件"),
        });
      },
      fail: (error) => { if (!/cancel/i.test(error.errMsg || "")) this.backupError("无法选择备份文件"); },
    });
  },

  openTool(event) {
    const { url, tab } = event.currentTarget.dataset || {};
    if (!url) return;
    if (tab === "1") wx.switchTab({ url });
    else wx.navigateTo({ url });
  },

  showSlowMotion() {
    wx.navigateTo({ url: "/pages/slow-motion/index" });
  },
});
