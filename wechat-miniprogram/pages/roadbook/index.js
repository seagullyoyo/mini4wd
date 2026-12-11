const storage = require("../../utils/storage");
const config = require("../../utils/config");
const Track3DCore = require("../../utils/track3d-core");
const Track3DRenderer = require("../../utils/track3d-renderer");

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

function touchXY(touch) {
  if (!touch) return null;
  const x = Number.isFinite(touch.x) ? touch.x : touch.clientX;
  const y = Number.isFinite(touch.y) ? touch.y : touch.clientY;
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

function filterCatalogByCategory(categoryKey) {
  return Track3DCore.PIECE_CATALOG.filter((item) => item.category === categoryKey);
}

Page({
  data: {
    activeUserId: null,
    project: null,
    savedProjects: [],
    presets3d: Track3DCore.PRESETS,
    viewMode: "2d",
    startMarkerStyle: "",
    finishMarkerStyle: "",
    apiReady: false,
    apiStatus: "正在检测 AI 服务…",
    apiModalOpen: false,
    apiConfigForm: { mode: "auto", customUrl: "" },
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
    // Modular 3D state
    track3dReady: false,
    track3dSourceText: "",
    cameraPreset: "iso",
    autoRotate3D: false,
    show3DLabels: true,
    show3DPiers: true,
    pieceChips: [],
    selectedPieceIndex: 0,
    activePiece: null,
    activePieceMeta: Track3DCore.PIECE_CATALOG[0],
    fractionOptions: Track3DCore.FRACTION_OPTIONS,
    pieceCategories: Track3DCore.PIECE_CATEGORIES,
    activePieceCategory: "base",
    filteredCatalog: filterCatalogByCategory("base"),
    closureInfo: { gapUnits: 0, headingGapDeg: 0, isClosed: true },
  },

  onLoad() {
    this._camera = Track3DRenderer.createCamera("iso");
    this._mesh3d = null;
    this._trackSpec3d = null;
    this._canvas3d = null;
    this._gesture3d = null;
    this._autoRotateTimer = null;
    this._resolvedApiBaseUrl = "";
  },

  onShow() {
    const userId = storage.getCurrentUser().id;
    const savedApiCfg = typeof storage.getRoadbookApiConfig === "function"
      ? storage.getRoadbookApiConfig()
      : { mode: "auto", customUrl: "" };

    if (this.data.activeUserId && this.data.activeUserId !== userId) {
      this.stopAutoRotate();
      this._mesh3d = null;
      this._trackSpec3d = null;
      this.setData({
        activeUserId: userId,
        apiConfigForm: savedApiCfg,
        project: null,
        viewMode: "2d",
        track3dReady: false,
        pieceChips: [],
        activePiece: null,
        note: "",
        routeView: "defensive",
        currentRoute: { summary: "", riskText: "待评估", segments: [], pathPoints: [] },
        overlaySegments: [],
        startMarkerStyle: "",
        finishMarkerStyle: "",
      });
    } else {
      this.setData({ activeUserId: userId, apiConfigForm: savedApiCfg });
    }
    this.setData({ savedProjects: this.decorateLibrary(storage.getRoadbooks()) });
    this.checkApi();
    if (this.data.viewMode === "3d" && this.data.track3dReady) {
      this.render3DCanvas();
      this.renderPieceCanvas();
    }
  },

  onHide() {
    this.stopAutoRotate();
  },

  onUnload() {
    this.stopAutoRotate();
  },

  noop() {},

  candidateApiUrls() {
    const saved = typeof storage.getRoadbookApiConfig === "function"
      ? storage.getRoadbookApiConfig()
      : this.data.apiConfigForm;
    const urls = [];
    const pushClean = (u) => {
      const clean = String(u || "").trim().replace(/\/+$/, "");
      if (clean && !urls.includes(clean)) urls.push(clean);
    };
    if (saved.mode === "custom") {
      pushClean(saved.customUrl);
    } else if (saved.mode === "local") {
      pushClean(config.localApiBaseUrl || "http://127.0.0.1:4173");
    } else {
      pushClean(saved.customUrl);
      pushClean(config.apiBaseUrl);
      pushClean(config.localApiBaseUrl);
    }
    return urls;
  },

  formatApiError(err, baseUrl) {
    const raw = String((err && (err.errMsg || err.message)) || "");
    if (/url not in domain list/i.test(raw)) {
      return "域名未放行 · 点右上角···「打开调试」或配置合法域名";
    }
    if (/timeout/i.test(raw)) {
      return "连接超时 · 手机当前网络无法直连 " + (baseUrl.indexOf("workers.dev") >= 0 ? "workers.dev" : "服务");
    }
    if (/ssl|cert|handshake/i.test(raw)) {
      return "TLS 握手失败 · 请检查手机网络或代理设置";
    }
    if (/refused|ECONNREFUSED|connect fail/i.test(raw)) {
      return "服务未响应 · 请确认网络可访问线上 Worker 或已启动本地服务";
    }
    const shortRaw = raw.replace(/^request:fail\s*/i, "").slice(0, 36);
    return shortRaw ? ("连接失败：" + shortRaw) : "AI 服务连接失败 · 点右侧查看配置";
  },

  checkApi(doneCallback) {
    const candidates = this.candidateApiUrls();
    if (!candidates.length || typeof wx.request !== "function") {
      this._resolvedApiBaseUrl = "";
      this.setData({ apiReady: false, apiStatus: "AI 未配置 · 可点右侧配置或直接手动拼装" });
      if (doneCallback) doneCallback(false);
      return;
    }

    let primaryErrorText = "";

    const tryNext = (index) => {
      if (index >= candidates.length) {
        this._resolvedApiBaseUrl = candidates[0] || "";
        this.setData({
          apiReady: false,
          apiStatus: primaryErrorText || "AI 服务连接失败 · 点右侧查看配置",
        });
        if (doneCallback) doneCallback(false);
        return;
      }
      const baseUrl = candidates[index];
      wx.request({
        url: baseUrl + "/api/roadbook/status",
        method: "GET",
        timeout: 10000,
        success: (response) => {
          const ok = response.statusCode === 200 && response.data && response.data.configured === true;
          if (ok) {
            this._resolvedApiBaseUrl = baseUrl;
            const tag = baseUrl.indexOf("127.0.0.1") >= 0 || baseUrl.indexOf("localhost") >= 0 ? "本地服务" : "线上服务";
            this.setData({
              apiReady: true,
              apiStatus: "AI 已就绪（" + tag + " · " + (response.data.model || "Gemini") + "）",
            });
            if (doneCallback) doneCallback(true);
            return;
          }
          if (index === 0) {
            primaryErrorText = response.statusCode === 200 && response.data && response.data.configured === false
              ? "线上服务已连通，但尚未设置 GEMINI_API_KEY"
              : ("服务返回异常（HTTP " + response.statusCode + "）");
          }
          tryNext(index + 1);
        },
        fail: (err) => {
          if (index === 0) {
            primaryErrorText = this.formatApiError(err, baseUrl);
          }
          tryNext(index + 1);
        },
      });
    };

    tryNext(0);
  },

  openApiConfig() {
    const saved = typeof storage.getRoadbookApiConfig === "function"
      ? storage.getRoadbookApiConfig()
      : this.data.apiConfigForm;
    this.setData({ apiModalOpen: true, apiConfigForm: saved });
  },

  closeApiConfig() {
    this.setData({ apiModalOpen: false });
  },

  selectApiMode(event) {
    const mode = event.currentTarget.dataset.mode || "auto";
    this.setData({ apiConfigForm: { ...this.data.apiConfigForm, mode } });
  },

  onCustomApiInput(event) {
    this.setData({ apiConfigForm: { ...this.data.apiConfigForm, customUrl: event.detail.value } });
  },

  saveAndTestApiConfig() {
    const form = this.data.apiConfigForm;
    if (form.mode === "custom" && !String(form.customUrl || "").trim().startsWith("http")) {
      return wx.showToast({ title: "请填写完整 https:// 域名", icon: "none" });
    }
    if (typeof storage.saveRoadbookApiConfig === "function") {
      storage.saveRoadbookApiConfig(form);
    }
    this.setData({ apiModalOpen: false, apiStatus: "正在检测 AI 服务连接…" });
    this.checkApi((ready) => {
      wx.showToast({
        title: ready ? "AI 服务连接成功" : "暂未连通，请检查服务与密钥",
        icon: ready ? "success" : "none",
      });
    });
  },

  loadPreset3D(event) {
    const presetId = event.currentTarget.dataset.id;
    const spec = Track3DCore.buildTrackSpecFromPreset(presetId);
    this._camera = Track3DRenderer.createCamera("iso");
    this.stopAutoRotate();
    const project = {
      id: "rb" + Date.now(),
      name: spec.name,
      imagePath: "",
      mimeType: "",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      note: "",
      analysis: null,
      track3dDraft: {
        source: "preset",
        closedLoop: spec.closedLoop,
        startHeadingDeg: spec.startHeadingDeg,
        laneOrder: spec.laneColors.map((l) => l.name),
        pieces: spec.pieces,
      },
    };
    this.setProject(project, { prefer3D: true, selectedPieceIndex: 0 });
  },

  startBlankAssembly() {
    this._camera = Track3DRenderer.createCamera("iso");
    this.stopAutoRotate();
    const initialPieces = [
      { pieceType: "start", fraction: "1", dir: "none", label: "起点" },
      { pieceType: "straight", fraction: "1", dir: "none", label: "" },
      { pieceType: "big_ba", fraction: "1", dir: "none", label: "大BA" },
      { pieceType: "bank_45", fraction: "1", dir: "right", label: "45°坡弯" },
      { pieceType: "saddle_up_9", fraction: "1", dir: "none", label: "9°上马鞍" },
      { pieceType: "saddle_down_9", fraction: "1", dir: "none", label: "9°下马鞍" },
      { pieceType: "finish", fraction: "1", dir: "none", label: "终点" },
      { pieceType: "curve", fraction: "1", dir: "right", label: "平弯" },
    ].map((p, idx) => Track3DCore.normalizePiece(p, idx));

    const baseProject = this.data.project
      ? { ...this.data.project }
      : {
          id: "rb" + Date.now(),
          name: "手动五轨拼装 " + new Date().toLocaleDateString("zh-CN"),
          imagePath: "",
          mimeType: "",
          createdAt: new Date().toISOString(),
          note: "",
          analysis: null,
        };
    baseProject.updatedAt = new Date().toISOString();
    baseProject.track3dDraft = {
      source: "manual",
      closedLoop: true,
      startHeadingDeg: 0,
      laneOrder: ["1道 蓝色", "2道 绿色", "3道 黄色", "4道 红色", "5道 白色"],
      pieces: initialPieces,
    };
    this.setProject(baseProject, { prefer3D: true, selectedPieceIndex: 2 });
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
    const existingDraft = this.data.project && this.data.project.track3dDraft ? this.data.project.track3dDraft : null;
    const project = {
      id: (this.data.project && this.data.project.id) || ("rb" + Date.now()),
      name: (this.data.project && this.data.project.name) || ("赛道路书 " + new Date().toLocaleDateString("zh-CN")),
      imagePath: path,
      mimeType: this.mimeForPath(path),
      createdAt: (this.data.project && this.data.project.createdAt) || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      note: this.data.note || "",
      analysis: null,
      track3dDraft: existingDraft,
    };
    const afterPersist = (finalProject) => {
      this.setProject(finalProject, { prefer3D: false });
      if (this.data.apiReady) {
        this.analyze();
      }
    };
    wx.saveFile({
      tempFilePath: path,
      success: (result) => { project.imagePath = result.savedFilePath; afterPersist(project); },
      fail: () => afterPersist(project),
    });
  },

  mimeForPath(path) {
    const lower = String(path || "").toLowerCase();
    if (lower.endsWith(".png")) return "image/png";
    if (lower.endsWith(".webp")) return "image/webp";
    return "image/jpeg";
  },

  setProject(project, options = {}) {
    this.stopAutoRotate();
    this._canvas3d = null;
    const hasDraftPieces = Boolean(project && project.track3dDraft && Array.isArray(project.track3dDraft.pieces) && project.track3dDraft.pieces.length >= 2);
    const has3D = Boolean(hasDraftPieces || (project && project.analysis));
    const nextViewMode = options.prefer3D || (project && !project.imagePath && has3D) ? "3d" : "2d";
    const nextPieceIndex = Number.isInteger(options.selectedPieceIndex) ? options.selectedPieceIndex : 0;

    this.setData(
      {
        project,
        note: project ? project.note || "" : "",
        busy: false,
        viewMode: nextViewMode,
        selectedPieceIndex: nextPieceIndex,
        cameraPreset: "iso",
      },
      () => {
        this.renderAnalysis(project && project.analysis);
        this.sync3DFromProject({ render: nextViewMode === "3d" });
      },
    );
  },

  onNoteInput(event) {
    this.setData({ note: event.detail.value });
  },

  switchViewMode(event) {
    const mode = event.currentTarget.dataset.mode === "3d" ? "3d" : "2d";
    if (mode === this.data.viewMode) return;
    if (mode === "2d") this.stopAutoRotate();
    this._canvas3d = null;
    this.setData({ viewMode: mode }, () => {
      if (mode === "3d") {
        this.sync3DFromProject({ render: true });
      } else {
        this.drawRouteCanvas();
      }
    });
  },

  buildPieceChips(pieces) {
    return (pieces || []).map((piece, index) => {
      const meta = Track3DCore.pieceMeta(piece.pieceType);
      const fracTag = Track3DCore.formatFractionTag(piece.fraction);
      const dirTag = meta.isCurve ? (piece.dir === "left" ? "左" : "右") : "";
      const subParts = [];
      if (fracTag) subParts.push(fracTag + "节");
      if (dirTag) subParts.push(dirTag);
      return {
        index,
        numText: String(index + 1).padStart(2, "0"),
        title: meta.shortLabel,
        subTag: subParts.join("·"),
      };
    });
  },

  sync3DFromProject(options = {}) {
    const project = this.data.project;
    if (!project) {
      this._mesh3d = null;
      this._trackSpec3d = null;
      this.setData({ track3dReady: false, pieceChips: [], activePiece: null });
      return;
    }

    let spec = null;
    let sourceText = "";

    if (project.track3dDraft && Array.isArray(project.track3dDraft.pieces) && project.track3dDraft.pieces.length >= 2) {
      spec = Track3DCore.buildTrackSpecFromPieces(project.track3dDraft.pieces, {
        name: project.name,
        closedLoop: project.track3dDraft.closedLoop !== false,
        startHeadingDeg: project.track3dDraft.startHeadingDeg || 0,
        laneOrder: project.track3dDraft.laneOrder || (project.analysis && project.analysis.laneOrder),
      });
      sourceText = project.track3dDraft.source === "preset"
        ? "五轨示例 · 可微调"
        : (project.track3dDraft.source === "ai" ? "AI 初装 · 人工微调" : "手动积木拼装");
    } else if (project.analysis) {
      spec = Track3DCore.buildTrackSpecFromAnalysis(project.analysis, { name: project.name });
      sourceText = "AI 自动初装 3D";
    }

    if (!spec || !Array.isArray(spec.pieces) || spec.pieces.length < 2) {
      this._mesh3d = null;
      this._trackSpec3d = null;
      this.setData({ track3dReady: false, pieceChips: [], activePiece: null });
      if (options.render) this.render3DCanvas();
      return;
    }

    const idx = Math.max(0, Math.min(spec.pieces.length - 1, this.data.selectedPieceIndex));
    const activePiece = spec.pieces[idx];
    const activeMeta = Track3DCore.pieceMeta(activePiece.pieceType);
    this._trackSpec3d = spec;
    this._mesh3d = Track3DCore.buildTrackMesh(spec, { selectedPieceIndex: idx });

    const nextCat = options.keepCategory ? this.data.activePieceCategory : activeMeta.category;
    this.setData(
      {
        track3dReady: true,
        track3dSourceText: sourceText,
        pieceChips: this.buildPieceChips(spec.pieces),
        selectedPieceIndex: idx,
        activePiece,
        activePieceMeta: activeMeta,
        activePieceCategory: nextCat,
        filteredCatalog: filterCatalogByCategory(nextCat),
        closureInfo: this._mesh3d.closureInfo,
      },
      () => {
        if (options.render && this.data.viewMode === "3d") {
          this.draw3DFrame();
          this.renderPieceCanvas();
        }
      },
    );
  },

  ensurePiecesDraft() {
    if (!this.data.project || !this._trackSpec3d) return null;
    if (this.data.project.track3dDraft && Array.isArray(this.data.project.track3dDraft.pieces) && this.data.project.track3dDraft.pieces.length >= 2) {
      return {
        ...this.data.project.track3dDraft,
        pieces: this.data.project.track3dDraft.pieces.map((p) => ({ ...p })),
      };
    }
    return {
      source: this.data.project.analysis ? "ai" : "manual",
      closedLoop: this._trackSpec3d.closedLoop,
      startHeadingDeg: this._trackSpec3d.startHeadingDeg || 0,
      laneOrder: this._trackSpec3d.laneColors.map((l) => l.name),
      pieces: this._trackSpec3d.pieces.map((p) => ({ ...p })),
    };
  },

  commitPiecesDraft(draft, nextSelectedIndex, keepCategory = false) {
    const normalized = draft.pieces.map((p, idx) => Track3DCore.normalizePiece(p, idx));
    const project = {
      ...this.data.project,
      updatedAt: new Date().toISOString(),
      track3dDraft: { ...draft, pieces: normalized },
    };
    const idx = Math.max(0, Math.min(normalized.length - 1, nextSelectedIndex));
    this.setData({ project, selectedPieceIndex: idx }, () => {
      this.sync3DFromProject({ render: true, keepCategory });
    });
  },

  selectPieceAt(event) {
    const idx = Number(event.currentTarget.dataset.index);
    if (!Number.isInteger(idx) || !this._trackSpec3d) return;
    this.setData({ selectedPieceIndex: idx }, () => this.sync3DFromProject({ render: true }));
  },

  stepSelectedPiece(event) {
    if (!this._trackSpec3d || !this._trackSpec3d.pieces.length) return;
    const delta = Number(event.currentTarget.dataset.delta) || 0;
    const len = this._trackSpec3d.pieces.length;
    const next = (this.data.selectedPieceIndex + delta + len) % len;
    this.setData({ selectedPieceIndex: next }, () => this.sync3DFromProject({ render: true }));
  },

  selectPieceCategory(event) {
    const cat = event.currentTarget.dataset.cat || "base";
    this.setData({
      activePieceCategory: cat,
      filteredCatalog: filterCatalogByCategory(cat),
    });
  },

  selectPieceType(event) {
    const nextType = event.currentTarget.dataset.type;
    const draft = this.ensurePiecesDraft();
    if (!draft || !nextType) return;
    const idx = this.data.selectedPieceIndex;
    const meta = Track3DCore.pieceMeta(nextType);
    const cur = draft.pieces[idx];
    draft.pieces[idx] = {
      ...cur,
      pieceType: meta.type,
      dir: meta.isCurve ? (cur.dir === "left" ? "left" : "right") : "none",
      label: meta.type === "straight" || meta.type === "curve" ? "" : meta.shortLabel,
    };
    this.commitPiecesDraft(draft, idx, true);
  },

  selectPieceFraction(event) {
    const fraction = event.currentTarget.dataset.fraction || "1";
    const draft = this.ensurePiecesDraft();
    if (!draft) return;
    const idx = this.data.selectedPieceIndex;
    draft.pieces[idx] = { ...draft.pieces[idx], fraction };
    this.commitPiecesDraft(draft, idx, true);
  },

  selectPieceDir(event) {
    const dir = event.currentTarget.dataset.dir === "left" ? "left" : "right";
    const draft = this.ensurePiecesDraft();
    if (!draft) return;
    const idx = this.data.selectedPieceIndex;
    draft.pieces[idx] = { ...draft.pieces[idx], dir };
    this.commitPiecesDraft(draft, idx, true);
  },

  insertPieceAfter() {
    const draft = this.ensurePiecesDraft();
    if (!draft) return;
    const idx = this.data.selectedPieceIndex;
    const newPiece = { pieceType: "straight", fraction: "1", dir: "none", label: "" };
    draft.pieces.splice(idx + 1, 0, newPiece);
    this.commitPiecesDraft(draft, idx + 1, false);
  },

  duplicatePiece() {
    const draft = this.ensurePiecesDraft();
    if (!draft) return;
    const idx = this.data.selectedPieceIndex;
    const copy = { ...draft.pieces[idx], id: "" };
    draft.pieces.splice(idx + 1, 0, copy);
    this.commitPiecesDraft(draft, idx + 1, true);
  },

  movePiecePrev() {
    const draft = this.ensurePiecesDraft();
    const idx = this.data.selectedPieceIndex;
    if (!draft || idx <= 0) return;
    const tmp = draft.pieces[idx - 1];
    draft.pieces[idx - 1] = draft.pieces[idx];
    draft.pieces[idx] = tmp;
    this.commitPiecesDraft(draft, idx - 1, true);
  },

  movePieceNext() {
    const draft = this.ensurePiecesDraft();
    const idx = this.data.selectedPieceIndex;
    if (!draft || idx >= draft.pieces.length - 1) return;
    const tmp = draft.pieces[idx + 1];
    draft.pieces[idx + 1] = draft.pieces[idx];
    draft.pieces[idx] = tmp;
    this.commitPiecesDraft(draft, idx + 1, true);
  },

  deletePiece() {
    const draft = this.ensurePiecesDraft();
    if (!draft || draft.pieces.length <= 2) return;
    const idx = this.data.selectedPieceIndex;
    draft.pieces.splice(idx, 1);
    this.commitPiecesDraft(draft, Math.min(idx, draft.pieces.length - 1), false);
  },

  completeLoop() {
    const draft = this.ensurePiecesDraft();
    if (!draft) return;
    draft.pieces = Track3DCore.autoCompleteLoopPieces(draft.pieces, draft.startHeadingDeg || 0);
    draft.closedLoop = true;
    this.commitPiecesDraft(draft, draft.pieces.length - 1, false);
    wx.showToast({ title: "已自动补齐闭环积木", icon: "success" });
  },

  setCameraPreset(event) {
    const preset = event.currentTarget.dataset.preset || "iso";
    this._camera = Track3DRenderer.createCamera(preset);
    this.stopAutoRotate();
    this.setData({ cameraPreset: preset }, () => this.draw3DFrame());
  },

  toggleAutoRotate() {
    if (this.data.autoRotate3D) {
      this.stopAutoRotate();
    } else {
      this.setData({ autoRotate3D: true });
      this._autoRotateTimer = setInterval(() => {
        if (!this._camera || this.data.viewMode !== "3d") return;
        this._camera.yaw += 0.024;
        this.draw3DFrame();
      }, 33);
    }
  },

  stopAutoRotate() {
    if (this._autoRotateTimer) {
      clearInterval(this._autoRotateTimer);
      this._autoRotateTimer = null;
    }
    if (this.data.autoRotate3D) {
      this.setData({ autoRotate3D: false });
    }
  },

  toggle3DLabels() {
    this.setData({ show3DLabels: !this.data.show3DLabels }, () => this.draw3DFrame());
  },

  toggle3DPiers() {
    this.setData({ show3DPiers: !this.data.show3DPiers }, () => this.draw3DFrame());
  },

  on3DTouchStart(event) {
    if (this.data.autoRotate3D) this.stopAutoRotate();
    const touches = (event && event.touches) || [];
    if (touches.length === 1) {
      const pt = touchXY(touches[0]);
      if (!pt) return;
      this._gesture3d = {
        mode: "orbit",
        lastX: pt.x,
        lastY: pt.y,
      };
    } else if (touches.length >= 2) {
      const a = touchXY(touches[0]);
      const b = touchXY(touches[1]);
      if (!a || !b) return;
      this._gesture3d = {
        mode: "pinch",
        startDist: Math.max(12, Math.hypot(b.x - a.x, b.y - a.y)),
        startCamDist: this._camera.distance,
        lastMidX: (a.x + b.x) * 0.5,
        lastMidY: (a.y + b.y) * 0.5,
      };
    }
  },

  on3DTouchMove(event) {
    if (!this._gesture3d || !this._camera) return;
    const touches = (event && event.touches) || [];
    if (this._gesture3d.mode === "orbit" && touches.length === 1) {
      const pt = touchXY(touches[0]);
      if (!pt) return;
      const dx = pt.x - this._gesture3d.lastX;
      const dy = pt.y - this._gesture3d.lastY;
      this._gesture3d.lastX = pt.x;
      this._gesture3d.lastY = pt.y;
      this._camera = Track3DRenderer.clampCamera({
        ...this._camera,
        yaw: this._camera.yaw - dx * 0.011,
        pitch: this._camera.pitch + dy * 0.0085,
      });
      this.draw3DFrame();
    } else if (touches.length >= 2) {
      const a = touchXY(touches[0]);
      const b = touchXY(touches[1]);
      if (!a || !b) return;
      if (this._gesture3d.mode !== "pinch") {
        this._gesture3d = {
          mode: "pinch",
          startDist: Math.max(12, Math.hypot(b.x - a.x, b.y - a.y)),
          startCamDist: this._camera.distance,
          lastMidX: (a.x + b.x) * 0.5,
          lastMidY: (a.y + b.y) * 0.5,
        };
        return;
      }
      const dist = Math.max(12, Math.hypot(b.x - a.x, b.y - a.y));
      const midX = (a.x + b.x) * 0.5;
      const midY = (a.y + b.y) * 0.5;
      const dMidX = midX - this._gesture3d.lastMidX;
      const dMidY = midY - this._gesture3d.lastMidY;
      this._gesture3d.lastMidX = midX;
      this._gesture3d.lastMidY = midY;

      const sinY = Math.sin(this._camera.yaw);
      const cosY = Math.cos(this._camera.yaw);
      const panScale = 0.015 * this._camera.distance;
      const nextPanX = this._camera.panX - (dMidX * cosY + dMidY * sinY) * panScale;
      const nextPanZ = this._camera.panZ + (dMidX * sinY - dMidY * cosY) * panScale;

      this._camera = Track3DRenderer.clampCamera({
        ...this._camera,
        distance: this._gesture3d.startCamDist * (this._gesture3d.startDist / dist),
        panX: nextPanX,
        panZ: nextPanZ,
      });
      this.draw3DFrame();
    }
  },

  on3DTouchEnd(event) {
    const touches = (event && event.touches) || [];
    if (touches.length === 1) {
      const pt = touchXY(touches[0]);
      if (pt) {
        this._gesture3d = { mode: "orbit", lastX: pt.x, lastY: pt.y };
        return;
      }
    }
    this._gesture3d = null;
  },

  render3DCanvas() {
    if (typeof wx.createSelectorQuery !== "function") return;
    wx.createSelectorQuery().in(this).select("#roadbook-3d-canvas").fields({ node: true, size: true }).exec((result) => {
      const field = result && result[0];
      if (!field || !field.node || !field.width || !field.height) return;
      const canvas = field.node;
      const ctx = canvas.getContext("2d");
      const info = typeof wx.getWindowInfo === "function" ? wx.getWindowInfo() : (typeof wx.getSystemInfoSync === "function" ? wx.getSystemInfoSync() : { pixelRatio: 1 });
      const pixelRatio = Math.min(3, Math.max(1, Number(info.pixelRatio) || 1));
      canvas.width = Math.round(field.width * pixelRatio);
      canvas.height = Math.round(field.height * pixelRatio);
      this._canvas3d = { ctx, width: field.width, height: field.height, pixelRatio };
      this.draw3DFrame();
    });
  },

  draw3DFrame() {
    if (!this._canvas3d) {
      this.render3DCanvas();
      return;
    }
    const { ctx, width, height, pixelRatio } = this._canvas3d;
    if (typeof ctx.save === "function") ctx.save();
    if (typeof ctx.setTransform === "function") ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    else if (typeof ctx.scale === "function") ctx.scale(pixelRatio, pixelRatio);

    Track3DRenderer.renderTrack3D(ctx, width, height, this._mesh3d, this._camera, {
      showLabels: this.data.show3DLabels,
      showPiers: this.data.show3DPiers,
    });
    if (typeof ctx.restore === "function") ctx.restore();
  },

  renderPieceCanvas() {
    if (this.data.viewMode !== "3d" || !this.data.activePiece || typeof wx.createSelectorQuery !== "function") return;
    wx.createSelectorQuery().in(this).select("#roadbook-piece-canvas").fields({ node: true, size: true }).exec((result) => {
      const field = result && result[0];
      if (!field || !field.node || !field.width || !field.height) return;
      const canvas = field.node;
      const ctx = canvas.getContext("2d");
      const info = typeof wx.getWindowInfo === "function" ? wx.getWindowInfo() : (typeof wx.getSystemInfoSync === "function" ? wx.getSystemInfoSync() : { pixelRatio: 1 });
      const pixelRatio = Math.min(3, Math.max(1, Number(info.pixelRatio) || 1));
      canvas.width = Math.round(field.width * pixelRatio);
      canvas.height = Math.round(field.height * pixelRatio);
      if (typeof ctx.save === "function") ctx.save();
      if (typeof ctx.setTransform === "function") ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
      else if (typeof ctx.scale === "function") ctx.scale(pixelRatio, pixelRatio);

      Track3DRenderer.renderPieceSchematic(ctx, field.width, field.height, this.data.activePiece, Track3DCore);
      if (typeof ctx.restore === "function") ctx.restore();
    });
  },

  analyze() {
    if (!this.data.project || !this.data.project.imagePath || this.data.busy) return;
    const baseUrl = this._resolvedApiBaseUrl || this.candidateApiUrls()[0] || "";
    if (!baseUrl) {
      this.openApiConfig();
      return;
    }
    this.setData({ busy: true, apiStatus: "正在读取赛道平面图…" });
    wx.getFileSystemManager().readFile({
      filePath: this.data.project.imagePath,
      encoding: "base64",
      success: (file) => {
        const base64 = file.data;
        if (base64.length > 6800000) {
          this.setData({ busy: false });
          return wx.showToast({ title: "图片压缩后仍过大，请换小图", icon: "none" });
        }
        this.setData({ apiStatus: "AI 正在识别难点与初装 3D 积木…" });
        wx.request({
          url: baseUrl.replace(/\/$/, "") + (config.apiPath || "/api/roadbook/analyze"),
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
            const normalizedAnalysis = this.normalizeAnalysis(response.data.analysis);
            const builtSpec = Track3DCore.buildTrackSpecFromAnalysis(normalizedAnalysis, { name: this.data.project.name });
            const project = {
              ...this.data.project,
              note: this.data.note,
              analysis: normalizedAnalysis,
              track3dDraft: {
                source: "ai",
                closedLoop: builtSpec.closedLoop,
                startHeadingDeg: builtSpec.startHeadingDeg || 0,
                laneOrder: normalizedAnalysis.laneOrder || [],
                pieces: builtSpec.pieces,
              },
              model: response.data.model,
              updatedAt: new Date().toISOString(),
            };
            this._camera = Track3DRenderer.createCamera("iso");
            this._canvas3d = null;
            this.setData(
              {
                project,
                busy: false,
                apiReady: true,
                apiStatus: "AI 初装完成 · " + builtSpec.pieces.length + " 节积木可微调",
                viewMode: "3d",
                selectedPieceIndex: 0,
                cameraPreset: "iso",
              },
              () => {
                this.renderAnalysis(project.analysis);
                this.sync3DFromProject({ render: true });
              },
            );
            wx.showToast({ title: "AI 初装 3D 已完成", icon: "success" });
          },
          fail: () => {
            this.setData({ busy: false, apiStatus: "连接 AI 服务失败 · 请点右侧检查配置" });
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
      risk: (route && route.risk) || "medium",
      riskText: RISK_LABELS[route && route.risk] || "待评估",
      pathPoints: route && Array.isArray(route.pathPoints) ? route.pathPoints : [],
      segments: route && Array.isArray(route.segments)
        ? route.segments.filter((item) => validIds.has(item.segmentId)).map((item) => ({
            ...item,
            actionText: ACTION_LABELS[item.action] || "谨慎通过",
            segmentLabel: segments.find((segment) => segment.id === item.segmentId).label,
          }))
        : [],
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
      this.setData(
        {
          overlaySegments: [],
          stats: [],
          dangerSegments: [],
          cutSegments: [],
          uncertainSegments: [],
          currentRoute: { summary: "", riskText: "待评估", segments: [], pathPoints: [] },
        },
        () => this.drawRouteCanvas(),
      );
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
    this.setData({ currentRoute: route }, () => {
      if (this.data.viewMode === "2d") {
        this.drawRouteCanvas();
      }
    });
  },

  switchRoute(event) {
    this.setData({ routeView: event.currentTarget.dataset.view }, () => this.setCurrentRoute());
  },

  onTrackImageLoad() {
    this.drawRouteCanvas();
  },

  drawRouteCanvas() {
    if (this.data.viewMode !== "2d" || typeof wx.createSelectorQuery !== "function") return;
    wx.createSelectorQuery().in(this).select("#roadbook-route-canvas").fields({ node: true, size: true }).exec((result) => {
      const field = result && result[0];
      if (!field || !field.node || !field.width || !field.height) return;
      const points = this.data.currentRoute && Array.isArray(this.data.currentRoute.pathPoints) ? this.data.currentRoute.pathPoints : [];
      const canvas = field.node;
      const context = canvas.getContext("2d");
      const info = typeof wx.getWindowInfo === "function" ? wx.getWindowInfo() : (typeof wx.getSystemInfoSync === "function" ? wx.getSystemInfoSync() : { pixelRatio: 1 });
      const pixelRatio = Number(info.pixelRatio) || 1;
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
    wx.showToast({ title: "路书与 3D 方案已保存", icon: "success" });
  },

  decorateLibrary(items) {
    return items.map((item) => {
      const pieceCount = item.track3dDraft && Array.isArray(item.track3dDraft.pieces) ? item.track3dDraft.pieces.length : 0;
      const pieceSummaryText = pieceCount
        ? (pieceCount + " 节五轨积木")
        : (item.analysis ? (item.analysis.segments.length + " 个识别分段") : "草稿");
      return {
        ...item,
        pieceSummaryText,
        dateText: String(item.updatedAt || item.createdAt || "").slice(0, 10),
      };
    });
  },

  openSaved(event) {
    const item = storage.getRoadbooks().find((row) => row.id === event.currentTarget.dataset.id);
    if (item) {
      const has3DPieces = Boolean(item.track3dDraft && Array.isArray(item.track3dDraft.pieces) && item.track3dDraft.pieces.length >= 2);
      this.setProject(item, { prefer3D: has3DPieces });
    }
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
      model: this.data.project.model || "",
      analysis: this.data.project.analysis,
      track3dDraft: this.data.project.track3dDraft || null,
      note: this.data.project.note,
    };
    wx.setClipboardData({
      data: JSON.stringify(report, null, 2),
      success: () => wx.showToast({ title: "配置 JSON 已复制", icon: "success" }),
    });
  },
});
