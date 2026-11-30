Page({
  data: { openModule: "" },
  toggleModule(event) {
    const module = event.currentTarget.dataset.module;
    this.setData({ openModule: this.data.openModule === module ? "" : module });
  },
  openRoadbook() { wx.navigateTo({ url: "/pages/roadbook/index" }); },
  openVideoAnalysis() { wx.navigateTo({ url: "/pages/slow-motion/index" }); },
});
