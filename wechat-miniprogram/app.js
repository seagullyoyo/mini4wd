const storage = require("./utils/storage");

App({
  globalData: { activeUser: null },
  onLaunch() {
    this.globalData.activeUser = storage.getCurrentUser();
  },
  onShow() {
    storage.resetRaceTimer();
    this.globalData.activeUser = storage.getCurrentUser();
  },
});
