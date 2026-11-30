(() => {
  "use strict";

  const users = window.Mini4wdKit.users;
  const store = window.Mini4wdKit.roadbooks;
  const $ = (id) => document.getElementById(id);
  const upload = $("roadbookUpload");
  const projectPanel = $("roadbookProject");
  const fileInput = $("roadbookFileInput");
  const image = $("roadbookImage");
  const canvas = $("roadbookCanvas");
  const canvasInner = $("roadbookCanvasInner");
  const overlay = $("roadbookOverlay");
  const views = [...document.querySelectorAll(".roadbook-view-tab")];
  let project = null;
  let objectUrl = null;
  let zoom = 1;
  let routeView = "track";
  let selectedSegmentId = "";
  let requestVersion = 0;
  let configured = false;

  function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
  }

  function id() {
    return crypto.randomUUID ? crypto.randomUUID() : `roadbook-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }

  function toast(message) {
    const region = $("toastRegion");
    region.innerHTML = `<div class="toast">${esc(message)}</div>`;
    window.setTimeout(() => { region.innerHTML = ""; }, 3000);
  }

  function setStatus(message, kind = "info") {
    const el = $("roadbookProjectStatus");
    el.className = `roadbook-project-status is-${kind}`;
    el.innerHTML = `<i></i>${esc(message)}`;
  }

  function setBusy(busy, label = "正在识别赛道结构与难点…") {
    const button = $("roadbookAnalyzeButton");
    button.disabled = busy || !project || !configured;
    button.innerHTML = busy ? `<span class="roadbook-spinner"></span>${esc(label)}` : `<span class="roadbook-analyze-icon">✳</span>${project?.analysis ? "重新识别并规划" : "识别并分析"}`;
    if (busy) setStatus("AI 分析中", "busy");
  }

  function formatUpdated(value) {
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(date) : "刚刚";
  }

  async function checkService() {
    const badge = $("roadbookAIService");
    try {
      const response = await fetch("/api/roadbook/status", { cache: "no-store" });
      const status = await response.json();
      configured = status.configured === true;
      badge.className = `roadbook-service-badge ${configured ? "is-ready" : "is-offline"}`;
      badge.innerHTML = `<i></i>${configured ? `${esc(status.model)} · 已连接` : "AI 服务未配置"}`;
      $("roadbookLocalSetup").hidden = status.hosted === true;
      $("roadbookHostedSetup").hidden = status.hosted !== true;
      $("roadbookSetupHelp").hidden = configured;
      if (project) $("roadbookAnalyzeButton").disabled = !configured;
    } catch {
      configured = false;
      badge.className = "roadbook-service-badge is-offline";
      badge.innerHTML = "<i></i>AI 服务未连接";
      $("roadbookSetupHelp").hidden = false;
      if (project) $("roadbookAnalyzeButton").disabled = true;
    }
  }

  function switchPanel(hasProject) {
    upload.hidden = hasProject;
    projectPanel.hidden = !hasProject;
    $("roadbookExportButton").disabled = !hasProject || !project.analysis;
    if (hasProject) {
      $("roadbookAnalyzeButton").disabled = !configured;
      $("roadbookSaveButton").disabled = false;
    }
  }

  function clearObjectUrl() {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = null;
  }

  function resetProject() {
    requestVersion += 1;
    clearObjectUrl();
    project = null;
    zoom = 1;
    routeView = "track";
    selectedSegmentId = "";
    image.removeAttribute("src");
    overlay.replaceChildren();
    $("roadbookCanvasEmpty").hidden = false;
    $("roadbookSummaryEmpty").hidden = false;
    $("roadbookReportContent").hidden = true;
    $("roadbookRoutes").hidden = true;
    $("roadbookCanvas").classList.remove("has-image");
    $("roadbookImageDimensions").textContent = "—";
    $("roadbookZoomLabel").textContent = "100%";
    $("roadbookExportButton").disabled = true;
    $("roadbookProjectStatus").textContent = "已载入图片";
    views.forEach((tab) => { tab.disabled = tab.dataset.routeView !== "track"; tab.classList.toggle("is-active", tab.dataset.routeView === "track"); tab.setAttribute("aria-pressed", String(tab.dataset.routeView === "track")); });
    switchPanel(false);
  }

  async function compressImage(file) {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1900 / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const scratch = document.createElement("canvas");
    scratch.width = width;
    scratch.height = height;
    scratch.getContext("2d", { alpha: false }).drawImage(bitmap, 0, 0, width, height);
    bitmap.close?.();
    const blob = await new Promise((resolve, reject) => scratch.toBlob((result) => result ? resolve(result) : reject(new Error("图片处理失败。")), "image/jpeg", 0.86));
    return { blob, width, height, mimeType: "image/jpeg" };
  }

  async function acceptFile(file) {
    if (!file || !/^image\/(png|jpeg|webp)$/.test(file.type)) {
      toast("请选择 PNG、JPG 或 WebP 格式的赛道图片。");
      return;
    }
    if (file.size > 18 * 1024 * 1024) {
      toast("原图超过 18 MB，请先压缩后上传。");
      return;
    }
    resetProject();
    const version = requestVersion;
    try {
      const compressed = await compressImage(file);
      if (version !== requestVersion) return;
      project = {
        id: id(), name: file.name.replace(/\.[^.]+$/, "").slice(0, 80) || "新建赛道路书",
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
        imageBlob: compressed.blob, mimeType: compressed.mimeType, width: compressed.width, height: compressed.height,
        userNote: "", analysis: null, model: "", routeView: "track", version: 1,
      };
      $("roadbookName").value = project.name;
      $("roadbookUserNote").value = "";
      $("roadbookImageDimensions").textContent = `${compressed.width} × ${compressed.height}`;
      objectUrl = URL.createObjectURL(compressed.blob);
      image.src = objectUrl;
      $("roadbookCanvasEmpty").hidden = true;
      canvas.classList.add("has-image");
      setStatus("图片已压缩并载入", "ready");
      switchPanel(true);
      resizeCanvas();
      await saveProject(false);
    } catch (error) {
      if (version !== requestVersion) return;
      resetProject();
      toast(error.message || "无法读取这张赛道图片。");
    }
  }

  function resizeCanvas() {
    if (!project) return;
    const available = Math.max(260, canvas.clientWidth - 28);
    const baseWidth = Math.min(project.width, available);
    const displayWidth = Math.max(120, Math.round(baseWidth * zoom));
    canvasInner.style.width = `${displayWidth}px`;
    overlay.setAttribute("viewBox", `0 0 ${project.width} ${project.height}`);
    $("roadbookZoomLabel").textContent = `${Math.round(zoom * 100)}%`;
    renderOverlay();
  }

  function svgNode(name, attributes = {}) {
    const element = document.createElementNS("http://www.w3.org/2000/svg", name);
    Object.entries(attributes).forEach(([key, value]) => element.setAttribute(key, value));
    return element;
  }

  function renderOverlay() {
    overlay.replaceChildren();
    if (!project?.analysis || !project.width || !project.height) return;
    const analysis = project.analysis;
    if (routeView !== "track") {
      const route = analysis[routeView];
      const points = (route?.pathPoints || []).filter((point) => finitePoint(point)).map((point) => `${point.x * project.width},${point.y * project.height}`).join(" ");
      if (points) {
        overlay.append(svgNode("polyline", { points, class: `roadbook-route-line ${routeView}`, "vector-effect": "non-scaling-stroke" }));
        (route.pathPoints || []).forEach((point, index) => {
          if (!finitePoint(point) || index % 4 !== 0) return;
          overlay.append(svgNode("circle", { cx: point.x * project.width, cy: point.y * project.height, r: 7, class: `roadbook-route-node ${routeView}`, "vector-effect": "non-scaling-stroke" }));
        });
      }
    }
    (analysis.segments || []).forEach((segment, index) => {
      if (!finitePoint(segment)) return;
      const group = svgNode("g", { class: `roadbook-marker${segment.confidence < 0.65 ? " is-uncertain" : ""}${selectedSegmentId === segment.id ? " is-selected" : ""}`, transform: `translate(${segment.x * project.width} ${segment.y * project.height})`, tabindex: "0", role: "button", "data-segment-id": segment.id, "aria-label": `${segment.id} ${segment.label}` });
      group.append(svgNode("circle", { r: selectedSegmentId === segment.id ? 19 : 15, class: "roadbook-marker-halo", "vector-effect": "non-scaling-stroke" }));
      group.append(svgNode("circle", { r: 11, class: "roadbook-marker-core", "vector-effect": "non-scaling-stroke" }));
      const text = svgNode("text", { "text-anchor": "middle", dy: "0.34em", class: "roadbook-marker-text" });
      text.textContent = String(index + 1);
      group.append(text);
      overlay.append(group);
    });
    appendEndpoint(analysis.start, "S", "start", analysis.start?.evidence);
    appendEndpoint(analysis.finish, "F", "finish", analysis.finish?.evidence);
  }

  function appendEndpoint(point, label, type, evidence = "") {
    if (!finitePoint(point)) return;
    const group = svgNode("g", { class: "roadbook-endpoint " + type, transform: "translate(" + point.x * project.width + " " + point.y * project.height + ")", "aria-label": (type === "start" ? "起点：" : "终点：") + evidence });
    const title = svgNode("title");
    title.textContent = evidence || (type === "start" ? "起点" : "终点");
    group.append(title);
    group.append(svgNode("circle", { r: 13, class: "roadbook-endpoint-ring", "vector-effect": "non-scaling-stroke" }));
    const text = svgNode("text", { "text-anchor": "middle", dy: "0.34em", class: "roadbook-endpoint-label" });
    text.textContent = label;
    group.append(text);
    overlay.append(group);
  }

  function finitePoint(point) {
    return point && point.x !== null && point.x !== undefined && point.y !== null && point.y !== undefined && Number.isFinite(Number(point.x)) && Number.isFinite(Number(point.y)) && Number(point.x) >= 0 && Number(point.x) <= 1 && Number(point.y) >= 0 && Number(point.y) <= 1;
  }

  function normalizedAnalysis(raw) {
    raw = raw && typeof raw === "object" ? raw : {};
    const validTypes = new Set(["straight", "left_turn", "right_turn", "u_turn", "jump", "transition", "unknown"]);
    const segments = (raw.segments || []).map((segment, index) => ({
      id: String(segment.id || `S${String(index + 1).padStart(2, "0")}`),
      type: validTypes.has(segment.type) ? segment.type : "unknown",
      label: String(segment.label || segment.rawName || segment.type || "未命名路段").slice(0, 80),
      rawName: String(segment.rawName || "").slice(0, 80),
      x: coordinate(segment.x), y: coordinate(segment.y), confidence: clamp(segment.confidence),
      laneStart: nullableLane(segment.laneStart), laneEnd: nullableLane(segment.laneEnd),
      relativeLength: clamp(segment.relativeLength), risk: ["low", "medium", "high"].includes(segment.risk) ? segment.risk : "unknown",
      note: String(segment.note || "").slice(0, 240),
    }));
    const ids = new Set(segments.map((segment) => segment.id));
    const cleanRoute = (route = {}) => ({
      summary: String(route.summary || "").slice(0, 300), risk: ["low", "medium", "high"].includes(route.risk) ? route.risk : "medium",
      pathPoints: Array.isArray(route.pathPoints) ? route.pathPoints.filter(finitePoint).slice(0, 120).map((point) => ({ x: clamp(point.x), y: clamp(point.y) })) : [],
      segments: Array.isArray(route.segments) ? route.segments.filter((item) => ids.has(item.segmentId) && item.lane >= 1 && item.lane <= 5).map((item) => ({ ...item, reason: String(item.reason || "").slice(0, 240) })) : [],
    });
    return {
      ...raw,
      start: { x: coordinate(raw.start?.x), y: coordinate(raw.start?.y), confidence: clamp(raw.start?.confidence), evidence: String(raw.start?.evidence || "") },
      finish: { x: coordinate(raw.finish?.x), y: coordinate(raw.finish?.y), confidence: clamp(raw.finish?.confidence), evidence: String(raw.finish?.evidence || "") },
      directionEvidence: String(raw.directionEvidence || "方向依据待确认").slice(0, 240),
      laneOrder: Array.isArray(raw.laneOrder) ? raw.laneOrder.slice(0, 5).map((item) => String(item).slice(0, 60)) : [],
      segments,
      dangerousSegmentIds: (raw.dangerousSegmentIds || []).filter((item) => ids.has(item)).slice(0, 3),
      cutInSegmentIds: (raw.cutInSegmentIds || []).filter((item) => ids.has(item)),
      uncertainAreas: (raw.uncertainAreas || []).filter((item) => ids.has(item.segmentId)),
      defensive: cleanRoute(raw.defensive), aggressive: cleanRoute(raw.aggressive),
    };
  }

  function clamp(value) {
    const number = Number(value);
    return Number.isFinite(number) ? Math.min(1, Math.max(0, number)) : 0;
  }

  function coordinate(value) {
    if (value === null || value === undefined || value === "") return null;
    const number = Number(value);
    return Number.isFinite(number) ? Math.min(1, Math.max(0, number)) : null;
  }

  function nullableLane(value) {
    if (value === null || value === undefined || value === "") return null;
    const number = Number(value);
    return Number.isInteger(number) && number >= 1 && number <= 5 ? number : null;
  }

  function recomputeSummary() {
    if (!project?.analysis) return;
    const segments = project.analysis.segments;
    const count = (type) => segments.filter((segment) => segment.type === type).length;
    const longest = segments.find((segment) => segment.id === project.analysis.longestStraightSegmentId);
    const stats = [
      ["左弯", count("left_turn"), "turn-left"], ["右弯", count("right_turn"), "turn-right"],
      ["U 形弯", count("u_turn"), "turn-u"], ["起跳", count("jump"), "jump"],
      ["最长直线", longest ? longest.label : "未识别", "straight"],
    ];
    const focusTypes = { "turn-left": "left_turn", "turn-right": "right_turn", "turn-u": "u_turn", jump: "jump" };
    $("roadbookStats").innerHTML = stats.map(([label, value, type]) => {
      const focus = type === "straight" ? longest : segments.find((segment) => segment.type === focusTypes[type]);
      const detail = label === "最长直线" ? `<small>${longest ? `${Math.round(longest.relativeLength * 100)}% 相对长度` : "无可用比例尺"}</small>` : "<small>处</small>";
      return `<button class="roadbook-stat-card ${type}" type="button" ${focus ? `data-focus-segment="${esc(focus.id)}"` : "disabled"}><span>${label}</span><b>${typeof value === "number" ? value : esc(value)}</b>${detail}</button>`;
    }).join("");
  }

  function renderFindings(container, ids, emptyText, className) {
    if (!ids.length) return `<div class="roadbook-list-empty">${esc(emptyText)}</div>`;
    return ids.map((segmentId) => {
      const segment = project.analysis.segments.find((item) => item.id === segmentId);
      if (!segment) return "";
      return `<button class="${className}" type="button" data-focus-segment="${esc(segment.id)}"><span class="roadbook-finding-id">${esc(segment.id)}</span><span><b>${esc(segment.label)}</b><small>${esc(segment.note || segment.type.replaceAll("_", " "))}</small></span><i>↗</i></button>`;
    }).join("");
  }

  function renderSegments() {
    const types = [["straight", "直线"], ["left_turn", "左弯"], ["right_turn", "右弯"], ["u_turn", "U 形弯"], ["jump", "起跳"], ["transition", "变道/过渡"], ["unknown", "待确认"]];
    $("roadbookSegmentEditorList").innerHTML = project.analysis.segments.map((segment, index) => `<article class="roadbook-segment-editor${selectedSegmentId === segment.id ? " is-selected" : ""}" data-editor-segment="${esc(segment.id)}">
      <button class="roadbook-segment-index" type="button" data-focus-segment="${esc(segment.id)}">${String(index + 1).padStart(2, "0")}</button>
      <div class="roadbook-segment-fields"><div class="roadbook-segment-top"><input type="text" maxlength="80" value="${esc(segment.label)}" data-segment-field="label" aria-label="${esc(segment.id)} 难点名称"/><span class="roadbook-confidence-tag ${segment.confidence < 0.65 ? "is-low" : ""}">${Math.round(segment.confidence * 100)}%</span><button type="button" class="roadbook-remove-segment" data-remove-segment="${esc(segment.id)}" title="移除识别错误的分段" aria-label="移除 ${esc(segment.id)}">×</button></div>
      <div class="roadbook-segment-bottom"><select data-segment-field="type" aria-label="${esc(segment.id)} 类型">${types.map(([value, label]) => `<option value="${value}" ${segment.type === value ? "selected" : ""}>${label}</option>`).join("")}</select><span>原文：${esc(segment.rawName || "未标注")}</span></div></div>
    </article>`).join("") || `<div class="roadbook-list-empty">AI 未能识别明确路段，请检查图片是否完整清晰。</div>`;
  }

  function routeSegments(routeName) {
    const route = project.analysis[routeName];
    const actionLabels = { hold: "保持", change: "换道", prepare: "提前准备", caution: "谨慎通过" };
    return route.segments.map((item) => {
      const source = project.analysis.segments.find((segment) => segment.id === item.segmentId);
      return `<button class="roadbook-route-segment" type="button" data-route-segment="${esc(item.segmentId)}" data-route-view="${routeName}"><span class="route-segment-id">${esc(item.segmentId)}</span><span class="route-lane-badge">${item.lane} 道</span><span class="route-action ${esc(item.action)}">${actionLabels[item.action] || esc(item.action)}</span><span class="route-segment-copy"><b>${esc(source?.label || "赛道路段")}</b><small>${esc(item.reason)}</small></span><span class="route-risk-dot ${esc(item.risk)}"></span></button>`;
    }).join("") || `<div class="roadbook-list-empty">暂无可用分段建议。检查识别结果后重新规划路线。</div>`;
  }

  function renderAnalysis() {
    const analysis = project?.analysis;
    if (!analysis) return;
    recomputeSummary();
    const confidenceValues = [analysis.start.confidence, analysis.finish.confidence, ...analysis.segments.map((segment) => segment.confidence)];
    const average = confidenceValues.length ? confidenceValues.reduce((sum, value) => sum + value, 0) / confidenceValues.length : 0;
    $("roadbookOverallConfidence").textContent = `整体识别 ${Math.round(average * 100)}%`;
    $("roadbookOverallConfidence").className = `roadbook-confidence ${average < 0.65 ? "is-low" : ""}`;
    $("roadbookStartEvidence").textContent = analysis.start.evidence || "起点依据待确认";
    $("roadbookFinishEvidence").textContent = analysis.finish.evidence || "终点依据待确认";
    $("roadbookLaneOrder").textContent = analysis.laneOrder.length ? analysis.laneOrder.join("　›　") : "道序待确认";
    $("roadbookDirectionEvidence").textContent = analysis.directionEvidence;
    $("roadbookReportContent").hidden = false;
    $("roadbookSummaryEmpty").hidden = true;
    $("roadbookRiskList").innerHTML = renderFindings("roadbookRiskList", analysis.dangerousSegmentIds || [], "暂无明确高风险段。", "roadbook-finding-row risk");
    $("roadbookCutList").innerHTML = renderFindings("roadbookCutList", analysis.cutInSegmentIds || [], "暂无明显插弯关注区。", "roadbook-finding-row cut");
    $("roadbookCutInCount").textContent = `${(analysis.cutInSegmentIds || []).length} 处`;
    const uncertainIds = [...new Set((analysis.uncertainAreas || []).map((area) => area.segmentId))];
    $("roadbookUncertaintyList").innerHTML = renderFindings("roadbookUncertaintyList", uncertainIds, "赛道结构识别置信度良好。", "roadbook-finding-row uncertain");
    $("roadbookUncertaintyCount").textContent = `${uncertainIds.length} 处`;
    renderSegments();
    ["defensive", "aggressive"].forEach((name) => {
      const route = analysis[name];
      const prefix = name === "defensive" ? "roadbookDefensive" : "roadbookAggressive";
      $(`${prefix}Risk`).textContent = ({ low: "低风险", medium: "中风险", high: "高风险" })[route.risk] || "待评估";
      $(`${prefix}Risk`).className = `roadbook-risk-pill ${route.risk}`;
      $(`${prefix}Summary`).textContent = route.summary;
      $(`${prefix}Segments`).innerHTML = routeSegments(name);
    });
    $("roadbookRoutes").hidden = false;
    views.forEach((tab) => { tab.disabled = false; });
    switchRouteView(routeView);
    renderOverlay();
  }

  function switchRouteView(view) {
    routeView = view;
    views.forEach((tab) => {
      const active = tab.dataset.routeView === view;
      tab.classList.toggle("is-active", active);
      tab.setAttribute("aria-pressed", String(active));
    });
    renderOverlay();
  }

  function focusSegment(segmentId, view = null) {
    selectedSegmentId = segmentId;
    if (view) switchRouteView(view);
    renderOverlay();
    renderSegments();
    const editor = document.querySelector(`[data-editor-segment="${CSS.escape(segmentId)}"]`);
    if (editor) {
      editor.scrollIntoView({ behavior: "smooth", block: "nearest" });
      editor.classList.add("flash-focus");
      window.setTimeout(() => editor.classList.remove("flash-focus"), 1000);
    }
  }

  async function fileToBase64(blob) {
    const buffer = await blob.arrayBuffer();
    let binary = "";
    const bytes = new Uint8Array(buffer);
    const chunk = 0x8000;
    for (let offset = 0; offset < bytes.length; offset += chunk) binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk));
    return btoa(binary);
  }

  async function analyze() {
    if (!project) return;
    const version = ++requestVersion;
    const requestUser = users.current().id;
    const sourceProject = project;
    const sourceNote = $("roadbookUserNote").value;
    setBusy(true);
    try {
      const imageBase64 = await fileToBase64(sourceProject.imageBlob);
      if (version !== requestVersion || users.current().id !== requestUser || project !== sourceProject) return;
      const response = await fetch("/api/roadbook/analyze", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mimeType: sourceProject.mimeType, imageBase64, note: sourceNote, corrections: sourceProject.corrections || [] }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || `AI 服务返回 ${response.status}`);
      if (version !== requestVersion || users.current().id !== requestUser || !project) return;
      project.analysis = normalizedAnalysis(payload.analysis);
      project.model = payload.model || "Gemini Flash-Lite";
      project.usage = payload.usage || {};
      project.userNote = $("roadbookUserNote").value;
      project.updatedAt = new Date().toISOString();
      routeView = "track";
      selectedSegmentId = "";
      setBusy(false);
      setStatus(`识别完成 · ${project.model}`, "ready");
      renderAnalysis();
      await saveProject(false);
      toast("赛道分析与双路线方案已生成，请检查低置信度区域。");
    } catch (error) {
      if (version !== requestVersion) return;
      setBusy(false);
      setStatus("分析未完成", "error");
      toast(error instanceof TypeError ? "无法连接本地 AI 服务。请用本地 Node 服务打开页面并配置 GEMINI_API_KEY。" : error.message || "赛道分析失败。");
    }
  }

  async function saveProject(notify = true) {
    if (!project) return;
    project.name = $("roadbookName").value.trim() || "未命名路书";
    project.userNote = $("roadbookUserNote").value;
    project.routeView = routeView;
    project.updatedAt = new Date().toISOString();
    try {
      await store.put(users.current().id, project);
      await renderLibrary();
      if (notify) toast("路书已保存在当前用户的本地资料库。");
      return true;
    } catch (error) {
      toast(`保存失败：${error.message || "本地存储空间不足"}`);
      return false;
    }
  }

  async function renderLibrary() {
    const rows = await store.list(users.current().id).catch(() => []);
    $("roadbookLibraryCount").textContent = `${rows.length} 项`;
    $("roadbookLibraryList").innerHTML = rows.length ? rows.map((row) => `<article class="roadbook-library-item"><button type="button" class="roadbook-library-open" data-open-roadbook="${esc(row.id)}"><span class="roadbook-library-thumb">${row.analysis ? "TRACK / AI" : "TRACK / DRAFT"}</span><span class="roadbook-library-title"><b>${esc(row.name || "未命名路书")}</b><small>${row.analysis ? `${row.analysis.segments.length} 个识别分段 · ` : "尚未分析 · "}${formatUpdated(row.updatedAt)}</small></span><span class="roadbook-library-model">${esc(row.model || "本地草稿")}</span></button><button type="button" class="roadbook-library-delete" data-delete-roadbook="${esc(row.id)}" title="删除路书">×</button></article>`).join("") : `<div class="roadbook-library-empty">分析并保存的路书会出现在这里。</div>`;
  }

  async function openSaved(idValue) {
    const row = await store.get(users.current().id, idValue);
    if (!row) return toast("这份路书已不存在。");
    resetProject();
    project = row;
    $("roadbookName").value = row.name || "";
    $("roadbookUserNote").value = row.userNote || "";
    objectUrl = URL.createObjectURL(row.imageBlob);
    image.src = objectUrl;
    $("roadbookCanvasEmpty").hidden = true;
    canvas.classList.add("has-image");
    $("roadbookImageDimensions").textContent = `${row.width} × ${row.height}`;
    routeView = row.routeView || "track";
    switchPanel(true);
    resizeCanvas();
    if (row.analysis) {
      project.analysis = normalizedAnalysis(row.analysis);
      renderAnalysis();
      setStatus(`已载入已保存路书 · ${row.model || "本地分析"}`, "ready");
    } else {
      setStatus("草稿 · 尚未分析", "info");
      $("roadbookSummaryEmpty").hidden = false;
      $("roadbookReportContent").hidden = true;
      $("roadbookRoutes").hidden = true;
    }
    $("roadbookExportButton").disabled = !row.analysis;
    canvas.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function updateSegment(segmentId, field, value) {
    const segment = project?.analysis?.segments.find((item) => item.id === segmentId);
    if (!segment) return;
    if (field === "label") {
      segment.rawName ||= segment.label;
      segment.label = value.slice(0, 80);
    } else if (field === "type") segment.type = value;
    project.corrections ||= [];
    project.corrections = project.corrections.filter((item) => item.segmentId !== segmentId);
    project.corrections.push({ segmentId, [field]: value, correctedAt: new Date().toISOString() });
    recomputeSummary();
    renderOverlay();
    saveProject(false);
  }

  function removeSegment(segmentId) {
    if (!project?.analysis) return;
    project.analysis.segments = project.analysis.segments.filter((segment) => segment.id !== segmentId);
    project.analysis.dangerousSegmentIds = project.analysis.dangerousSegmentIds.filter((idValue) => idValue !== segmentId);
    project.analysis.cutInSegmentIds = project.analysis.cutInSegmentIds.filter((idValue) => idValue !== segmentId);
    project.analysis.uncertainAreas = project.analysis.uncertainAreas.filter((item) => item.segmentId !== segmentId);
    project.analysis.defensive.segments = project.analysis.defensive.segments.filter((item) => item.segmentId !== segmentId);
    project.analysis.aggressive.segments = project.analysis.aggressive.segments.filter((item) => item.segmentId !== segmentId);
    if (project.analysis.longestStraightSegmentId === segmentId) project.analysis.longestStraightSegmentId = "";
    project.corrections ||= [];
    project.corrections.push({ segmentId, removed: true, correctedAt: new Date().toISOString() });
    renderAnalysis();
    saveProject(false);
  }

  function downloadReport() {
    if (!project?.analysis) return;
    const report = {
      format: "mini4wd-kit/roadbook", version: 1, name: project.name, createdAt: project.createdAt, updatedAt: project.updatedAt,
      dimensions: { width: project.width, height: project.height }, model: project.model, usage: project.usage,
      userNote: project.userNote, analysis: project.analysis, corrections: project.corrections || [],
    };
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `${(project.name || "roadbook").replace(/[\\/:*?"<>|]/g, "-")}.json`;
    link.click();
    URL.revokeObjectURL(link.href);
  }

  $("roadbookChooseButton").addEventListener("click", () => fileInput.click());
  upload.addEventListener("click", (event) => { if (!event.target.closest("button")) fileInput.click(); });
  fileInput.addEventListener("change", () => { acceptFile(fileInput.files?.[0]); fileInput.value = ""; });
  ["dragenter", "dragover"].forEach((type) => upload.addEventListener(type, (event) => { event.preventDefault(); upload.classList.add("is-dragging"); }));
  ["dragleave", "drop"].forEach((type) => upload.addEventListener(type, (event) => { event.preventDefault(); upload.classList.remove("is-dragging"); }));
  upload.addEventListener("drop", (event) => acceptFile(event.dataTransfer?.files?.[0]));
  document.addEventListener("paste", (event) => {
    const panel = $("roadbookPanel");
    if (!panel.classList.contains("is-active") || project) return;
    const item = [...(event.clipboardData?.items || [])].find((entry) => entry.type.startsWith("image/"));
    if (item) acceptFile(item.getAsFile());
  });
  $("roadbookNewButton").addEventListener("click", () => { resetProject(); fileInput.click(); });
  $("roadbookAnalyzeButton").addEventListener("click", analyze);
  $("roadbookSaveButton").addEventListener("click", () => saveProject(true));
  $("roadbookExportButton").addEventListener("click", downloadReport);
  $("roadbookName").addEventListener("change", () => saveProject(false));
  $("roadbookUserNote").addEventListener("change", () => saveProject(false));
  $("roadbookZoomIn").addEventListener("click", () => { zoom = Math.min(2.5, zoom + 0.15); resizeCanvas(); });
  $("roadbookZoomOut").addEventListener("click", () => { zoom = Math.max(0.5, zoom - 0.15); resizeCanvas(); });
  $("roadbookFit").addEventListener("click", () => { zoom = 1; resizeCanvas(); });
  views.forEach((tab) => tab.addEventListener("click", () => switchRouteView(tab.dataset.routeView)));
  overlay.addEventListener("click", (event) => { const marker = event.target.closest("[data-segment-id]"); if (marker) focusSegment(marker.dataset.segmentId); });
  overlay.addEventListener("keydown", (event) => { if (event.key !== "Enter" && event.key !== " ") return; const marker = event.target.closest("[data-segment-id]"); if (marker) { event.preventDefault(); focusSegment(marker.dataset.segmentId); } });
  $("roadbookSegmentEditorList").addEventListener("click", (event) => {
    const remove = event.target.closest("[data-remove-segment]");
    if (remove) { removeSegment(remove.dataset.removeSegment); return; }
    const focus = event.target.closest("[data-focus-segment]");
    if (focus) focusSegment(focus.dataset.focusSegment);
  });
  $("roadbookSegmentEditorList").addEventListener("change", (event) => {
    const input = event.target.closest("[data-segment-field]");
    if (!input) return;
    const segmentId = input.closest("[data-editor-segment]")?.dataset.editorSegment;
    updateSegment(segmentId, input.dataset.segmentField, input.value);
    setStatus("有人工修正 · 建议重新规划路线", "edited");
  });
  ["roadbookRiskList", "roadbookCutList", "roadbookUncertaintyList", "roadbookStats"].forEach((containerId) => $(containerId).addEventListener("click", (event) => {
    const button = event.target.closest("[data-focus-segment]");
    if (button) focusSegment(button.dataset.focusSegment);
  }));
  $("roadbookDefensiveSegments").addEventListener("click", (event) => { const button = event.target.closest("[data-route-segment]"); if (button) focusSegment(button.dataset.routeSegment, "defensive"); });
  $("roadbookAggressiveSegments").addEventListener("click", (event) => { const button = event.target.closest("[data-route-segment]"); if (button) focusSegment(button.dataset.routeSegment, "aggressive"); });
  $("roadbookLibraryList").addEventListener("click", async (event) => {
    const open = event.target.closest("[data-open-roadbook]");
    const remove = event.target.closest("[data-delete-roadbook]");
    if (open) await openSaved(open.dataset.openRoadbook);
    if (remove) {
      await store.remove(users.current().id, remove.dataset.deleteRoadbook);
      if (project?.id === remove.dataset.deleteRoadbook) resetProject();
      await renderLibrary();
      toast("路书已从当前用户的本地资料库删除。");
    }
  });
  window.addEventListener("resize", resizeCanvas);
  users.subscribe(async ({ activeChanged }) => {
    if (!activeChanged) return;
    resetProject();
    await renderLibrary();
  });

  checkService();
  renderLibrary();
})();
