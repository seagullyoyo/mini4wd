Page({
  data: { openModule: "brake" },
  toggleModule(event) {
    const module = event.currentTarget.dataset.module;
    this.setData({ openModule: this.data.openModule === module ? "" : module });
  },
  openBrakeSimulator() { wx.navigateTo({ url: "/pages/brake/index" }); },
  openCornerSimulator() { wx.navigateTo({ url: "/pages/corner/index" }); },
  openBatterySorter() { wx.navigateTo({ url: "/pages/battery/index" }); },
  openRoadbook() { wx.navigateTo({ url: "/pages/roadbook/index" }); },
  openVideoAnalysis() { wx.navigateTo({ url: "/pages/slow-motion/index" }); },
});
