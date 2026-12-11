(() => {
  "use strict";

  const users = window.Mini4wdKit.users;
  const DEFAULT_CLEAN_INTERVAL = 10;
  const DEMO_CALIBRATION_SERIES = [
    ["2025-10-03", -1700, -1580, -0.07], ["2025-11-02", -1150, -1280, -0.05],
    ["2025-12-06", -800, -980, -0.04], ["2026-01-10", -500, -780, -0.03],
    ["2026-02-13", -850, -1030, -0.02], ["2026-03-18", -100, -530, -0.03],
    ["2026-04-20", 250, -180, 0], ["2026-05-24", -300, -680, -0.01],
    ["2026-06-28", 400, 220, 0.01], ["2026-07-31", 150, -80, 0.02],
    ["2026-09-04", 700, 320, -0.01], ["2026-10-09", 0, 0, 0],
  ];
  let state = loadState();
  let activeFilter = "all";
  let searchTerm = "";
  let sortField = "id";
  let sortDirection = 1;
  let finderQuery = null;
  let toastTimer;

  const rows = document.getElementById("motorRows");
  const tableFrame = document.querySelector(".table-frame");
  const emptyState = document.getElementById("emptyState");
  const emptyTitle = document.getElementById("emptyTitle");
  const emptyCopy = document.getElementById("emptyCopy");
  const searchInput = document.getElementById("searchInput");
  const filterInput = document.getElementById("cleanFilter");
  const targetRpmInput = document.getElementById("targetRpm");
  const torquePreferenceInput = document.getElementById("torquePreference");
  const finderResults = document.getElementById("finderResults");
  const targetUnloadedRpmInput = document.getElementById("targetUnloadedRpm");
  const currentLimitInput = document.getElementById("currentLimit");
  const finderDialog = document.getElementById("motorFinderDialog");
  const motorActions = document.getElementById("motorActions");
  const tabs = [...document.querySelectorAll(".primary-tab")];
  const calibrationDialog = document.getElementById("calibrationDialog");
  const calibrationForm = document.getElementById("calibrationForm");
  const calibrationTimeInput = document.getElementById("calibrationTime");
  let activeMotorId = null;

  function activateTab(tab) {
    const panelId = tab.dataset.tab;
    tabs.forEach((button) => {
      const active = button === tab;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-selected", active ? "true" : "false");
      button.tabIndex = active ? 0 : -1;
      document.getElementById(button.dataset.tab).classList.toggle("is-active", active);
      document.getElementById(button.dataset.tab).hidden = !active;
    });
    motorActions.hidden = panelId !== "motorPanel";
    document.title = `${tab.textContent.trim().replace(/^\d+\s*/, "")} · MINI4WD KIT`;
  }

  function loadState() {
    try {
      const saved = users.readTool("motor-manager");
      if (!saved) return { schemaVersion: 1, nextId: 1, cleanInterval: DEFAULT_CLEAN_INTERVAL, motors: [] };
      if (!saved || !Array.isArray(saved.motors)) throw new Error("存档格式不正确");
      const motors = normalizeMotors(saved.motors);
      const maxId = motors.reduce((max, motor) => Math.max(max, motor.id), 0);
      return {
        schemaVersion: 1,
        nextId: Math.max(toPositiveInt(saved.nextId, 1), maxId + 1),
        cleanInterval: toPositiveInt(saved.cleanInterval, DEFAULT_CLEAN_INTERVAL),
        motors,
      };
    } catch (error) {
      console.warn("无法读取本地马达档案，已使用空车库。", error);
      return { schemaVersion: 1, nextId: 1, cleanInterval: DEFAULT_CLEAN_INTERVAL, motors: [] };
    }
  }

  function normalizeMotors(items) {
    const usedIds = new Set();
    let nextFallbackId = 1;
    return items.map((item) => {
      const source = item && typeof item === "object" ? item : {};
      let id = toPositiveInt(source.id, 0);
      while (!id || usedIds.has(id)) {
        while (usedIds.has(nextFallbackId)) nextFallbackId += 1;
        id = nextFallbackId;
      }
      usedIds.add(id);
      nextFallbackId = Math.max(nextFallbackId, id + 1);
      const uses = toNonNegativeInt(source.uses, 0);
      return {
        ...source,
        id,
        nickname: safeString(source.nickname),
        unloadedRpm: optionalNumber(source.unloadedRpm),
        loadedRpm: optionalNumber(source.loadedRpm),
        current: optionalNumber(source.current),
        calibrations: normalizeCalibrations(source.calibrations),
        purchaseDate: safeDate(source.purchaseDate),
        breakInDate: safeDate(source.breakInDate),
        breakInMethod: safeString(source.breakInMethod),
        activationDate: safeDate(source.activationDate),
        uses,
        lastCleanedAtUses: Math.min(uses, toNonNegativeInt(source.lastCleanedAtUses, 0)),
        notes: safeString(source.notes),
        isDemo: source.isDemo === true,
      };
    });
  }

  function normalizeCalibrations(items) {
    if (!Array.isArray(items)) return [];
    return items.map((item, index) => {
      const source = item && typeof item === "object" ? item : {};
      const timestamp = new Date(source.at);
      if (!Number.isFinite(timestamp.getTime())) return null;
      return {
        ...source,
        id: toPositiveInt(source.id, index + 1),
        at: timestamp.toISOString(),
        unloadedRpm: optionalNumber(source.unloadedRpm),
        loadedRpm: optionalNumber(source.loadedRpm),
        current: optionalNumber(source.current),
        notes: safeString(source.notes),
        suspectedOutlier: source.suspectedOutlier === true,
        excluded: source.excluded === true,
        outlierReason: safeString(source.outlierReason),
      };
    }).filter(Boolean).sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.id - b.id);
  }

  function safeString(value) {
    return typeof value === "string" ? value : value == null ? "" : String(value);
  }

  function optionalNumber(value) {
    if (value === "" || value == null) return null;
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 ? number : null;
  }

  function toNonNegativeInt(value, fallback) {
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 ? Math.floor(number) : fallback;
  }

  function toPositiveInt(value, fallback) {
    const number = Number(value);
    return Number.isFinite(number) && number >= 1 ? Math.floor(number) : fallback;
  }

  function safeDate(value) {
    const date = safeString(value);
    return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : "";
  }

  function dateInputValue(date = new Date()) {
    const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 10);
  }

  function displayCalibrationValue(value, decimals = 0) {
    if (value == null || value === "") return "—";
    return Number(value).toLocaleString("zh-CN", { maximumFractionDigits: decimals });
  }

  function saveState() {
    try {
      users.writeTool("motor-manager", state);
      return true;
    } catch (error) {
      console.warn("无法保存到此浏览器。", error);
      showToast("浏览器未能保存数据，请先导出备份。");
      return false;
    }
  }

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (character) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    })[character]);
  }

  function formatId(id) {
    return `M-${String(id).padStart(3, "0")}`;
  }

  function fieldValue(value) {
    return value == null ? "" : String(value);
  }

  function torqueRatio(motor) {
    const noLoad = Number(motor.unloadedRpm);
    const loaded = Number(motor.loadedRpm);
    if (!Number.isFinite(noLoad) || !Number.isFinite(loaded) || noLoad <= 0 || motor.unloadedRpm == null || motor.loadedRpm == null) return null;
    return (loaded / noLoad) * 100;
  }

  function cleanInfo(motor) {
    const interval = state.cleanInterval;
    const usesSinceClean = Math.max(0, motor.uses - motor.lastCleanedAtUses);
    if (usesSinceClean >= interval) return { status: "due", usesSinceClean, label: "建议清洗" };
    if (usesSinceClean >= Math.ceil(interval * 0.8)) return { status: "soon", usesSinceClean, label: "即将清洗" };
    return { status: "ok", usesSinceClean, label: "状态良好" };
  }

  function fieldInput(motor, field, label, options = {}) {
    const type = options.type || "text";
    const value = fieldValue(motor[field]);
    const classes = ["table-input", options.className || ""].filter(Boolean).join(" ");
    const min = options.min != null ? ` min="${options.min}"` : "";
    const step = options.step != null ? ` step="${options.step}"` : "";
    const placeholder = options.placeholder ? ` placeholder="${escapeHtml(options.placeholder)}"` : "";
    return `<input class="${classes}" type="${type}" data-field="${field}" data-id="${motor.id}" aria-label="${formatId(motor.id)} ${label}" value="${escapeHtml(value)}"${min}${step}${placeholder} autocomplete="off" />`;
  }

  function renderRow(motor) {
    const ratio = torqueRatio(motor);
    const clean = cleanInfo(motor);
    const cleanTitle = `上次清洗后使用 ${clean.usesSinceClean} 次`;
    const noMeasurement = motor.unloadedRpm == null && motor.loadedRpm == null && motor.current == null;
    const unloadedCell = noMeasurement
      ? `<button class="motor-id-link" type="button" data-action="history" data-id="${motor.id}" title="录入空载/负载转速与电流">+ 录入测速</button>`
      : `<span class="latest-measurement">${displayCalibrationValue(motor.unloadedRpm)}</span>`;
    return `
      <tr class="${clean.status === "due" ? "row-due" : ""}" data-motor-row="${motor.id}">
        <td class="id-cell"><button class="motor-id-link" type="button" data-action="history" data-id="${motor.id}" title="查看或录入标定历史">#${formatId(motor.id)}</button></td>
        <td>${fieldInput(motor, "nickname", "昵称", { placeholder: "添加昵称" })}</td>
        <td>${unloadedCell}</td>
        <td><span class="latest-measurement">${displayCalibrationValue(motor.loadedRpm)}</span></td>
        <td><span class="latest-measurement">${motor.current == null ? "—" : `${displayCalibrationValue(motor.current, 2)} A`}</span></td>
        <td><span class="torque-value ${ratio == null ? "is-empty" : ""}" title="带载保速比 = 负载转速 ÷ 空载转速 × 100%（越高越抗掉速）">${ratio == null ? "—" : `${ratio.toFixed(1)}%`}</span></td>
        <td><div class="uses-control" aria-label="${formatId(motor.id)} 使用次数"><button class="use-step use-subtract" type="button" data-action="unuse" data-id="${motor.id}" aria-label="${formatId(motor.id)} 使用次数减一" title="使用次数 -1" ${motor.uses === 0 ? "disabled" : ""}>−</button><input type="number" min="0" step="1" inputmode="numeric" data-field="uses" data-id="${motor.id}" aria-label="${formatId(motor.id)} 使用次数" value="${motor.uses}" /><button class="use-step use-add" type="button" data-action="use" data-id="${motor.id}" aria-label="${formatId(motor.id)} 使用次数加一" title="使用次数 +1">+</button></div></td>
        <td><div class="clean-state" title="${cleanTitle}"><span class="clean-badge ${clean.status}">${clean.label}</span><button class="clean-action" type="button" data-action="clean" data-id="${motor.id}" aria-label="${formatId(motor.id)} 标记已清洗" title="标记已清洗">✓</button></div></td>
        <td><div class="date-stack">
          <label><span>购</span>${fieldInput(motor, "purchaseDate", "购买日期", { type: "date", className: "date" })}</label>
          <label><span>磨</span>${fieldInput(motor, "breakInDate", "磨合日期", { type: "date", className: "date" })}</label>
          <label><span>启</span>${fieldInput(motor, "activationDate", "启用日期", { type: "date", className: "date" })}</label>
        </div></td>
        <td>${fieldInput(motor, "breakInMethod", "磨合方式", { placeholder: "添加方式" })}</td>
        <td>${fieldInput(motor, "notes", "备注", { placeholder: "添加备注" })}</td>
        <td><button class="row-delete" type="button" data-action="delete" data-id="${motor.id}" aria-label="删除 ${formatId(motor.id)}" title="删除马达"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4.5 6h11m-9.5 0 .6 10h6.8l.6-10M8 6V4h4v2m-3 3v4m2-4v4" /></svg></button></td>
      </tr>`;
  }

  function getVisibleMotors() {
    const term = searchTerm.trim().toLocaleLowerCase();
    return state.motors
      .filter((motor) => {
        const status = cleanInfo(motor).status;
        const matchesFilter = activeFilter === "all" || activeFilter === status;
        if (!matchesFilter) return false;
        if (!term) return true;
        const searchable = [formatId(motor.id), motor.nickname, motor.notes, motor.breakInMethod]
          .join(" ")
          .toLocaleLowerCase();
        return searchable.includes(term);
      })
      .sort((a, b) => {
        const left = sortValue(a, sortField);
        const right = sortValue(b, sortField);
        if (left == null && right == null) return a.id - b.id;
        if (left == null) return 1;
        if (right == null) return -1;
        if (typeof left === "string" || typeof right === "string") return String(left).localeCompare(String(right), "zh-CN") * sortDirection;
        return (left - right) * sortDirection;
      });
  }

  function sortValue(motor, field) {
    if (field === "torque") return torqueRatio(motor);
    if (field === "id" || field === "uses" || field === "unloadedRpm" || field === "loadedRpm") {
      const value = Number(motor[field]);
      return Number.isFinite(value) ? value : null;
    }
    return motor[field] || null;
  }

  function median(values) {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  }

  function torqueLabel(value) {
    return value == null ? "扭力待测" : `${value.toFixed(1)}%`;
  }

  function candidateRow(motor) {
    const ratio = torqueRatio(motor);
    const loaded = motor.loadedRpm == null ? "—" : Number(motor.loadedRpm).toLocaleString("zh-CN");
    return `<div class="candidate-row"><span class="candidate-id">${formatId(motor.id)}</span><span class="candidate-name">${escapeHtml(motor.nickname || "未命名")}</span><span class="candidate-meta">空 ${Number(motor.unloadedRpm).toLocaleString("zh-CN")} <i>·</i> 负 ${loaded} <i>·</i> ${motor.current == null ? "电流—" : `${Number(motor.current).toFixed(2)}A`} <i>·</i> ${torqueLabel(ratio)}</span>${motor.matchScore == null ? "" : `<b class="candidate-score">${motor.matchScore}%</b>`}</div>`;
  }

  function candidateList(title, hint, motors, emptyText) {
    const content = motors.length
      ? motors.map(candidateRow).join("")
      : `<div class="candidate-empty">${escapeHtml(emptyText)}</div>`;
    return `<article class="finder-card finder-list-card"><div class="finder-card-heading"><span>${escapeHtml(title)}</span><small>${escapeHtml(hint)}</small></div><div class="candidate-list">${content}</div></article>`;
  }

  function recommendedCard(motor, query, emptyMessage = "") {
    if (!motor) {
      const message = emptyMessage || "没有马达同时符合已填写的条件。";
      return `<article class="finder-card finder-main-card finder-no-match"><div class="finder-card-heading"><span>推荐取用</span><small>NO MATCH</small></div><div class="no-match-body"><span class="no-match-symbol">—</span><span>${escapeHtml(message)}</span></div></article>`;
    }
    const clean = cleanInfo(motor);
    const cleanWarning = clean.status === "due" ? `<span class="pick-warning">${clean.label}</span>` : "";
    const loadedSpec = query.targetLoaded == null ? "" : `<span><small>负载转速</small><b>${Number(motor.loadedRpm).toLocaleString("zh-CN")} <i>RPM</i></b></span>`;
    return `<article class="finder-card finder-main-card"><div class="finder-card-heading"><span>建议取用</span><small>BEST MATCH <b>↗</b></small></div><div class="pick-main-body"><div class="pick-id-row"><span class="pick-id">${formatId(motor.id)}</span><span class="pick-nickname">${escapeHtml(motor.nickname || "未命名")}</span></div><div class="pick-specs"><span><small>空载转速</small><b>${Number(motor.unloadedRpm).toLocaleString("zh-CN")} <i>RPM</i></b></span>${loadedSpec}<span><small>扭力比</small><b class="pick-torque">${torqueLabel(torqueRatio(motor))}</b></span><span><small>电流</small><b>${motor.current == null ? "—" : `${Number(motor.current).toFixed(2)} A`}</b></span><span><small>匹配度</small><b class="pick-torque">${motor.matchScore}%</b></span>${cleanWarning}</div></div></article>`;
  }

  function renderFinder() {
    finderResults.hidden = finderQuery == null;
    if (!finderQuery) return;
    const { targetUnloaded, targetLoaded, preference, currentLimit } = finderQuery;
    const speedDifference = (motor, target) => Math.abs(Number(motor) - target);
    const speedScore = (motor) => {
      const differences = [speedDifference(motor.unloadedRpm, targetUnloaded)];
      if (targetLoaded != null) differences.push(speedDifference(motor.loadedRpm, targetLoaded));
      return (1 - differences.reduce((sum, value) => sum + value / 1000, 0) / differences.length) * 100;
    };
    const measured = state.motors.filter((motor) => torqueRatio(motor) != null);
    const torqueMidpoint = median(measured.map(torqueRatio));
    const ranked = state.motors
      .filter((motor) => motor.unloadedRpm != null && speedDifference(motor.unloadedRpm, targetUnloaded) <= 1000)
      .filter((motor) => targetLoaded == null || (motor.loadedRpm != null && speedDifference(motor.loadedRpm, targetLoaded) <= 1000))
      .filter((motor) => currentLimit == null || (motor.current != null && Number(motor.current) < currentLimit))
      .filter((motor) => preference === "any" || (torqueRatio(motor) != null && (preference === "high" ? torqueRatio(motor) >= torqueMidpoint : torqueRatio(motor) < torqueMidpoint)))
      .map((motor) => ({ ...motor, matchScore: speedScore(motor) }))
      .sort((a, b) => b.matchScore - a.matchScore || a.id - b.id)
      .map((motor) => ({ ...motor, matchScore: Math.round(motor.matchScore) }));
    const chosen = ranked[0];
    const emptyMessage = state.motors.length === 0
      ? "先添加马达档案，或录入空载与负载转速。"
      : `没有马达同时符合已填写条件（空载 ±1000 RPM${targetLoaded == null ? "" : "、负载 ±1000 RPM"}${currentLimit == null ? "" : `、电流 <${currentLimit.toFixed(1)} A`}${preference === "any" ? "" : "、所选扭力偏好"}）。`;
    const stepDownPool = chosen && chosen.loadedRpm > 0 ? ranked.filter((motor) => motor.id !== chosen.id && motor.loadedRpm != null && Number(motor.loadedRpm) < Number(chosen.loadedRpm)) : [];
    const stepDownExact = stepDownPool.filter((motor) => {
      const drop = (Number(chosen.loadedRpm) - Number(motor.loadedRpm)) / Number(chosen.loadedRpm);
      return drop >= 0.05 && drop <= 0.10;
    });
    let stepDown = stepDownExact;
    let stepHint = "−5–10%";
    if (!stepDown.length && stepDownPool.length) {
      const nextLowerRpm = Math.max(...stepDownPool.map((motor) => Number(motor.loadedRpm)));
      stepDown = stepDownPool.filter((motor) => Number(motor.loadedRpm) === nextLowerRpm);
      stepHint = "NEXT LOWER";
    }
    stepDown.sort((a, b) => b.matchScore - a.matchScore || a.id - b.id);
    const otherMatches = chosen ? ranked.filter((motor) => motor.id !== chosen.id) : [];
    const preferredLabel = preference === "high" ? "偏大扭力" : preference === "low" ? "偏小扭力" : "不限扭力";
    const currentLabel = currentLimit == null ? "不限电流" : `< ${currentLimit.toFixed(1)}A`;
    finderResults.innerHTML = `${recommendedCard(chosen, { targetUnloaded, targetLoaded }, emptyMessage)}${candidateList("匹配候选", `共 ${otherMatches.length} 颗 · ${preferredLabel} · ${currentLabel}`, otherMatches, chosen ? "当前马达是唯一符合条件的候选" : "没有符合条件的马达")}${candidateList("降一档", stepHint, stepDown, "没有更低转速的匹配马达")}`;
  }

  function render() {
    const visible = getVisibleMotors();
    rows.innerHTML = visible.map(renderRow).join("");
    document.getElementById("visibleCount").textContent = String(visible.length);
    const dueCount = state.motors.filter((motor) => cleanInfo(motor).status === "due").length;
    document.getElementById("totalCount").textContent = String(state.motors.length);
    document.getElementById("dueCount").textContent = String(dueCount);
    const dueButton = document.getElementById("showDueButton");
    dueButton.disabled = dueCount === 0 && activeFilter !== "due";
    dueButton.classList.toggle("is-active", activeFilter === "due");
    dueButton.setAttribute("aria-pressed", activeFilter === "due" ? "true" : "false");
    dueButton.title = activeFilter === "due" ? "点击恢复全部马达" : "点击查看待洗马达";
    dueButton.querySelector(".due-count-hint").textContent = activeFilter === "due" ? "全部" : "查看";
    document.getElementById("removeDemoButton").hidden = !state.motors.some((motor) => motor.isDemo);
    tableFrame.classList.toggle("is-empty", visible.length === 0);
    emptyState.hidden = visible.length > 0;
    if (state.motors.length === 0) {
      emptyTitle.textContent = "车库还是空的";
      emptyCopy.textContent = "添加第一颗马达，开始建立你的调车档案。";
      document.getElementById("emptyAddButton").hidden = false;
    } else {
      emptyTitle.textContent = "没有找到匹配项";
      emptyCopy.textContent = "试试其他关键词，或切换清洗状态筛选。";
      document.getElementById("emptyAddButton").hidden = true;
    }
    renderFinder();
  }

  function isLikelyOutlier(motor, value) {
    const timestamp = Date.parse(value.at);
    const baseline = motor.calibrations
      .filter((item) => Date.parse(item.at) < timestamp && !item.excluded && !item.suspectedOutlier)
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
      .slice(-5);
    if (baseline.length < 3) return "";
    const suspicious = [];
    for (const [field, label] of [["unloadedRpm", "空载转速"], ["loadedRpm", "负载转速"]]) {
      const baselineValues = baseline.map((item) => item[field]).filter((item) => item != null);
      if (baselineValues.length < 3 || value[field] == null) continue;
      const medianValue = median(baselineValues);
      const difference = Math.abs(value[field] - medianValue);
      if (difference > Math.max(2500, medianValue * 0.1)) suspicious.push(`${label}较近期中位数偏离 ${Math.round(difference).toLocaleString("zh-CN")} RPM`);
    }
    return suspicious.join("；");
  }

  function formatCalibrationDate(value) {
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return "时间未知";
    return new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
  }

  function calendarDateKey(value) {
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return "";
    const parts = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day}`;
  }

  function calendarDayTime(value) {
    const date = new Date(value);
    date.setHours(0, 0, 0, 0);
    return date.getTime();
  }

  function chartPath(records, field, xFor, yFor, minimum, maximum) {
    return records.filter((item) => item[field] != null)
      .map((item) => `${xFor(item)},${yFor(Math.max(minimum, Math.min(maximum, item[field])))}`).join(" ");
  }

  function buildCalibrationChart(motor) {
    const records = motor.calibrations
      .filter((item) => !item.excluded && item.unloadedRpm != null && item.loadedRpm != null)
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    if (!records.length) {
      const message = motor.calibrations.length
        ? "所有标定值当前均已从图表剔除，可在下方历史记录中恢复。"
        : "尚无标定历史。使用下方表单录入首次测量，之后即可查看速度变化。";
      return `<div class="calibration-chart-empty">${escapeHtml(message)}</div>`;
    }

    const width = 840;
    const height = 300;
    const left = 74;
    const right = 64;
    const top = 18;
    const bottom = 52;
    const plotWidth = width - left - right;
    const plotHeight = height - top - bottom;
    const firstTime = calendarDayTime(records[0].at);
    const lastTime = calendarDayTime(records[records.length - 1].at);
    const xFor = (item) => (left + (lastTime === firstTime ? plotWidth / 2 : (calendarDayTime(item.at) - firstTime) * plotWidth / (lastTime - firstTime))).toFixed(1);
    const yForRpm = (rpm) => (top + (40000 - rpm) * plotHeight / 20000).toFixed(1);
    const yForCurrent = (current) => (top + (1 - current) * plotHeight).toFixed(1);
    const ticks = [20000, 25000, 30000, 35000, 40000];
    const grid = ticks.map((rpm) => {
      const y = yForRpm(rpm);
      return `<g><line x1="${left}" y1="${y}" x2="${width - right}" y2="${y}" class="chart-grid" /><text x="${left - 11}" y="${Number(y) + 4}" class="chart-y-label" text-anchor="end">${(rpm / 1000).toFixed(0)},000</text></g>`;
    }).join("");
    const currentTicks = [0, 0.25, 0.5, 0.75, 1];
    const currentLabels = currentTicks.map((current) => {
      const y = yForCurrent(current);
      return `<text x="${width - right + 10}" y="${Number(y) + 4}" class="chart-y-label chart-current-label" text-anchor="start">${current.toFixed(current % 0.5 === 0 ? 1 : 2)}</text>`;
    }).join("");
    const path = (field, color, yFor, minimum, maximum, unit, outside = false) => {
      const points = chartPath(records, field, xFor, yFor, minimum, maximum);
      const marks = records.map((item) => {
        const value = item[field];
        if (value == null) return "";
        const x = xFor(item);
        const y = yFor(Math.max(minimum, Math.min(maximum, value)));
        const title = `${formatCalibrationDate(item.at)} · ${escapeHtml(displayCalibrationValue(value, unit === "A" ? 2 : 0))} ${unit}`;
        if (outside && (value < minimum || value > maximum)) {
          const direction = value > maximum ? 1 : -1;
          return `<path d="M ${x} ${y} l -4 ${direction * 7} h 8 z" fill="${color}" class="chart-outside-point"><title>${title} · 超出坐标范围</title></path>`;
        }
        return `<circle cx="${x}" cy="${y}" r="3.8" fill="#10181d" stroke="${color}" stroke-width="2"><title>${title}</title></circle>`;
      }).join("");
      return `<polyline points="${points}" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />${marks}`;
    };
    const dates = [...new Map(records.map((record) => [calendarDateKey(record.at), record])).values()];
    const labels = [];
    const labelCount = Math.min(5, dates.length);
    for (let index = 0; index < labelCount; index += 1) {
      const recordIndex = labelCount === 1 ? Math.floor(dates.length / 2) : Math.round(index * (dates.length - 1) / (labelCount - 1));
      const record = dates[recordIndex];
      labels.push(`<text x="${xFor(record)}" y="${height - 20}" class="chart-x-label" text-anchor="middle">${formatCalibrationDate(record.at)}</text>`);
    }
    const clipId = `chart-clip-${motor.id}`;
    return `<svg class="calibration-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${formatId(motor.id)} 空载转速、负载转速和电流历史折线图；左轴 20000 至 40000 RPM，右轴 0 至 1.0 A">
      <defs><clipPath id="${clipId}"><rect x="${left}" y="${top}" width="${plotWidth}" height="${plotHeight}" /></clipPath></defs>
      ${grid}${currentTicks.map((current) => `<line x1="${width - right}" y1="${yForCurrent(current)}" x2="${width - right + 5}" y2="${yForCurrent(current)}" class="chart-axis-tick" />`).join("")}${currentLabels}
      <line x1="${left}" y1="${top}" x2="${left}" y2="${top + plotHeight}" class="chart-axis" /><line x1="${width - right}" y1="${top}" x2="${width - right}" y2="${top + plotHeight}" class="chart-axis" /><line x1="${left}" y1="${top + plotHeight}" x2="${width - right}" y2="${top + plotHeight}" class="chart-axis" />
      <text x="13" y="${top + plotHeight / 2}" class="chart-axis-title" transform="rotate(-90 13 ${top + plotHeight / 2})" text-anchor="middle">转速 RPM</text><text x="${width - right + 8}" y="${top - 5}" class="chart-axis-title chart-current-title" text-anchor="start">A</text>
      <g clip-path="url(#${clipId})">${path("unloadedRpm", "#c2f279", yForRpm, 20000, 40000, "RPM", true)}${path("loadedRpm", "#73d9d0", yForRpm, 20000, 40000, "RPM", true)}${path("current", "#eeb968", yForCurrent, 0, 1, "A", true)}</g>${labels.join("")}
    </svg>`;
  }

  function calibrationRecord(item) {
    const status = item.suspectedOutlier
      ? `<span class="calibration-flag">${item.excluded ? "疑似异常 · 已剔除" : "疑似异常 · 已恢复"}</span>`
      : item.excluded ? `<span class="calibration-flag">图表已剔除</span>`
      : "";
    const notes = item.notes ? `<p class="calibration-note">${escapeHtml(item.notes)}</p>` : "";
    const reason = item.outlierReason ? `<p class="calibration-reason">${escapeHtml(item.outlierReason)}。数值仍保留，可手动恢复到图表。</p>` : "";
    return `<article class="calibration-record ${item.excluded ? "is-excluded" : ""}">
      <div class="calibration-record-head"><time>${formatCalibrationDate(item.at)}</time>${status}<button class="calibration-toggle" type="button" data-toggle-calibration="${item.id}">${item.excluded ? "纳入图表" : "从图表剔除"}</button></div>
      <div class="calibration-record-values"><span><small>空载</small><b>${displayCalibrationValue(item.unloadedRpm)} <i>RPM</i></b></span><span><small>负载</small><b>${displayCalibrationValue(item.loadedRpm)} <i>RPM</i></b></span><span><small>电流</small><b>${item.current == null ? "—" : `${displayCalibrationValue(item.current, 2)} <i>A</i>`}</b></span></div>
      ${reason}${notes}
    </article>`;
  }

  function renderCalibrationDialog(motor) {
    const includedCount = motor.calibrations.filter((item) => !item.excluded).length;
    const excludedCount = motor.calibrations.length - includedCount;
    document.getElementById("calibrationMotorTitle").textContent = `${formatId(motor.id)} · ${motor.nickname || "未命名马达"}`;
    document.getElementById("calibrationCount").textContent = `${motor.calibrations.length} 次标定 · 图表纳入 ${includedCount} 次${excludedCount ? ` · 已剔除 ${excludedCount} 次` : ""}`;
    document.getElementById("calibrationChart").innerHTML = buildCalibrationChart(motor);
    const legend = document.getElementById("calibrationLegend");
    legend.hidden = includedCount === 0;
    document.getElementById("calibrationLegendCurrent").hidden = !motor.calibrations.some((item) => !item.excluded && item.current != null);
    const history = [...motor.calibrations].sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || b.id - a.id);
    document.getElementById("calibrationHistory").innerHTML = history.length
      ? history.map(calibrationRecord).join("")
      : `<div class="calibration-history-empty">当前档案没有历史记录。${motor.unloadedRpm == null ? "" : `最近一次未记录历史的数值：空载 ${displayCalibrationValue(motor.unloadedRpm)} RPM、负载 ${displayCalibrationValue(motor.loadedRpm)} RPM、电流 ${motor.current == null ? "—" : `${displayCalibrationValue(motor.current, 2)} A`}。`}</div>`;
  }

  function openCalibrationDialog(id) {
    const motor = state.motors.find((item) => item.id === id);
    if (!motor) return;
    activeMotorId = id;
    document.getElementById("calibrationMotorTitle").textContent = `${formatId(motor.id)} · ${motor.nickname || "未命名马达"}`;
    calibrationTimeInput.value = dateInputValue();
    calibrationForm.reset();
    calibrationTimeInput.value = dateInputValue();
    renderCalibrationDialog(motor);
    calibrationDialog.showModal();
  }

  function refreshLatestCalibration(motor) {
    const latest = [...motor.calibrations].sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || b.id - a.id).find((item) => !item.excluded);
    if (!latest) {
      motor.unloadedRpm = null;
      motor.loadedRpm = null;
      motor.current = null;
      return;
    }
    motor.unloadedRpm = latest.unloadedRpm;
    motor.loadedRpm = latest.loadedRpm;
    motor.current = latest.current;
  }

  function addCalibration(event) {
    event.preventDefault();
    if (!calibrationForm.reportValidity()) return;
    const motor = state.motors.find((item) => item.id === activeMotorId);
    if (!motor) return;
    const timestamp = new Date(`${calibrationTimeInput.value}T12:00:00`);
    if (!Number.isFinite(timestamp.getTime())) return;
    const calibration = {
      id: Math.max(0, ...motor.calibrations.map((item) => item.id)) + 1,
      at: timestamp.toISOString(),
      unloadedRpm: optionalNumber(document.getElementById("calibrationUnloadedRpm").value),
      loadedRpm: optionalNumber(document.getElementById("calibrationLoadedRpm").value),
      current: optionalNumber(document.getElementById("calibrationCurrent").value),
      notes: safeString(document.getElementById("calibrationNotes").value).trim(),
      suspectedOutlier: false,
      excluded: false,
      outlierReason: "",
    };
    calibration.outlierReason = isLikelyOutlier(motor, calibration);
    calibration.suspectedOutlier = Boolean(calibration.outlierReason);
    calibration.excluded = calibration.suspectedOutlier;
    motor.calibrations.push(calibration);
    if (!calibration.excluded) refreshLatestCalibration(motor);
    saveState();
    render();
    renderCalibrationDialog(motor);
    calibrationForm.reset();
    calibrationTimeInput.value = dateInputValue();
    showToast(calibration.excluded ? "标定已保存并标记为疑似异常，未纳入趋势图。" : `${formatId(motor.id)} 标定记录已保存。`);
  }

  function seedDemoCalibrationHistory() {
    const demoMotor = state.motors.filter((motor) => motor.isDemo).sort((a, b) => a.id - b.id)[0];
    if (!demoMotor || demoMotor.calibrations.length) return;
    const baseUnloaded = demoMotor.unloadedRpm ?? 32700;
    const baseLoaded = demoMotor.loadedRpm ?? 26380;
    const baseCurrent = demoMotor.current ?? 0.65;
    demoMotor.calibrations = DEMO_CALIBRATION_SERIES.map(([date, unloadedOffset, loadedOffset, currentOffset], index) => ({
      id: index + 1,
      at: new Date(`${date}T12:00:00`).toISOString(),
      unloadedRpm: baseUnloaded + unloadedOffset,
      loadedRpm: baseLoaded + loadedOffset,
      current: Number((baseCurrent + currentOffset).toFixed(2)),
      notes: `演示标定 ${String(index + 1).padStart(2, "0")}`,
      suspectedOutlier: false,
      excluded: false,
      outlierReason: "",
    }));
    refreshLatestCalibration(demoMotor);
    saveState();
  }

  function addMotor() {
    const id = state.nextId;
    state.nextId += 1;
    state.motors.push({
      id,
      nickname: "",
      unloadedRpm: null,
      loadedRpm: null,
      current: null,
      purchaseDate: "",
      breakInDate: "",
      breakInMethod: "",
      activationDate: "",
      uses: 0,
      lastCleanedAtUses: 0,
      calibrations: [],
      notes: "",
      isDemo: false,
    });
    sortField = "id";
    sortDirection = 1;
    activeFilter = "all";
    filterInput.value = "all";
    searchTerm = "";
    searchInput.value = "";
    saveState();
    render();
    const nameInput = rows.querySelector(`[data-id="${id}"][data-field="nickname"]`);
    if (nameInput) nameInput.focus();
  }

  function showToast(message) {
    const region = document.getElementById("toastRegion");
    region.innerHTML = `<div class="toast">${escapeHtml(message)}</div>`;
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => { region.innerHTML = ""; }, 2600);
  }

  function exportData() {
    const payload = {
      format: "mini4wd-kit/motor-manager",
      version: 1,
      exportedAt: new Date().toISOString(),
      ...state,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `mini4wd-motors-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    showToast("马达档案已导出。");
  }

  async function importData(file) {
    if (!file) return;
    const importingUser = users.current().id;
    try {
      const parsed = JSON.parse(await file.text());
      if (users.current().id !== importingUser) {
        showToast("用户已切换，请为当前用户重新选择导入文件。");
        return;
      }
      let sourcePayload = parsed;
      if (parsed && parsed.format === "mini4wd-kit/motor-backup" && Array.isArray(parsed.profiles) && parsed.profiles.length > 0) {
        const activeIdx = Math.max(0, Math.min(parsed.profiles.length - 1, Number(parsed.activeIndex) || 0));
        sourcePayload = (parsed.profiles[activeIdx] && parsed.profiles[activeIdx].state) || (parsed.profiles[0] && parsed.profiles[0].state);
      }
      if (!sourcePayload || !Array.isArray(sourcePayload.motors)) throw new Error("找不到马达列表");
      const appendMode = sourcePayload.importMode === "append";
      const importedMotors = normalizeMotors(sourcePayload.motors);
      const message = appendMode
        ? `将追加 ${importedMotors.length} 颗马达，并自动接续编号；现有档案和清洗周期会保留。确定继续吗？`
        : `导入备份会替换用户“${users.current().name}”的马达档案。确定继续吗？`;
      if (!window.confirm(message)) return;
      if (appendMode) {
        state.motors.push(...importedMotors.map((motor) => ({ ...motor, id: state.nextId++, isDemo: true })));
      } else {
        state.motors = importedMotors;
        const maxId = state.motors.reduce((max, motor) => Math.max(max, motor.id), 0);
        state.nextId = Math.max(toPositiveInt(sourcePayload.nextId, maxId + 1), maxId + 1);
        state.cleanInterval = toPositiveInt(sourcePayload.cleanInterval, DEFAULT_CLEAN_INTERVAL);
      }
      saveState();
      activeFilter = "all";
      filterInput.value = "all";
      searchTerm = "";
      searchInput.value = "";
      render();
      showToast(appendMode ? `已追加 ${importedMotors.length} 颗演示马达。` : `已导入 ${state.motors.length} 颗马达。`);
    } catch (error) {
      showToast("导入失败：请选择有效的马达 JSON 备份。");
      console.warn("马达档案导入失败。", error);
    }
  }

  document.getElementById("addMotorButton").addEventListener("click", addMotor);
  document.getElementById("emptyAddButton").addEventListener("click", addMotor);
  document.getElementById("exportButton").addEventListener("click", exportData);
  document.getElementById("importButton").addEventListener("click", () => document.getElementById("importFile").click());
  document.getElementById("importFile").addEventListener("change", (event) => {
    importData(event.target.files && event.target.files[0]);
    event.target.value = "";
  });
  document.getElementById("removeDemoButton").addEventListener("click", () => {
    const demoCount = state.motors.filter((motor) => motor.isDemo).length;
    if (!demoCount || !window.confirm(`将移除 ${demoCount} 颗演示马达，其他档案不会改变。确定继续吗？`)) return;
    state.motors = state.motors.filter((motor) => !motor.isDemo);
    saveState();
    render();
    showToast(`已移除 ${demoCount} 颗演示马达。`);
  });

  rows.addEventListener("change", (event) => {
    const input = event.target.closest("[data-field]");
    if (!input) return;
    const motor = state.motors.find((item) => item.id === Number(input.dataset.id));
    if (!motor) return;
    const field = input.dataset.field;
    if (field === "uses") {
      const updatedUses = toNonNegativeInt(input.value, motor.uses);
      if (updatedUses < motor.lastCleanedAtUses) motor.lastCleanedAtUses = updatedUses;
      motor.uses = updatedUses;
    } else if (["unloadedRpm", "loadedRpm", "current"].includes(field)) {
      motor[field] = optionalNumber(input.value);
    } else if (["purchaseDate", "breakInDate", "activationDate"].includes(field)) {
      motor[field] = safeDate(input.value);
    } else {
      motor[field] = input.value;
    }
    saveState();
    render();
  });

  rows.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-action]");
    if (!button) return;
    const id = Number(button.dataset.id);
    if (button.dataset.action === "history") {
      openCalibrationDialog(id);
      return;
    }
    const motor = state.motors.find((item) => item.id === id);
    if (!motor) return;
    if (button.dataset.action === "use" || button.dataset.action === "unuse") {
      motor.uses = Math.max(0, motor.uses + (button.dataset.action === "use" ? 1 : -1));
      motor.lastCleanedAtUses = Math.min(motor.lastCleanedAtUses, motor.uses);
      saveState();
      render();
      showToast(`${formatId(id)} 使用次数已更新。`);
    } else if (button.dataset.action === "clean") {
      motor.lastCleanedAtUses = motor.uses;
      saveState();
      render();
      showToast(`${formatId(id)} 已标记清洗，累计次数保留。`);
    } else if (button.dataset.action === "delete") {
      if (!window.confirm(`确定删除 ${formatId(id)} 的马达档案吗？`)) return;
      state.motors = state.motors.filter((item) => item.id !== id);
      saveState();
      render();
      showToast(`${formatId(id)} 已删除。`);
    }
  });

  calibrationForm.addEventListener("submit", addCalibration);
  document.getElementById("closeCalibrationDialog").addEventListener("click", () => calibrationDialog.close());
  calibrationDialog.addEventListener("click", (event) => {
    if (event.target === calibrationDialog) {
      calibrationDialog.close();
      return;
    }
    const button = event.target.closest("[data-toggle-calibration]");
    if (!button) return;
    const motor = state.motors.find((item) => item.id === activeMotorId);
    const item = motor && motor.calibrations.find((record) => record.id === Number(button.dataset.toggleCalibration));
    if (!motor || !item) return;
    item.excluded = !item.excluded;
    refreshLatestCalibration(motor);
    saveState();
    render();
    renderCalibrationDialog(motor);
  });

  searchInput.addEventListener("input", () => {
    searchTerm = searchInput.value;
    render();
  });

  filterInput.addEventListener("change", () => {
    activeFilter = filterInput.value;
    render();
  });

  document.getElementById("openMotorFinder").addEventListener("click", () => finderDialog.showModal());
  document.getElementById("closeFinderDialog").addEventListener("click", () => finderDialog.close());
  document.getElementById("finderForm").addEventListener("submit", (event) => {
    event.preventDefault();
    if (!event.currentTarget.reportValidity()) return;
    finderQuery = {
      targetUnloaded: Number(targetUnloadedRpmInput.value),
      targetLoaded: targetRpmInput.value ? Number(targetRpmInput.value) : null,
      preference: torquePreferenceInput.value,
      currentLimit: currentLimitInput.value === "any" ? null : Number(currentLimitInput.value),
    };
    renderFinder();
    finderDialog.close();
  });
  finderDialog.addEventListener("click", (event) => {
    if (event.target === finderDialog) finderDialog.close();
  });
  document.getElementById("showDueButton").addEventListener("click", () => {
    activeFilter = activeFilter === "due" ? "all" : "due";
    filterInput.value = activeFilter;
    searchTerm = "";
    searchInput.value = "";
    render();
    document.getElementById("tableHeading").scrollIntoView({ behavior: "smooth", block: "start" });
  });

  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => activateTab(tab));
    tab.addEventListener("keydown", (event) => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const direction = event.key === "ArrowRight" ? 1 : -1;
      const next = event.key === "Home" ? tabs[0] : event.key === "End" ? tabs[tabs.length - 1] : tabs[(index + direction + tabs.length) % tabs.length];
      activateTab(next);
      next.focus();
    });
  });

  document.querySelectorAll(".sort-button").forEach((button) => {
    button.addEventListener("click", () => {
      const nextField = button.dataset.sort;
      if (sortField === nextField) sortDirection *= -1;
      else {
        sortField = nextField;
        sortDirection = 1;
      }
      render();
    });
  });

  document.addEventListener("keydown", (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      activateTab(tabs[0]);
      searchInput.focus();
      searchInput.select();
    }
  });

  users.subscribe(({ activeChanged }) => {
    if (!activeChanged) return;
    state = loadState();
    activeFilter = "all";
    searchTerm = "";
    sortField = "id";
    sortDirection = 1;
    finderQuery = null;
    finderResults.innerHTML = "";
    filterInput.value = "all";
    searchInput.value = "";
    targetUnloadedRpmInput.value = "";
    targetRpmInput.value = "";
    torquePreferenceInput.value = "any";
    currentLimitInput.value = "any";
    finderDialog.close();
    document.getElementById("importFile").value = "";
    window.clearTimeout(toastTimer);
    document.getElementById("toastRegion").innerHTML = "";
    render();
  });

  seedDemoCalibrationHistory();
  render();
})();
