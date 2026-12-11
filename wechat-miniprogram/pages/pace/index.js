const MIDSHIP = [
  { value: "3.5", shortRatio: "3.5 : 1", colors: "浅绿 + 粉", swatchA: "#8ee09e", swatchB: "#f28cb1", label: "3.5:1/浅绿蛋糕齿+粉传动齿", ratio: 3.5, note: "MS / MA / ME · 实际齿比 3.500 : 1" },
  { value: "3.667", shortRatio: "3.7 : 1", colors: "黄 + 粉", swatchA: "#f4d35e", swatchB: "#f28cb1", label: "3.7:1/黄蛋糕齿+粉传动齿", ratio: 3.667, note: "标称 3.7 : 1 · 实际齿比 3.667 : 1" },
  { value: "4.05", shortRatio: "4 : 1", colors: "蓝 + 橙", swatchA: "#5da9f6", swatchB: "#f2994a", label: "4:1/蓝蛋糕齿+橙传动齿", ratio: 4.05, note: "标称 4 : 1 · 实际齿比 4.050 : 1" },
];
const SINGLE = [
  { value: "3.545", shortRatio: "3.5 : 1", colors: "浅蓝 + 黄", swatchA: "#7ec8f8", swatchB: "#f4d35e", label: "3.5:1/浅蓝蛋糕齿+黄传动齿", ratio: 3.545, note: "单轴 · 标称 3.5 : 1 · 实际齿比 3.545 : 1" },
  { value: "3.714", shortRatio: "3.7 : 1", colors: "绿 + 黄", swatchA: "#6fcf97", swatchB: "#f4d35e", label: "3.7:1/绿蛋糕齿+黄传动齿", ratio: 3.714, note: "单轴 · 标称 3.7 : 1 · 实际齿比 3.714 : 1" },
  { value: "4.025", shortRatio: "4 : 1", colors: "黑 + 浅棕", swatchA: "#6e7b82", swatchB: "#c99b72", label: "4:1/黑蛋糕齿+浅棕传动齿", ratio: 4.025, note: "单轴 · 标称 4 : 1 · 实际齿比 4.025 : 1" },
  { value: "4.2", shortRatio: "4.2 : 1", colors: "红 + 浅棕", swatchA: "#eb6b64", swatchB: "#c99b72", label: "4.2:1/红蛋糕齿+浅棕传动齿", ratio: 4.2, note: "单轴 · 实际齿比 4.200 : 1" },
  { value: "5", shortRatio: "5 : 1", colors: "蓝 + 浅绿", swatchA: "#5da9f6", swatchB: "#8ee09e", label: "5:1/蓝蛋糕齿+浅绿传动齿", ratio: 5, note: "单轴 · 实际齿比 5.000 : 1" },
];
const RPM_ROWS = [28000, 29000, 30000, 31000];
const DIAMETERS = [22.5, 22.8, 23];

function speed(rpm, ratio, diameter) {
  return rpm / ratio * Math.PI * diameter * 60 / 1000000;
}

function createReferences(list = MIDSHIP) {
  return list.map((gear) => ({
    label: gear.label,
    ratio: gear.ratio,
    rows: RPM_ROWS.map((rpm) => ({
      rpm: rpm.toLocaleString("en-US"),
      rpmValue: rpm,
      values: DIAMETERS.map((tire) => ({
        key: [gear.ratio, rpm, tire].join("|"),
        diameter: tire,
        speed: speed(rpm, gear.ratio, tire).toFixed(3),
      })),
    })),
  }));
}

Page({
  data: {
    driveType: "midship",
    rpm: "28000",
    ratio: "3.5",
    diameter: "22.5",
    wheelRpmText: "8,000",
    distanceText: "565.5",
    speedText: "33.929",
    gearOptions: MIDSHIP,
    gearIndex: 0,
    gearLabel: MIDSHIP[0].label,
    gearNote: MIDSHIP[0].note,
    selectedReference: "3.5|28000|22.5",
    rpmPresets: ["28000", "29000", "30000", "31000"],
    diameterPresets: ["22.5", "22.8", "23"],
    referenceTables: createReferences(MIDSHIP),
    singleReferenceTables: createReferences(SINGLE),
  },

  calculate() {
    const rpm = Number(this.data.rpm);
    const gear = this.data.gearOptions[this.data.gearIndex];
    if (!gear) return;
    const ratio = gear.ratio;
    const diameter = Number(this.data.diameter);
    this.setData({
      ratio: String(ratio),
      gearLabel: gear.label,
      gearNote: gear.note,
      selectedReference: [ratio, rpm, diameter].join("|"),
    });
    if (![rpm, ratio, diameter].every((value) => Number.isFinite(value) && value > 0)) {
      this.setData({
        speedText: "—",
        wheelRpmText: "—",
        distanceText: "—",
      });
      return;
    }
    const wheel = rpm / ratio;
    const metersPerMinute = wheel * Math.PI * diameter / 1000;
    this.setData({
      speedText: (metersPerMinute * 60 / 1000).toFixed(3),
      wheelRpmText: Math.round(wheel).toLocaleString("en-US"),
      distanceText: metersPerMinute.toFixed(1),
    });
  },

  onNumberInput(event) {
    const field = event.currentTarget.dataset.field;
    if (!["rpm", "diameter"].includes(field)) return;
    this.setData({ [field]: event.detail.value });
    this.calculate();
  },

  selectDrive(event) {
    const driveType = event.currentTarget.dataset.type;
    const gearOptions = driveType === "midship" ? MIDSHIP : SINGLE;
    this.setData({ driveType, gearOptions, gearIndex: 0, ratio: String(gearOptions[0].ratio) });
    this.calculate();
  },

  selectGear(event) {
    const gearIndex = Number(event.currentTarget.dataset.index);
    const item = this.data.gearOptions[gearIndex];
    if (!item) return;
    this.setData({ gearIndex, ratio: String(item.ratio) });
    this.calculate();
  },

  selectRpm(event) {
    this.setData({ rpm: String(event.currentTarget.dataset.value) });
    this.calculate();
  },

  selectDiameter(event) {
    this.setData({ diameter: String(event.currentTarget.dataset.value) });
    this.calculate();
  },

  useReference(event) {
    const ds = event.currentTarget.dataset || {};
    const ratio = Number(ds.ratio);
    const rpm = String(ds.rpm);
    const diameter = String(ds.diameter || 22.8);
    const useSingle = ds.drive === "single" || (!ds.drive && SINGLE.some((item) => Math.abs(item.ratio - ratio) < 0.000001));
    const list = useSingle ? SINGLE : MIDSHIP;
    const index = list.findIndex((item) => Math.abs(item.ratio - ratio) < 0.000001);
    this.setData({
      driveType: useSingle ? "single" : "midship",
      gearOptions: list,
      ratio: String(ratio),
      rpm,
      diameter,
      gearIndex: Math.max(0, index),
    });
    this.calculate();
    wx.pageScrollTo({ scrollTop: 0, duration: 250 });
  },
});
