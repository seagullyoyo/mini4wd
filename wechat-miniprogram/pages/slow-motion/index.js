const { RobustLocalTracker } = require("../../utils/highlight-track");
const { freezeFrame, paintSelectionFrame } = require("../../utils/replay-frame");

const MAX_VIDEO_BYTES = 200 * 1024 * 1024;
const MAX_VIDEO_SECONDS = 40;
const TRACKER_INTERVAL_MS = 35;

function formatTime(value) {
  const seconds = Math.max(0, Number(value) || 0);
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, "0")}:${(seconds % 60).toFixed(1).padStart(4, "0")}`;
}

function formatSize(bytes) {
  const size = Math.max(0, Number(bytes) || 0);
  return size >= 1024 * 1024 ? `${(size / (1024 * 1024)).toFixed(1)} MB` : `${Math.ceil(size / 1024)} KB`;
}

Page({
  data: {
    videoPath: "",
    videoName: "",
    videoMeta: "",
    duration: 0,
    durationText: "00:00.0",
    currentTime: 0,
    currentTimeText: "00:00.0",
    stageWidth: 320,
    stageHeight: 180,
    zoomScale: 1,
    zoomPanX: 0,
    zoomPanY: 0,
    zoomText: "1.0×",
    ready: false,
    frameAvailable: false,
    playing: false,
    previewSettled: false,
    selecting: false,
    selectionFramePath: "",
    selectionFrameReady: false,
    selectionFrameError: "",
    captureFrame: false,
    videoResumeTime: 0,
    hasTarget: false,
    trackingState: "等待选择录像",
    trackingText: "选择录像后，在画面中拖框选目标车",
    decodeError: "",
    confidenceText: "—",
    confidenceClass: "",
    selectionLeft: 0,
    selectionTop: 0,
    selectionWidth: 0,
    selectionHeight: 0,
    markerLeft: 0,
    markerTop: 0,
    markerWidth: 0,
    markerHeight: 0,
    trail: [],
    sourceWidth: 0,
    sourceHeight: 0,
    nativeVideoReady: false,
    nativeVideoError: "",
    markerVisible: false,
  },

  onReady() {
    this.queryStage();
  },

  onPageScroll(event) {
    this._scrollTop = Number(event.scrollTop) || 0;
  },

  onResize() {
    if (this.data.videoPath) this.queryStage().then(() => this.setZoom(this.data.zoomScale, this.data.zoomPanX, this.data.zoomPanY));
  },

  onUnload() {
    this._editorToken = (this._editorToken || 0) + 1;
    this.removeSelectionFile(this.data.selectionFramePath);
    this.stopDecoder();
    if (this._raf) clearTimeout(this._raf);
    this.clearPreviewTimer();
  },

  chooseVideo() {
    wx.chooseMedia({
      count: 1,
      mediaType: ["video"],
      sourceType: ["album"],
      sizeType: ["original"],
      success: (result) => {
        const file = result.tempFiles && result.tempFiles[0];
        if (!file || !file.tempFilePath) return;
        const duration = Number(file.duration) || 0;
        const size = Number(file.size) || 0;
        if (duration > MAX_VIDEO_SECONDS + 1) return wx.showToast({ title: "录像需控制在 40 秒以内", icon: "none" });
        if (size > MAX_VIDEO_BYTES) return wx.showToast({ title: "录像需控制在 200 MB 以内", icon: "none" });
        this.loadVideo(file);
      },
    });
  },

  loadVideo(file) {
    this._editorToken = (this._editorToken || 0) + 1;
    this.removeSelectionFile(this.data.selectionFramePath);
    this._selectionFrame = null;
    this._returningFromSelection = false;
    this.stopDecoder();
    this.onSelectionCancel();
    this._firstFrameReady = false;
    this._lastPtsRaw = null;
    this._ptsScale = null;
    this._seekSeconds = 0;
    this._source = file;
    this.setData({
      videoPath: file.tempFilePath,
      videoName: file.name || `比赛录像 ${new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}`,
      videoMeta: `${formatTime(file.duration)} · ${formatSize(file.size)} · ${file.width || "?"} × ${file.height || "?"}`,
      duration: Number(file.duration) || 0,
      durationText: formatTime(file.duration),
      zoomScale: 1,
      zoomPanX: 0,
      zoomPanY: 0,
      zoomText: "1.0×",
      currentTime: 0,
      currentTimeText: "00:00.0",
      ready: false,
      frameAvailable: false,
      playing: false,
      previewSettled: false,
      selecting: false,
      selectionFramePath: "",
      selectionFrameReady: false,
      selectionFrameError: "",
      captureFrame: false,
      videoResumeTime: 0,
      hasTarget: false,
      trackingState: "正在准备逐帧解码",
      trackingText: "首次打开会初始化本地视频帧处理",
      decodeError: "",
      confidenceText: "—",
      confidenceClass: "",
      trail: [],
      nativeVideoReady: false,
      nativeVideoError: "",
      markerVisible: false,
    }, () => {
      this.initDecoder();
    });
  },

  queryStage() {
    return new Promise((resolve) => {
      wx.createSelectorQuery().in(this).select("#tracking-stage").boundingClientRect((rect) => {
        if (!rect || !rect.width) return resolve(false);
        this._stageRect = rect;
        this._stageScrollTop = this._scrollTop || 0;
        this._videoContext = wx.createVideoContext("source-video", this);
        this.setData({ stageWidth: rect.width, stageHeight: rect.height });
        resolve(true);
      }).exec();
    });
  },

  onNativeVideoLoaded() {
    this.setData({ nativeVideoReady: true, nativeVideoError: "" });
    if (!this._videoContext) this._videoContext = wx.createVideoContext("source-video", this);
    if (this._returningFromSelection) {
      this._returningFromSelection = false;
      this._videoContext.seek(this.data.videoResumeTime);
      this._videoContext.play();
      this.clearPreviewTimer();
      this._previewTimer = setTimeout(() => {
        this._previewTimer = null;
        if (this.data.playing || this.data.selecting) return;
        this._videoContext.pause();
        this._videoContext.seek(this.data.videoResumeTime);
        this.setData({ previewSettled: true });
      }, 200);
      return;
    }
    if (this.data.playing) {
      try { this._videoContext.play(); } catch (error) { /* the decoder remains the source for tracking */ }
      this.setData({ previewSettled: true });
      return;
    }
    try {
      this._videoContext.play();
    } catch (error) { /* the decoder remains the source for tracking */ }
    this.clearPreviewTimer();
    this._previewTimer = setTimeout(() => {
      this._previewTimer = null;
      if (this.data.playing) return;
      try {
        this._videoContext.pause();
        this._videoContext.seek(0);
      } catch (error) { /* the decoder remains the source for tracking */ }
      if (!this.decoder || !this.data.ready) return;
      this.resetDecodePosition(0).catch(() => {});
    }, 320);
  },

  onNativeVideoError(event) {
    const detail = event && event.detail;
    const message = detail && (detail.errMsg || detail.message);
    this.setData({ nativeVideoReady: false, previewSettled: false, nativeVideoError: message ? `原视频播放器：${String(message).slice(0, 120)}` : "原视频播放器无法显示此文件" });
  },

  clearPreviewTimer() {
    if (this._previewTimer) clearTimeout(this._previewTimer);
    this._previewTimer = null;
  },

  resetDecodePosition(seconds) {
    this._loopToken = (this._loopToken || 0) + 1;
    this._loopActive = false;
    this._firstFrameReady = false;
    this._lastPtsRaw = null;
    this._ptsScale = null;
    this._seekSeconds = seconds;
    return Promise.resolve(this.decoder.seek(Math.round(seconds * 1000))).then(() => this.drawLoop());
  },

  async initDecoder() {
    this.setData({ decodeError: "" });
    if (typeof wx.createVideoDecoder !== "function") {
      this.setData({ trackingState: "设备不支持本地逐帧处理", trackingText: "请升级微信后重试；当前版本没有云端跟踪服务" });
      return;
    }
    try {
      const canvasReady = await this.queryStage();
      if (!canvasReady) throw new Error("画面区域尚未准备好，请重试");
      this._loopToken = (this._loopToken || 0) + 1;
      this.decoder = wx.createVideoDecoder();
      this.decoder.on("ended", () => this.onDecodeEnded());
      const started = await this.decoder.start({ source: this.data.videoPath, mode: 0, abortAudio: true });
      this.sourceWidth = Number(started.width) || this._source.width || 1;
      this.sourceHeight = Number(started.height) || this._source.height || 1;
      const stageHeight = this.data.stageWidth * this.sourceHeight / this.sourceWidth;
      this.setData({ stageHeight, ready: true, sourceWidth: this.sourceWidth, sourceHeight: this.sourceHeight, trackingState: "等待标定目标车", trackingText: "暂停在目标清晰可见的画面，拖动框选一次即可开始自动追踪" }, () => {
        this.queryStage().then(() => this.drawLoop());
      });
    } catch (error) {
      const rawMessage = error && (error.errMsg || error.message) || String(error || "未知错误");
      const message = String(rawMessage).replace(/^.*?:fail\s*/i, "").slice(0, 140);
      this.stopDecoder();
      this.setData({
        ready: false,
        playing: false,
        trackingState: "本地解码失败",
        trackingText: "此版本没有云端跟踪服务，视频不会上传",
        decodeError: message || "未提供错误详情",
      });
    }
  },

  retryDecoder() {
    if (!this.data.videoPath) return;
    this.stopDecoder();
    this._firstFrameReady = false;
    this._lastPtsRaw = null;
    this._ptsScale = null;
    this.initDecoder();
  },

  stopDecoder() {
    this.clearPreviewTimer();
    if (this._videoContext) {
      try { this._videoContext.pause(); } catch (error) { /* best effort */ }
    }
    if (this.decoder) {
      try { this.decoder.stop(); } catch (error) { /* decoder may already be ended */ }
      try { this.decoder.remove(); } catch (error) { /* decoder may already be removed */ }
    }
    this.decoder = null;
    this._decodeEnded = true;
    this._loopToken = (this._loopToken || 0) + 1;
    this._loopActive = false;
    this._tracker = null;
    this._lastFrame = null;
    this._lastTrackingResult = null;
    this._lastTrackingUiAt = 0;
  },

  drawLoop() {
    this._decodeEnded = false;
    if (this._loopActive) return;
    this._loopActive = true;
    const loopToken = this._loopToken;
    const loop = () => {
      if (!this.decoder || this._decodeEnded || loopToken !== this._loopToken) { this._loopActive = false; return; }
      const shouldRead = this.data.playing || !this._firstFrameReady;
      if (shouldRead) {
        const frame = this.decoder.getFrameData();
        if (frame && frame.data) {
          this._firstFrameReady = true;
          this.processFrame(frame);
          if (this.data.nativeVideoReady && !this.data.playing && !this.data.previewSettled && !this._previewTimer) this.setData({ previewSettled: true });
        }
      }
      if (this.data.playing || !this._firstFrameReady) {
        this._raf = setTimeout(loop, TRACKER_INTERVAL_MS);
      } else {
        this._loopActive = false;
      }
    };
    loop();
  },

  processFrame(frame) {
    if (!frame || !frame.data || !this.sourceWidth || !this.sourceHeight) return;
    frame = { ...frame, width: frame.width || this.sourceWidth, height: frame.height || this.sourceHeight };
    const time = this.frameTime(frame);
    this._lastFrame = frame;
    if (!this.data.frameAvailable) this.setData({ frameAvailable: true });
    if (this._tracker) {
      const result = this._tracker.update(frame);
      if (result) this.updateTrackingUi(result, time);
    }
    const now = Date.now();
    if (!this._lastUiAt || now - this._lastUiAt > 90) {
      this._lastUiAt = now;
      this.setData({ currentTime: time, currentTimeText: formatTime(time) });
    }
  },

  frameTime(frame) {
    const raw = Number(frame && frame.pkPts) || 0;
    if (this._lastPtsRaw == null) {
      this._lastPtsRaw = raw;
      return this._seekSeconds || 0;
    }
    if (this._lastPtsRaw != null && this._ptsScale == null) {
      const delta = Math.abs(raw - this._lastPtsRaw);
      if (delta > 1000) this._ptsScale = 1000000;
      else if (delta > 0) this._ptsScale = 1000;
    }
    this._lastPtsRaw = raw;
    if (!this._ptsScale) this._ptsScale = raw > 100000 ? 1000000 : 1000;
    return raw / this._ptsScale;
  },

  updateTrackingUi(result, time) {
    if (!result) return;
    this._lastTrackingResult = result;
    const lost = result.state !== "tracking";
    const confidence = Math.round(result.confidence * 100);
    const now = Date.now();
    const marker = this.projectBox(result, "marker");
    if (this._lastTrackingState === result.state && this._lastTrackingUiAt && now - this._lastTrackingUiAt < 90) {
      this.setData(marker);
      return;
    }
    this._lastTrackingState = result.state;
    this._lastTrackingUiAt = now;
    this.setData({
      hasTarget: true,
      markerVisible: result.state !== "lost",
      trackingState: result.state === "tracking" ? "自动追踪中" : result.state === "searching" ? "遮挡后搜索中" : "暂时失锁",
      trackingText: lost ? "算法正在扩大搜索范围，目标重新出现后会自动恢复" : "逐帧处理 · 检测框随目标车更新",
      confidenceText: `${confidence}%`,
      confidenceClass: confidence < 55 ? "warn" : "healthy",
      currentTime: time,
      currentTimeText: formatTime(time),
      ...marker,
    });
  },

  onDecodeEnded() {
    this._decodeEnded = true;
    if (this._videoContext) {
      try { this._videoContext.pause(); } catch (error) { /* best effort */ }
    }
    this.setData({ playing: false, trackingState: this._tracker ? "追踪完成" : "等待标定目标车" });
  },

  togglePlayback() {
    if (!this.decoder || !this.data.ready) return;
    if (this.data.playing) this.pauseDecode();
    else this.playDecode();
  },

  playDecode() {
    if (!this.decoder || this.data.selecting || !this.data.nativeVideoReady || !this.data.previewSettled) return;
    this.onSelectionCancel();
    this.setData({ selecting: false });
    this.clearPreviewTimer();
    this.setData({ previewSettled: true });
    if (this._videoContext) {
      try { this._videoContext.play(); } catch (error) { /* decoder remains the source for tracking */ }
    }
    if (this._decodeEnded) {
      this._firstFrameReady = false;
      this._decodeEnded = false;
      Promise.resolve(this.decoder.seek(0)).then(() => {
        this.setData({ playing: true, trackingState: this._tracker ? "自动追踪中" : "等待标定目标车" });
        this.drawLoop();
      });
      return;
    }
    this.setData({ playing: true, trackingState: this._tracker ? "自动追踪中" : "等待标定目标车" });
    this.drawLoop();
  },

  pauseDecode() {
    this.clearPreviewTimer();
    if (this._videoContext) {
      try { this._videoContext.pause(); } catch (error) { /* best effort */ }
    }
    this.setData({ playing: false });
  },

  seekDecode(event) {
    if (!this.decoder || !this.data.ready) return;
    const seconds = Math.max(0, Math.min(this.data.duration || 0, Number(event.detail.value) || 0));
    this.pauseDecode();
    this.onSelectionCancel();
    this._tracker = null;
    this._lastTrackingResult = null;
    this._lastTrackingUiAt = 0;
    this._lastFrame = null;
    this._firstFrameReady = false;
    this._decodeEnded = false;
    this.clearPreviewTimer();
    this.setData({ previewSettled: false, frameAvailable: false });
    if (this._videoContext) {
      try { this._videoContext.seek(seconds); } catch (error) { /* decoder seek remains authoritative */ }
    }
    this.setData({
      currentTime: seconds,
      currentTimeText: formatTime(seconds),
      hasTarget: false,
      markerVisible: false,
      selecting: false,
      confidenceText: "—",
      confidenceClass: "",
      trackingState: "等待标定目标车",
      trackingText: "已跳转到新画面，请重新框选目标车",
    });
    this.resetDecodePosition(seconds).catch(() => {
      this.setData({ trackingState: "跳转失败", trackingText: "请重新选择视频" });
    });
  },

  async beginSelection() {
    if (!this.data.ready || !this.data.frameAvailable || this.data.selecting) return;
    if (!this._lastFrame) return wx.showToast({ title: "视频画面还在准备，请稍等一下", icon: "none" });
    this.pauseDecode();
    this.onSelectionCancel();
    const token = this._editorToken = (this._editorToken || 0) + 1;
    try { this._selectionFrame = freezeFrame(this._lastFrame); }
    catch (error) { return wx.showToast({ title: error.message || "当前画面暂不可用", icon: "none" }); }
    this.removeSelectionFile(this.data.selectionFramePath);
    await new Promise((resolve) => this.setData({
      selecting: true, captureFrame: true, selectionFramePath: "", selectionFrameReady: false, selectionFrameError: "",
      videoResumeTime: this.data.currentTime, nativeVideoReady: false,
      trackingState: "选择目标车", trackingText: "双指放大并移动静帧，再从车身外侧单指拖框，松手完成选择",
    }, resolve));
    try {
      if (!await this.queryStage()) throw new Error("选车区域尚未准备好，请返回后重试");
      const filePath = await this.exportSelectionFrame(this._selectionFrame);
      if (token !== this._editorToken || !this.data.selecting) return this.removeSelectionFile(filePath);
      this.setData({ selectionFramePath: filePath, selectionFrameReady: true, captureFrame: false });
    } catch (error) {
      if (token !== this._editorToken) return;
      this.setData({ captureFrame: false, selectionFrameError: error.message || "无法生成选车画面，请返回换一帧重试" });
    }
  },

  exportSelectionFrame(frame) {
    return new Promise((resolve, reject) => {
      wx.createSelectorQuery().in(this).select("#frame-capture").fields({ node: true, size: true }).exec((result) => {
        try {
          const canvas = result && result[0] && result[0].node;
          if (!canvas) throw new Error("选车画布尚未准备好，请返回后重试");
          const size = paintSelectionFrame(canvas, frame);
          wx.canvasToTempFilePath({ canvas, ...size, destWidth: size.width, destHeight: size.height, fileType: "png",
            success: (file) => {
              // Verify the exported file directly: some WebViews omit image load events.
              wx.getImageInfo({ src: file.tempFilePath,
                success: (info) => {
                  if (info.width > 0 && info.height > 0) resolve(file.tempFilePath);
                  else { this.removeSelectionFile(file.tempFilePath); reject(new Error("选车静帧尺寸无效，请重试")); }
                },
                fail: () => { this.removeSelectionFile(file.tempFilePath); reject(new Error("选车静帧无法读取，请返回换一帧重试")); },
              });
            }, fail: () => reject(new Error("无法生成选车静帧，请返回换一帧重试")),
          }, this);
        } catch (error) { reject(error); }
      });
    });
  },

  onSelectionImageLoaded() {
    if (this.data.selecting && this.data.selectionFramePath) this.setData({ selectionFrameReady: true });
  },

  onSelectionImageError() {
    this.setData({ selectionFrameReady: false, selectionFrameError: "静帧显示失败，请返回后重新选车" });
  },

  removeSelectionFile(filePath) {
    if (!filePath || typeof wx.getFileSystemManager !== "function") return;
    try { wx.getFileSystemManager().unlink({ filePath, fail() {} }); } catch (error) { /* temporary file cleanup only */ }
  },

  cancelSelection() {
    this.onSelectionCancel();
    this.exitSelectionEditor();
    this.setData({ trackingState: this._tracker ? "目标已选择" : "等待标定目标车", trackingText: "暂停后点击“放大选车”，在独立静帧中放大并框选" });
  },

  exitSelectionEditor() {
    this._editorToken = (this._editorToken || 0) + 1;
    this._returningFromSelection = true;
    this._selectionFrame = null;
    this.setData({ selecting: false, captureFrame: false, selectionFrameReady: false, nativeVideoReady: false, previewSettled: false });
    this.resetZoom();
  },

  selectionPoint(touch) {
    if (!touch || !this._stageRect) return null;
    const local = this.touchPosition(touch);
    if (!local) return null;
    const centerX = this.data.stageWidth / 2;
    const centerY = this.data.stageHeight / 2;
    const x = (local.x - centerX - this.data.zoomPanX) / this.data.zoomScale + centerX;
    const y = (local.y - centerY - this.data.zoomPanY) / this.data.zoomScale + centerY;
    return { x: Math.max(0, Math.min(1, x / this.data.stageWidth)), y: Math.max(0, Math.min(1, y / this.data.stageHeight)) };
  },

  touchPosition(touch) {
    if (!touch || !this._stageRect) return null;
    const scrollTop = this._scrollTop || 0;
    const top = this._stageRect.top - (scrollTop - (this._stageScrollTop || 0));
    const x = touch.clientX != null ? Number(touch.clientX) - this._stageRect.left
      : touch.pageX != null ? Number(touch.pageX) - this._stageRect.left : Number(touch.x);
    const y = touch.clientY != null ? Number(touch.clientY) - top
      : touch.pageY != null ? Number(touch.pageY) - scrollTop - top : Number(touch.y);
    return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
  },

  pinchMetrics(touches) {
    const a = this.touchPosition(touches && touches[0]);
    const b = this.touchPosition(touches && touches[1]);
    if (!a || !b) return null;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    return { distance: Math.max(1, Math.sqrt(dx * dx + dy * dy)), midpoint: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
  },

  beginPinch(touches) {
    const metrics = this.pinchMetrics(touches);
    if (!metrics) return;
    this._gestureMode = "pinch";
    this._selectionStart = null;
    this._selectionCurrent = null;
    this._pinchStart = {
      ...metrics,
      scale: this.data.zoomScale,
      panX: this.data.zoomPanX,
      panY: this.data.zoomPanY,
    };
    this.setData({ selectionLeft: 0, selectionTop: 0, selectionWidth: 0, selectionHeight: 0 });
  },

  updatePinch(touches) {
    const metrics = this.pinchMetrics(touches);
    if (!metrics) return;
    if (!this._pinchStart) return this.beginPinch(touches);
    const pinch = this._pinchStart;
    const scale = Math.max(1, Math.min(6, pinch.scale * metrics.distance / pinch.distance));
    const ratio = scale / pinch.scale;
    const centerX = this.data.stageWidth / 2;
    const centerY = this.data.stageHeight / 2;
    const panX = metrics.midpoint.x - centerX - (pinch.midpoint.x - centerX - pinch.panX) * ratio;
    const panY = metrics.midpoint.y - centerY - (pinch.midpoint.y - centerY - pinch.panY) * ratio;
    this.setZoom(scale, panX, panY);
  },

  setZoom(scale, panX, panY) {
    const nextScale = Math.max(1, Math.min(6, Number(scale) || 1));
    const maxPanX = (nextScale - 1) * this.data.stageWidth / 2;
    const maxPanY = (nextScale - 1) * this.data.stageHeight / 2;
    const nextPanX = Math.max(-maxPanX, Math.min(maxPanX, Number(panX) || 0));
    const nextPanY = Math.max(-maxPanY, Math.min(maxPanY, Number(panY) || 0));
    const viewport = { ...this.data, zoomScale: nextScale, zoomPanX: nextPanX, zoomPanY: nextPanY };
    this.setData({
      zoomScale: nextScale, zoomPanX: nextPanX, zoomPanY: nextPanY, zoomText: `${nextScale.toFixed(1)}×`,
      ...(this._lastTrackingResult ? this.projectBox(this._lastTrackingResult, "marker", viewport) : {}),
    });
    if (this._selectionStart && this._selectionCurrent) this.updateSelectionBox(this._selectionCurrent);
  },

  // Keep the touch surface fixed; project source coordinates into the viewport.
  projectBox(box, prefix, viewport = this.data) {
    const { stageWidth, stageHeight, zoomScale, zoomPanX, zoomPanY } = viewport;
    return {
      [prefix + "Left"]: (box.x - box.width / 2 - 0.5) * stageWidth * zoomScale + stageWidth / 2 + zoomPanX,
      [prefix + "Top"]: (box.y - box.height / 2 - 0.5) * stageHeight * zoomScale + stageHeight / 2 + zoomPanY,
      [prefix + "Width"]: box.width * stageWidth * zoomScale,
      [prefix + "Height"]: box.height * stageHeight * zoomScale,
    };
  },

  zoomIn() {
    const scale = Math.min(6, this.data.zoomScale + 0.5);
    const ratio = scale / this.data.zoomScale;
    this.setZoom(scale, this.data.zoomPanX * ratio, this.data.zoomPanY * ratio);
  },

  zoomOut() {
    const scale = Math.max(1, this.data.zoomScale - 0.5);
    const ratio = scale / this.data.zoomScale;
    this.setZoom(scale, this.data.zoomPanX * ratio, this.data.zoomPanY * ratio);
  },

  resetZoom() {
    this.setZoom(1, 0, 0);
  },

  onSelectionStart(event) {
    if (!this.data.ready || !this.data.selecting || !this.data.selectionFrameReady || this.data.playing) return;
    const touches = event.touches || [];
    if (touches.length >= 2) return this.beginPinch(touches);
    // After a pinch, wait until every finger lifts before accepting a new drag.
    if (this._gestureMode === "pinch") return;
    const point = this.selectionPoint(touches[0]);
    if (!point) return;
    this._gestureMode = "select";
    this._selectionStart = point;
    this._selectionCurrent = point;
    this.updateSelectionBox(point);
  },

  onSelectionMove(event) {
    if (!this.data.selecting || !this.data.selectionFrameReady || this.data.playing) return;
    const touches = event.touches || [];
    if (touches.length >= 2) {
      if (this._gestureMode !== "pinch") this.beginPinch(touches);
      else this.updatePinch(touches);
      return;
    }
    if (this._gestureMode === "pinch") return;
    if (this._gestureMode !== "select" || !this._selectionStart) return;
    const point = this.selectionPoint(touches[0]);
    if (!point) return;
    this._selectionCurrent = point;
    this.updateSelectionBox(point);
  },

  onSelectionEnd(event) {
    const touches = event.touches || [];
    if (this._gestureMode === "pinch") {
      if (!touches.length) {
        this._gestureMode = null;
        this._pinchStart = null;
      }
      return;
    }
    if (this._gestureMode !== "select" || !this._selectionStart) return;
    const start = this._selectionStart;
    const point = this.selectionPoint(event.changedTouches && event.changedTouches[0]) || this._selectionCurrent;
    if (!point) return this.onSelectionCancel();
    const width = Math.abs(point.x - start.x);
    const height = Math.abs(point.y - start.y);
    this._gestureMode = null;
    this._selectionStart = null;
    this._selectionCurrent = null;
    if (width < 0.001 || height < 0.001 || width * this.data.stageWidth * this.data.zoomScale < 4 || height * this.data.stageHeight * this.data.zoomScale < 4) {
      this.setData({ selectionLeft: 0, selectionTop: 0, selectionWidth: 0, selectionHeight: 0 });
      return wx.showToast({ title: "请先放大，再拖框包住车身", icon: "none" });
    }
    this._selectionStart = start;
    this.updateSelectionBox(point);
    this._selectionStart = null;
    const box = { x: (point.x + start.x) / 2, y: (point.y + start.y) / 2, width, height };
    const frame = this._selectionFrame || this._lastFrame;
    if (!frame) {
      this.onSelectionCancel();
      return wx.showToast({ title: "请等待当前画面解码完成", icon: "none" });
    }
    const tracker = new RobustLocalTracker();
    const result = tracker.initialize(frame, box);
    if (!result) {
      this.onSelectionCancel();
      return wx.showToast({ title: "此画面无法标定，请换一帧重试", icon: "none" });
    }
    this._tracker = tracker;
    this._lastTrackingUiAt = 0;
    this._selectionStart = null;
    this._selectionCurrent = null;
    this.exitSelectionEditor();
    this.setData({ selecting: false, hasTarget: true, trackingState: "目标已选择", trackingText: "点击播放，算法将逐帧追踪并在遮挡后搜索恢复", selectionLeft: 0, selectionTop: 0, selectionWidth: 0, selectionHeight: 0 }, () => {
      this.updateTrackingUi(result, this.data.currentTime);
      if (this.data.playing) this.drawLoop();
    });
  },

  onSelectionCancel() {
    this._gestureMode = null;
    this._pinchStart = null;
    this._selectionStart = null;
    this._selectionCurrent = null;
    this.setData({ selectionLeft: 0, selectionTop: 0, selectionWidth: 0, selectionHeight: 0 });
  },

  updateSelectionBox(point) {
    const start = this._selectionStart;
    if (!start) return;
    this.setData(this.projectBox({ x: (start.x + point.x) / 2, y: (start.y + point.y) / 2, width: Math.abs(point.x - start.x), height: Math.abs(point.y - start.y) }, "selection"));
  },

  restart() {
    if (!this.data.videoPath) return;
    this.onSelectionCancel();
    this._tracker = null;
    this.stopDecoder();
    this._firstFrameReady = false;
    this._lastPtsRaw = null;
    this._ptsScale = null;
    this.initDecoder();
    this.setData({ hasTarget: false, markerVisible: false, playing: false, trackingState: "等待标定目标车", trackingText: "暂停在目标清晰可见的画面，拖动框选一次即可开始自动追踪", confidenceText: "—", confidenceClass: "", selecting: false });
  },
});
