const storage = require("../../utils/storage");
const config = require("../../utils/config");

const SEGMENT_TYPES = [
  { value: "straight", label: "直线" },
  { value: "left_turn", label: "左弯" },
  { value: "right_turn", label: "右弯" },
  { value: "u_turn", label: "U 形弯" },
  { value: "jump", label: "起跳" },
  { value: "transition", label: "变道/过渡" },
  { value: "unknown", label: "待确认" },
];
const ACTION_LABELS = { hold: "保持", change: "换道", prepare: "提前准备", caution: "谨慎通过" };
const RISK_LABELS = { low: "低", medium: "中", high: "高" };

function safeText(value, fallback) {
  return value == null || value === "" ? fallback : String(value);
}

Page({
  data: {
    activeUserId: null,
    project: null,
    savedProjects: [],
    startMarkerStyle: "",
    finishMarkerStyle: "",
    apiReady: false,
    apiStatus: "请先配置小程序 AI 服务域名",
    busy: false,
    note: "",
    overlaySegments: [],
    stats: [],
    dangerSegments: [],
    cutSegments: [],
    uncertainSegments: [],
    laneOrderText: "道序待确认",
    confidenceText: "—",
    confidenceClass: "",
    segmentTypes: SEGMENT_TYPES,
    routeView: "defensive",
    currentRoute: { summary: "", riskText: "待评估", segments: [] },
  },

  onShow() {
    const userId = storage.getCurrentUser().id;
    if (this.data.activeUserId && this.data.activeUserId !== userId) {
      this.setData({
        activeUserId: userId,
        project: null,
        note: "",
        routeView: "defensive",
        currentRoute: { summary: "", riskText: "待评估", segments: [], pathPoints: [] },
        overlaySegments: [],
        startMarkerStyle: "",
        finishMarkerStyle: "",
      });
    } else {
      this.setData({ activeUserId: userId });
    }
    this.setData({ savedProjects: this.decorateLibrary(storage.getRoadbooks()) });
    this.checkApi();
  },

  checkApi() {
    if (!config.apiBaseUrl) {
      this.setData({ apiReady: false, apiStatus: "AI 未配置 · 本地预览 / 保存仍可使用" });
      return;
    }
    wx.request({
      url: config.apiBaseUrl.replace(/\/$/, "") + "/api/roadbook/status",
      method: "GET",
      timeout: 10000,
      success: (response) => {
        const ready = response.statusCode === 200 && response.data && response.data.configured === true;
        this.setData({ apiReady: ready, apiStatus: ready ? "AI 服务已连接 · " + response.data.model : "AI 服务未配置或不可用" });
      },
      fail: () => this.setData({ apiReady: false, apiStatus: "AI 服务连接失败，请检查服务器域名配置" }),
    });
  },

  chooseImage() {
    wx.chooseMedia({
      count: 1,
      mediaType: ["image"],
      sourceType: ["album"],
      sizeType: ["compressed"],
      success: (result) => {
        const file = result.tempFiles && result.tempFiles[0];
        if (!file || !file.tempFilePath) return;
        this.persistImage(file.tempFilePath, file.size || 0);
      },
    });
  },

  persistImage(path, size) {
    if (size > 18 * 1024 * 1024) return wx.showToast({ title: "图片需小于 18 MB", icon: "none" });
    const project = {
      id: "rb" + Date.now(),
      name: "赛道路书 " + new Date().toLocaleDateString("zh-CN"),
      imagePath: path,
      mimeType: this.mimeForPath(path),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      note: "",
      analysis: null,
    };
    wx.saveFile({
      tempFilePath: path,
      success: (result) => { project.imagePath = result.savedFilePath; this.setProject(project); },
      fail: () => this.setProject(project),
    });
  },

  mimeForPath(path) {
    const lower = String(path || "").toLowerCase();
    if (lower.endsWith(".png")) return "image/png";
    if (lower.endsWith(".webp")) return "image/webp";
    return "image/jpeg";
  },

  setProject(project) {
    this.setData({ project, note: project ? project.note || "" : "", busy: false }, () => this.renderAnalysis(project && project.analysis));
  },

  onNoteInput(event) {
    this.setData({ note: event.detail.value });
  },

  analyze() {
    if (!this.data.project || this.data.busy) return;
    if (!config.apiBaseUrl) {
      wx.showModal({
        title: "AI 接口尚未配置",
        content: "请管理员在 wechat-miniprogram/utils/config.js 设置线上 HTTPS API 域名，并在微信公众平台配置 request 合法域名。",
        showCancel: false,
      });
      return;
    }
    this.setData({ busy: true, apiStatus: "正在读取图片…" });
    wx.getFileSystemManager().readFile({
      filePath: this.data.project.imagePath,
      encoding: "base64",
      success: (file) => {
        const base64 = file.data;
        if (base64.length > 6800000) {
          this.setData({ busy: false });
          return wx.showToast({ title: "图片压缩后仍过大，请换小图", icon: "none" });
        }
        this.setData({ apiStatus: "AI 正在分析跑道…" });
        wx.request({
          url: config.apiBaseUrl.replace(/\/$/, "") + config.apiPath,
          method: "POST",
          timeout: 120000,
          header: { "content-type": "application/json" },
          data: {
            mimeType: this.data.project.mimeType || this.mimeForPath(this.data.project.imagePath),
            imageBase64: base64,
            note: this.data.note,
            corrections: [],
          },
          success: (response) => {
            if (response.statusCode !== 200 || !response.data || !response.data.analysis) {
              const message = response.data && response.data.error ? response.data.error : "分析服务返回异常";
              this.setData({ busy: false, apiStatus: message });
              return wx.showToast({ title: message.slice(0, 28), icon: "none" });
            }
            const project = { ...this.data.project, note: this.data.note, analysis: this.normalizeAnalysis(response.data.analysis), model: response.data.model, updatedAt: new Date().toISOString() };
            this.setData({ project, busy: false, apiStatus: "识别完成 · " + (response.data.model || "AI") });
            this.renderAnalysis(project.analysis);
            wx.showToast({ title: "分析已完成", icon: "success" });
          },
          fail: () => {
            this.setData({ busy: false, apiStatus: "请求失败；确认 request 合法域名和 HTTPS 配置" });
            wx.showToast({ title: "无法连接 AI 服务", icon: "none" });
          },
        });
      },
      fail: () => {
        this.setData({ busy: false, apiStatus: "无法读取这张图片" });
        wx.showToast({ title: "图片读取失败", icon: "none" });
      },
    });
  },

  normalizeAnalysis(raw) {
    const segments = (raw.segments || []).map((segment, index) => {
      const type = SEGMENT_TYPES.findIndex((item) => item.value === segment.type);
      return {
        ...segment,
        id: safeText(segment.id, "S" + String(index + 1).padStart(2, "0")),
        order: index + 1,
        label: safeText(segment.label, segment.rawName || "未命名路段"),
        confidence: Number(segment.confidence) || 0,
        confidenceText: Math.round((Number(segment.confidence) || 0) * 100),
        typeIndex: type < 0 ? SEGMENT_TYPES.length - 1 : type,
        typeLabel: SEGMENT_TYPES[type < 0 ? SEGMENT_TYPES.length - 1 : type].label,
        left: Math.max(0, Math.min(100, Number(segment.x) * 100)) + "%",
        top: Math.max(0, Math.min(100, Number(segment.y) * 100)) + "%",
        isLow: Number(segment.confidence) < 0.65,
        relativeLength: Number(segment.relativeLength) || 0,
      };
    });
    const validIds = new Set(segments.map((item) => item.id));
    const cleanRoute = (route) => ({
      summary: safeText(route && route.summary, "路线依据有限，请结合现场调整。"),
      risk: route && route.risk || "medium",
      riskText: RISK_LABELS[route && route.risk] || "待评估",
      pathPoints: route && Array.isArray(route.pathPoints) ? route.pathPoints : [],
      segments: route && Array.isArray(route.segments) ? route.segments.filter((item) => validIds.has(item.segmentId)).map((item) => ({
        ...item,
        actionText: ACTION_LABELS[item.action] || "谨慎通过",
        segmentLabel: segments.find((segment) => segment.id === item.segmentId).label,
      })) : [],
    });
    return {
      ...raw,
      start: raw.start || { evidence: "起点依据待确认", confidence: 0 },
      finish: raw.finish || { evidence: "终点依据待确认", confidence: 0 },
      segments,
      dangerousSegmentIds: (raw.dangerousSegmentIds || []).filter((id) => validIds.has(id)).slice(0, 3),
      cutInSegmentIds: (raw.cutInSegmentIds || []).filter((id) => validIds.has(id)),
      uncertainAreas: (raw.uncertainAreas || []).filter((item) => validIds.has(item.segmentId)),
      defensive: cleanRoute(raw.defensive),
      aggressive: cleanRoute(raw.aggressive),
    };
  },

  renderAnalysis(analysis) {
    if (!analysis) {
      this.setData({ overlaySegments: [], stats: [], dangerSegments: [], cutSegments: [], uncertainSegments: [], currentRoute: { summary: "", riskText: "待评估", segments: [], pathPoints: [] } }, () => this.drawRouteCanvas());
      return;
    }
    const byId = (id) => analysis.segments.find((item) => item.id === id);
    const labels = (ids) => ids.map(byId).filter(Boolean);
    const longest = byId(analysis.longestStraightSegmentId);
    const count = (type) => analysis.segments.filter((item) => item.type === type).length;
    const confidenceValues = [analysis.start.confidence, analysis.finish.confidence].concat(analysis.segments.map((item) => item.confidence));
    const average = confidenceValues.length ? confidenceValues.reduce((sum, value) => sum + (Number(value) || 0), 0) / confidenceValues.length : 0;
    const uncertaintyReasons = new Map(analysis.uncertainAreas.map((item) => [item.segmentId, item.reason]));
    const uncertain = [...new Set(analysis.uncertainAreas.map((item) => item.segmentId))].map(byId).filter(Boolean).map((item) => ({ ...item, uncertaintyReason: uncertaintyReasons.get(item.id) || item.note }));
    const stats = [
      { label: "左弯", value: count("left_turn"), detail: "处" },
      { label: "右弯", value: count("right_turn"), detail: "处" },
      { label: "U 形弯", value: count("u_turn"), detail: "处" },
      { label: "起跳", value: count("jump"), detail: "处" },
      { label: "最长直线", value: longest ? longest.label : "未识别", detail: longest ? Math.round(longest.relativeLength * 100) + "% 相对长度" : "无比例尺" },
    ];
    const laneText = (analysis.laneOrder || []).slice(0, 5).join("　›　") || "道序待确认";
    const markerStyle = (point) => {
      if (!point || point.x == null || point.y == null || !Number.isFinite(Number(point.x)) || !Number.isFinite(Number(point.y))) return "";
      const x = Math.max(0, Math.min(100, Number(point.x) * 100));
      const y = Math.max(0, Math.min(100, Number(point.y) * 100));
      return "left:" + x + "%;top:" + y + "%;";
    };
    this.setData({
      overlaySegments: analysis.segments,
      startMarkerStyle: markerStyle(analysis.start),
      finishMarkerStyle: markerStyle(analysis.finish),
      stats,
      dangerSegments: labels(analysis.dangerousSegmentIds),
      cutSegments: labels(analysis.cutInSegmentIds),
      uncertainSegments: uncertain,
      laneOrderText: laneText,
      confidenceText: Math.round(average * 100) + "%",
      confidenceClass: average < 0.65 ? "warn" : "",
    });
    this.setCurrentRoute();
  },

  setCurrentRoute() {
    if (!this.data.project || !this.data.project.analysis) return;
    const route = this.data.project.analysis[this.data.routeView] || {};
    this.setData({ currentRoute: route }, () => this.drawRouteCanvas());
  },

  switchRoute(event) {
    this.setData({ routeView: event.currentTarget.dataset.view }, () => this.setCurrentRoute());
  },

  onTrackImageLoad() {
    this.drawRouteCanvas();
  },

  drawRouteCanvas() {
    wx.createSelectorQuery().in(this).select("#roadbook-route-canvas").fields({ node: true, size: true }).exec((result) => {
      const field = result && result[0];
      if (!field || !field.node || !field.width || !field.height) return;
      const points = this.data.currentRoute && Array.isArray(this.data.currentRoute.pathPoints) ? this.data.currentRoute.pathPoints : [];
      const canvas = field.node;
      const context = canvas.getContext("2d");
      const pixelRatio = wx.getSystemInfoSync().pixelRatio || 1;
      canvas.width = field.width * pixelRatio;
      canvas.height = field.height * pixelRatio;
      context.scale(pixelRatio, pixelRatio);
      context.clearRect(0, 0, field.width, field.height);
      if (points.length < 2) return;
      const color = this.data.routeView === "aggressive" ? "#eeb968" : "#73d9d0";
      const lineWidth = Math.max(3, field.width * 0.009);
      context.lineCap = "round";
      context.lineJoin = "round";
      context.strokeStyle = "rgba(5, 12, 15, .75)";
      context.lineWidth = lineWidth + 3;
      context.beginPath();
      points.forEach((point, index) => {
        const x = Math.max(0, Math.min(1, Number(point.x))) * field.width;
        const y = Math.max(0, Math.min(1, Number(point.y))) * field.height;
        if (index === 0) context.moveTo(x, y); else context.lineTo(x, y);
      });
      context.stroke();
      context.strokeStyle = color;
      context.lineWidth = lineWidth;
      context.beginPath();
      points.forEach((point, index) => {
        const x = Math.max(0, Math.min(1, Number(point.x))) * field.width;
        const y = Math.max(0, Math.min(1, Number(point.y))) * field.height;
        if (index === 0) context.moveTo(x, y); else context.lineTo(x, y);
      });
      context.stroke();
      const endpoints = [points[0], points[points.length - 1]];
      endpoints.forEach((point, index) => {
        const x = Math.max(0, Math.min(1, Number(point.x))) * field.width;
        const y = Math.max(0, Math.min(1, Number(point.y))) * field.height;
        context.fillStyle = index === 0 ? "#c2f279" : "#eeb968";
        context.beginPath(); context.arc(x, y, lineWidth * 1.15, 0, Math.PI * 2); context.fill();
      });
    });
  },

  focusSegment(event) {
    const id = event.currentTarget.dataset.id;
    const segment = this.data.project.analysis.segments.find((item) => item.id === id);
    if (segment) wx.showToast({ title: id + " · " + segment.label, icon: "none" });
  },

  editSegmentName(event) {
    this.updateSegment(event.currentTarget.dataset.id, "label", event.detail.value);
  },

  editSegmentType(event) {
    const segment = this.data.project.analysis.segments.find((item) => item.id === event.currentTarget.dataset.id);
    const type = SEGMENT_TYPES[Number(event.detail.value)];
    if (segment && type) this.updateSegment(segment.id, "type", type.value);
  },

  updateSegment(id, field, value) {
    const project = { ...this.data.project, analysis: { ...this.data.project.analysis } };
    project.analysis.segments = project.analysis.segments.map((segment) => {
      if (segment.id !== id) return segment;
      const next = { ...segment, [field]: value };
      if (field === "type") {
        const index = SEGMENT_TYPES.findIndex((item) => item.value === value);
        next.typeIndex = index;
        next.typeLabel = SEGMENT_TYPES[index].label;
      }
      return next;
    });
    this.setData({ project });
    this.renderAnalysis(project.analysis);
  },

  saveProject() {
    if (!this.data.project) return;
    const project = { ...this.data.project, note: this.data.note, updatedAt: new Date().toISOString() };
    const items = storage.getRoadbooks().filter((item) => item.id !== project.id);
    items.unshift(project);
    storage.saveRoadbooks(items.slice(0, 30));
    this.setData({ project, savedProjects: this.decorateLibrary(items.slice(0, 30)) });
    wx.showToast({ title: "路书已保存到本机", icon: "success" });
  },

  decorateLibrary(items) {
    return items.map((item) => ({ ...item, dateText: String(item.updatedAt || item.createdAt || "").slice(0, 10) }));
  },

  openSaved(event) {
    const item = storage.getRoadbooks().find((row) => row.id === event.currentTarget.dataset.id);
    if (item) this.setProject(item);
  },

  deleteSaved(event) {
    const id = event.currentTarget.dataset.id;
    wx.showModal({
      title: "删除路书",
      content: "只删除当前用户本机保存的这份路书。",
      success: (result) => {
        if (!result.confirm) return;
        const items = storage.getRoadbooks().filter((item) => item.id !== id);
        storage.saveRoadbooks(items);
        if (this.data.project && this.data.project.id === id) this.setProject(null);
        this.setData({ savedProjects: this.decorateLibrary(items) });
      },
    });
  },

  exportReport() {
    const report = {
      format: "mini4wd-kit/roadbook",
      name: this.data.project.name,
      model: this.data.project.model,
      analysis: this.data.project.analysis,
      note: this.data.project.note,
    };
    wx.setClipboardData({
      data: JSON.stringify(report, null, 2),
      success: () => wx.showToast({ title: "分析 JSON 已复制", icon: "success" }),
    });
  },
});
