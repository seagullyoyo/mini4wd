(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.Mini4wdTrack3DCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  // Physical 5-lane modular benchmark (mm)
  // 1 standard straight section = 550 mm = 1.0 world unit
  // 5-lane total width = 5 * 115 mm = 575 mm
  // Lane 3 centerline curve radius = 730 mm (Lane 1 = 500 mm .. Lane 5 = 960 mm)
  const UNIT_MM = 550;
  const TRACK_WIDTH_MM = 575;
  const CURVE_RADIUS_MM = 730;
  const WALL_HEIGHT_MM = 50;
  // Vertical visual relief multiplier so 9°/11°/mantou/AB profiles read clearly in 3D
  const VERT_VISUAL_SCALE = 1.45;

  const PIECE_CATEGORIES = [
    { key: "base", label: "基础/平弯" },
    { key: "bank", label: "坡弯/角弯" },
    { key: "saddle", label: "马鞍/馒头/龙脊" },
    { key: "combo", label: "AB/波浪/换道" },
  ];

  const FRACTION_OPTIONS = [
    { value: "1", label: "整节 1", factor: 1.0 },
    { value: "3/4", label: "3/4", factor: 0.75 },
    { value: "1/2", label: "半节 1/2", factor: 0.5 },
    { value: "1/4", label: "1/4", factor: 0.25 },
  ];

  const PIECE_CATALOG = [
    {
      type: "start",
      label: "起点直道",
      shortLabel: "起点",
      category: "base",
      isCurve: false,
      gridUnits: 1,
      baseLengthMm: 550,
      peakHeightMm: 0,
      netDeltaMm: 0,
      slopeDeg: 0,
      bankDeg: 0,
      badgeColor: "#73d9d0",
      specSummary: "标准 550mm · 五色发车线（1道蓝→5道白）",
    },
    {
      type: "finish",
      label: "终点直道",
      shortLabel: "终点",
      category: "base",
      isCurve: false,
      gridUnits: 1,
      baseLengthMm: 550,
      peakHeightMm: 0,
      netDeltaMm: 0,
      slopeDeg: 0,
      bankDeg: 0,
      badgeColor: "#eeb968",
      specSummary: "标准 550mm · 黑白方格冲线带",
    },
    {
      type: "straight",
      label: "直道",
      shortLabel: "直道",
      category: "base",
      isCurve: false,
      gridUnits: 1,
      baseLengthMm: 550,
      peakHeightMm: 0,
      netDeltaMm: 0,
      slopeDeg: 0,
      bankDeg: 0,
      badgeColor: "#638996",
      specSummary: "单节 550mm（1/2=275mm，1/4=137.5mm）· 五轨净宽 110mm×5",
    },
    {
      type: "curve",
      label: "平弯",
      shortLabel: "平弯",
      category: "base",
      isCurve: true,
      gridUnits: 1,
      baseLengthMm: Math.round(Math.PI * CURVE_RADIUS_MM),
      peakHeightMm: 0,
      netDeltaMm: 0,
      slopeDeg: 0,
      bankDeg: 0,
      badgeColor: "#73d9d0",
      specSummary: "1整组=180°回环（1/2=90°直角弯，1/4=45°）· 1~5道 R500~R960mm",
    },
    {
      type: "digital_curve",
      label: "角弯",
      shortLabel: "角弯",
      category: "bank",
      isCurve: true,
      gridUnits: 1,
      baseLengthMm: Math.round(Math.PI * CURVE_RADIUS_MM),
      peakHeightMm: 0,
      netDeltaMm: 0,
      slopeDeg: 0,
      bankDeg: 0,
      badgeColor: "#f59e0b",
      specSummary: "多边形折角护墙 · 1整组=180°八折角（1/2=90°四折，1/4=45°两折）",
    },
    {
      type: "bank_30",
      label: "30°坡弯",
      shortLabel: "30°坡弯",
      category: "bank",
      isCurve: true,
      gridUnits: 1,
      baseLengthMm: Math.round(Math.PI * CURVE_RADIUS_MM),
      peakHeightMm: 288,
      netDeltaMm: 0,
      slopeDeg: 0,
      bankDeg: 30,
      badgeColor: "#38bdf8",
      specSummary: "1整组=180°（1/2=90°，1/4=45°）· 30°内倾坡面 · 外道抬升 288mm",
    },
    {
      type: "bank_45",
      label: "45°坡弯",
      shortLabel: "45°坡弯",
      category: "bank",
      isCurve: true,
      gridUnits: 1,
      baseLengthMm: Math.round(Math.PI * CURVE_RADIUS_MM),
      peakHeightMm: 406,
      netDeltaMm: 0,
      slopeDeg: 16.9,
      bankDeg: 45,
      badgeColor: "#c2f279",
      specSummary: "1整组=180°（1/2=90°，1/4=45°）· 45°高倾坡弯 · 凹弧切入 R643mm · 外道高 406mm",
    },
    {
      type: "bank_60",
      label: "60°坡弯",
      shortLabel: "60°坡弯",
      category: "bank",
      isCurve: true,
      gridUnits: 1,
      baseLengthMm: Math.round(Math.PI * CURVE_RADIUS_MM),
      peakHeightMm: 498,
      netDeltaMm: 0,
      slopeDeg: 22,
      bankDeg: 60,
      badgeColor: "#ef5b5b",
      specSummary: "1整组=180°（1/2=90°，1/4=45°）· 60°陡立壁弯 · 外道抬升 498mm",
    },
    {
      type: "mantou",
      label: "馒头",
      shortLabel: "馒头",
      category: "saddle",
      isCurve: false,
      gridUnits: 1,
      baseLengthMm: 550,
      peakHeightMm: 52,
      netDeltaMm: 0,
      slopeDeg: 12,
      bankDeg: 0,
      badgeColor: "#eab308",
      specSummary: "圆弧凸起包 · 单节 550mm · 拱顶高 52mm · 考验底盘离地与避震",
    },
    {
      type: "dragon_back",
      label: "龙脊",
      shortLabel: "龙脊",
      category: "saddle",
      isCurve: false,
      gridUnits: 1,
      baseLengthMm: 550,
      peakHeightMm: 88,
      netDeltaMm: 0,
      slopeDeg: 15,
      bankDeg: 0,
      badgeColor: "#f97316",
      specSummary: "陡升平顶跳台 · 单节 550mm · 起跳角 ~15° · 脊顶高 88mm",
    },
    {
      type: "saddle_up_9",
      label: "9°上马鞍",
      shortLabel: "9°上马鞍",
      category: "saddle",
      isCurve: false,
      gridUnits: 1,
      baseLengthMm: 550,
      peakHeightMm: 86,
      netDeltaMm: 86,
      slopeDeg: 9,
      bankDeg: 0,
      badgeColor: "#34d399",
      specSummary: "凹弧过渡切入 +9° 上坡 · 单节 550mm · 净抬升 +86mm",
    },
    {
      type: "saddle_down_9",
      label: "9°下马鞍",
      shortLabel: "9°下马鞍",
      category: "saddle",
      isCurve: false,
      gridUnits: 1,
      baseLengthMm: 550,
      peakHeightMm: 86,
      netDeltaMm: -86,
      slopeDeg: -9,
      bankDeg: 0,
      badgeColor: "#2dd4bf",
      specSummary: "-9° 下坡接平地 · 单节 550mm · 净下降 86mm（配对 9°上马鞍）",
    },
    {
      type: "saddle_up_11",
      label: "11°上马鞍",
      shortLabel: "11°上马鞍",
      category: "saddle",
      isCurve: false,
      gridUnits: 1,
      baseLengthMm: 550,
      peakHeightMm: 105,
      netDeltaMm: 105,
      slopeDeg: 11,
      bankDeg: 0,
      badgeColor: "#a3e635",
      specSummary: "凹弧过渡切入 +11° 急上坡 · 单节 550mm · 净抬升 +105mm",
    },
    {
      type: "saddle_down_11",
      label: "11°下马鞍",
      shortLabel: "11°下马鞍",
      category: "saddle",
      isCurve: false,
      gridUnits: 1,
      baseLengthMm: 550,
      peakHeightMm: 105,
      netDeltaMm: -105,
      slopeDeg: -11,
      bankDeg: 0,
      badgeColor: "#4ade80",
      specSummary: "-11° 下坡收尾 · 单节 550mm · 净下降 105mm（配对 11°上马鞍）",
    },
    {
      type: "saddle_xl",
      label: "XL马鞍",
      shortLabel: "XL马鞍",
      category: "saddle",
      isCurve: false,
      gridUnits: 2,
      baseLengthMm: 1100,
      peakHeightMm: 142,
      netDeltaMm: 0,
      slopeDeg: 16,
      bankDeg: 0,
      badgeColor: "#f43f5e",
      specSummary: "特大号双节高拱马鞍 · 全长 1100mm（2节）· 16°陡坡 · 峰高 142mm",
    },
    {
      type: "ab",
      label: "AB坡",
      shortLabel: "AB",
      category: "combo",
      isCurve: false,
      gridUnits: 1,
      baseLengthMm: 550,
      peakHeightMm: 56,
      netDeltaMm: 0,
      slopeDeg: 13,
      bankDeg: 0,
      badgeColor: "#fb923c",
      specSummary: "双波连跳 A→B · 单节 550mm · 前陡A峰(56mm/13°) + 后缓B峰(34mm/8°)",
    },
    {
      type: "ba",
      label: "BA坡",
      shortLabel: "BA",
      category: "combo",
      isCurve: false,
      gridUnits: 1,
      baseLengthMm: 550,
      peakHeightMm: 56,
      netDeltaMm: 0,
      slopeDeg: 13,
      bankDeg: 0,
      badgeColor: "#f87171",
      specSummary: "双波连跳 B→A · 单节 550mm · 前缓B峰(34mm/8°) + 后陡A峰(56mm/13°高抛)",
    },
    {
      type: "big_ab",
      label: "大AB",
      shortLabel: "大AB",
      category: "combo",
      isCurve: false,
      gridUnits: 1,
      baseLengthMm: 550,
      peakHeightMm: 78,
      netDeltaMm: 0,
      slopeDeg: 14,
      bankDeg: 0,
      badgeColor: "#ef4444",
      specSummary: "大号折角 A→B · 单节 550mm · 先 +14°高坡(峰78mm) 后接 -2°浅凹过渡",
    },
    {
      type: "big_ba",
      label: "大BA",
      shortLabel: "大BA",
      category: "combo",
      isCurve: false,
      gridUnits: 1,
      baseLengthMm: 550,
      peakHeightMm: 78,
      netDeltaMm: 0,
      slopeDeg: 14,
      bankDeg: 0,
      badgeColor: "#e11d48",
      specSummary: "超级BA折角坡 · 先 -2°折角下沉12cm，再相对 +14°急升20cm（峰高78mm）",
    },
    {
      type: "wave_3d",
      label: "立体波浪",
      shortLabel: "立体波浪",
      category: "combo",
      isCurve: false,
      gridUnits: 1,
      baseLengthMm: 550,
      peakHeightMm: 30,
      netDeltaMm: 0,
      slopeDeg: 10,
      bankDeg: 0,
      badgeColor: "#22d3ee",
      specSummary: "垂直搓板连续波浪 · 单节 550mm（整节4波峰，1/2为2波峰）· 波高 30mm",
    },
    {
      type: "wave_2d",
      label: "平面波浪",
      shortLabel: "平面波浪",
      category: "combo",
      isCurve: false,
      gridUnits: 1,
      baseLengthMm: 550,
      peakHeightMm: 0,
      netDeltaMm: 0,
      slopeDeg: 0,
      bankDeg: 0,
      badgeColor: "#818cf8",
      specSummary: "水平蛇形 S 波浪道 · 单节 550mm · 五轨整体左右摆幅 ±56mm",
    },
    {
      type: "lane_changer",
      label: "换道桥",
      shortLabel: "换道桥",
      category: "combo",
      isCurve: false,
      gridUnits: 2,
      baseLengthMm: 1100,
      peakHeightMm: 172,
      netDeltaMm: 0,
      slopeDeg: 15,
      bankDeg: 0,
      badgeColor: "#a78bfa",
      specSummary: "五轨立体交叉换道桥 · 双节 1100mm · 桥拱净高 172mm · 1~5道循环互换",
    },
  ];

  const CATALOG_MAP = new Map(PIECE_CATALOG.map((item) => [item.type, item]));

  const DEFAULT_LANE_COLORS = ["#3b82f6", "#34d399", "#f4c542", "#ef5b5b", "#e8eef4"];
  const DEFAULT_LANE_NAMES = ["1道 蓝", "2道 绿", "3道 黄", "4道 红", "5道 白"];
  const COLOR_TOKENS = [
    { match: /蓝|blue/i, color: "#3b82f6" },
    { match: /绿|green/i, color: "#34d399" },
    { match: /黄|yellow/i, color: "#f4c542" },
    { match: /红|red/i, color: "#ef5b5b" },
    { match: /白|white/i, color: "#e8eef4" },
    { match: /黑|black/i, color: "#4a5568" },
    { match: /橙|orange/i, color: "#f59e0b" },
    { match: /紫|purple/i, color: "#a78bfa" },
    { match: /青|cyan/i, color: "#38bdf8" },
  ];

  // Built-in modular 5-lane closed circuits (exact 0.0mm loop closure!)
  const PRESETS = [
    {
      id: "preset-standard",
      name: "五轨综合难点标准场",
      subtitle: "大BA + 45°坡弯 + 9°上下马鞍 + 换道桥 + 角弯 + 龙脊",
      closedLoop: true,
      startHeadingDeg: 0,
      laneOrder: ["1道 蓝色", "2道 绿色", "3道 黄色", "4道 红色", "5道 白色"],
      pieces: [
        { pieceType: "start", fraction: "1", dir: "none", label: "起点" },
        { pieceType: "mantou", fraction: "1", dir: "none", label: "馒头" },
        { pieceType: "big_ba", fraction: "1", dir: "none", label: "大BA" },
        { pieceType: "straight", fraction: "1", dir: "none", label: "" },
        { pieceType: "wave_3d", fraction: "1", dir: "none", label: "立体波浪" },
        { pieceType: "finish", fraction: "1", dir: "none", label: "终点" },
        { pieceType: "bank_45", fraction: "1", dir: "right", label: "45°坡弯" },
        { pieceType: "saddle_up_9", fraction: "1", dir: "none", label: "9°上马鞍" },
        { pieceType: "lane_changer", fraction: "1", dir: "none", label: "换道桥" },
        { pieceType: "saddle_down_9", fraction: "1", dir: "none", label: "9°下马鞍" },
        { pieceType: "dragon_back", fraction: "1", dir: "none", label: "龙脊" },
        { pieceType: "wave_2d", fraction: "1", dir: "none", label: "平面波浪" },
        { pieceType: "digital_curve", fraction: "1/2", dir: "right", label: "90°角弯" },
        { pieceType: "bank_30", fraction: "1/2", dir: "right", label: "30°坡弯" },
      ],
    },
    {
      id: "preset-highspeed",
      name: "60°立壁与XL马鞍高速场",
      subtitle: "60°坡弯 + XL大马鞍 + 11°上下马鞍 + 1/2直道微调",
      closedLoop: true,
      startHeadingDeg: 0,
      laneOrder: ["1道 蓝色", "2道 绿色", "3道 黄色", "4道 红色", "5道 白色"],
      pieces: [
        { pieceType: "start", fraction: "1", dir: "none", label: "起点" },
        { pieceType: "straight", fraction: "1", dir: "none", label: "" },
        { pieceType: "straight", fraction: "1/2", dir: "none", label: "1/2直道" },
        { pieceType: "saddle_xl", fraction: "1", dir: "none", label: "XL马鞍" },
        { pieceType: "finish", fraction: "1", dir: "none", label: "终点" },
        { pieceType: "bank_60", fraction: "1", dir: "right", label: "60°坡弯" },
        { pieceType: "saddle_up_11", fraction: "1", dir: "none", label: "11°上马鞍" },
        { pieceType: "straight", fraction: "1", dir: "none", label: "高架桥面" },
        { pieceType: "saddle_down_11", fraction: "1", dir: "none", label: "11°下马鞍" },
        { pieceType: "lane_changer", fraction: "1", dir: "none", label: "换道桥" },
        { pieceType: "straight", fraction: "1/2", dir: "none", label: "1/2直道" },
        { pieceType: "bank_45", fraction: "1", dir: "right", label: "45°坡弯" },
      ],
    },
    {
      id: "preset-technical",
      name: "AB连跳与折角技术场",
      subtitle: "AB + BA + 大AB + 大BA + 1/4与1/2角弯组合",
      closedLoop: true,
      startHeadingDeg: 0,
      laneOrder: ["1道 蓝色", "2道 绿色", "3道 黄色", "4道 红色", "5道 白色"],
      pieces: [
        { pieceType: "start", fraction: "1", dir: "none", label: "起点" },
        { pieceType: "ab", fraction: "1", dir: "none", label: "AB坡" },
        { pieceType: "ba", fraction: "1", dir: "none", label: "BA坡" },
        { pieceType: "big_ab", fraction: "1", dir: "none", label: "大AB" },
        { pieceType: "big_ba", fraction: "1", dir: "none", label: "大BA" },
        { pieceType: "finish", fraction: "1", dir: "none", label: "终点" },
        { pieceType: "digital_curve", fraction: "1/2", dir: "right", label: "角弯" },
        { pieceType: "straight", fraction: "1/2", dir: "none", label: "" },
        { pieceType: "digital_curve", fraction: "1/2", dir: "right", label: "角弯" },
        { pieceType: "wave_3d", fraction: "1", dir: "none", label: "立体波浪" },
        { pieceType: "lane_changer", fraction: "1", dir: "none", label: "换道桥" },
        { pieceType: "mantou", fraction: "1/2", dir: "none", label: "1/2馒头" },
        { pieceType: "dragon_back", fraction: "1", dir: "none", label: "龙脊" },
        { pieceType: "wave_2d", fraction: "1", dir: "none", label: "平面波浪" },
        { pieceType: "straight", fraction: "1/2", dir: "none", label: "" },
        { pieceType: "bank_30", fraction: "1/2", dir: "right", label: "30°坡弯" },
        { pieceType: "straight", fraction: "1/2", dir: "none", label: "" },
        { pieceType: "curve", fraction: "1/2", dir: "right", label: "90°平弯" },
      ],
    },
  ];

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function safeNum(v, fallback) {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }

  function pieceMeta(type) {
    return CATALOG_MAP.get(type) || CATALOG_MAP.get("straight");
  }

  function parseFraction(fractionStr) {
    const str = String(fractionStr == null ? "1" : fractionStr).trim();
    const match = FRACTION_OPTIONS.find((f) => f.value === str);
    if (match) return match.factor;
    const num = Number(str);
    if (Number.isFinite(num) && num > 0) return clamp(num, 0.25, 1.0);
    return 1.0;
  }

  function formatFractionTag(fractionStr) {
    const str = String(fractionStr || "1").trim();
    return str === "1" ? "" : str;
  }

  function normalizePiece(raw, index) {
    const meta = pieceMeta(raw && (raw.pieceType || raw.type));
    const factor = parseFraction(raw && raw.fraction);
    let fraction = "1";
    if (Math.abs(factor - 0.25) < 0.08) fraction = "1/4";
    else if (Math.abs(factor - 0.5) < 0.08) fraction = "1/2";
    else if (Math.abs(factor - 0.75) < 0.08) fraction = "3/4";

    let dir = raw && (raw.dir === "left" || raw.dir === "right") ? raw.dir : "none";
    if (meta.isCurve && dir === "none") dir = "right";
    if (!meta.isCurve) dir = "none";

    return {
      id: raw && raw.id ? String(raw.id) : "P" + String(index + 1).padStart(2, "0"),
      pieceType: meta.type,
      fraction,
      dir,
      label: raw && raw.label != null ? String(raw.label).slice(0, 32) : "",
    };
  }

  function darkenHex(hex, factor) {
    const clean = String(hex || "").replace("#", "");
    if (clean.length !== 6) return "#2d3b42";
    const r = clamp(Math.round(parseInt(clean.slice(0, 2), 16) * factor), 0, 255);
    const g = clamp(Math.round(parseInt(clean.slice(2, 4), 16) * factor), 0, 255);
    const b = clamp(Math.round(parseInt(clean.slice(4, 6), 16) * factor), 0, 255);
    return "#" + [r, g, b].map((n) => n.toString(16).padStart(2, "0")).join("");
  }

  function resolveLaneColors(laneOrder) {
    const list = Array.isArray(laneOrder) ? laneOrder : [];
    return [0, 1, 2, 3, 4].map((index) => {
      const raw = String(list[index] || "");
      const token = COLOR_TOKENS.find((entry) => entry.match.test(raw));
      const color = token ? token.color : DEFAULT_LANE_COLORS[index];
      return {
        lane: index + 1,
        name: raw || DEFAULT_LANE_NAMES[index],
        color,
        dividerColor: darkenHex(color, 0.72),
      };
    });
  }

  // Smooth step helper 0..1
  function smooth01(t) {
    const u = clamp(t, 0, 1);
    return u * u * (3 - 2 * u);
  }

  function bellCurve(u) {
    const s = Math.sin(Math.PI * clamp(u, 0, 1));
    return s * s;
  }

  /**
   * Evaluates local obstacle profile at progress u in [0, 1] along the active piece!
   * Returns { addHeightMm, endBaseDeltaMm, lateralOffsetMm, bankDeg }
   */
  function samplePieceLocalProfile(type, u, frac, currentBaseMm, samePrevBank, sameNextBank) {
    const meta = pieceMeta(type);
    // Normalized coordinate along full 1/1 template when cropping fractional pieces,
    // or scaled cleanly so fractional bumps remain self-contained on ground.
    switch (type) {
      case "mantou":
        return { addHeightMm: 52 * bellCurve(u), endBaseDeltaMm: 0, lateralOffsetMm: 0, bankDeg: 0 };

      case "dragon_back": {
        let h = 0;
        if (u < 0.34) h = 88 * smooth01(u / 0.34);
        else if (u <= 0.60) h = 88;
        else h = 88 * (1 - smooth01((u - 0.60) / 0.40));
        return { addHeightMm: h, endBaseDeltaMm: 0, lateralOffsetMm: 0, bankDeg: 0 };
      }

      case "saddle_up_9":
      case "saddle_up_11": {
        const gain = meta.netDeltaMm * frac;
        // Concave entry over first 28%, then steady slope
        const shaped = u < 0.28 ? 0.28 * (u / 0.28) * (u / 0.28) : u;
        const normShaped = shaped / 1.0;
        return { addHeightMm: gain * smooth01(normShaped), endBaseDeltaMm: gain, lateralOffsetMm: 0, bankDeg: 0 };
      }

      case "saddle_down_9":
      case "saddle_down_11": {
        const drop = Math.abs(meta.netDeltaMm) * frac;
        if (currentBaseMm >= 12) {
          const actualDrop = Math.min(currentBaseMm, drop);
          return { addHeightMm: -actualDrop * smooth01(u), endBaseDeltaMm: -actualDrop, lateralOffsetMm: 0, bankDeg: 0 };
        }
        // Standalone placement on flat ground: render lip crest descending cleanly to 0
        return { addHeightMm: drop * (1 - smooth01(u)), endBaseDeltaMm: 0, lateralOffsetMm: 0, bankDeg: 0 };
      }

      case "saddle_xl": {
        if (Math.abs(frac - 0.5) < 0.08) {
          // Half XL saddle acts as a major climb or descent depending on current elevation
          if (currentBaseMm >= 20) {
            const actualDrop = Math.min(currentBaseMm, 142);
            return { addHeightMm: -actualDrop * smooth01(u), endBaseDeltaMm: -actualDrop, lateralOffsetMm: 0, bankDeg: 0 };
          }
          return { addHeightMm: 142 * smooth01(u), endBaseDeltaMm: 142, lateralOffsetMm: 0, bankDeg: 0 };
        }
        let h = 0;
        if (u < 0.38) h = 142 * smooth01(u / 0.38);
        else if (u <= 0.62) h = 142;
        else h = 142 * (1 - smooth01((u - 0.62) / 0.38));
        return { addHeightMm: h, endBaseDeltaMm: 0, lateralOffsetMm: 0, bankDeg: 0 };
      }

      case "ab": {
        // Steep A hump (56mm) -> Gentle B hump (34mm)
        const h = u < 0.5
          ? 56 * bellCurve(u / 0.5)
          : 34 * bellCurve((u - 0.5) / 0.5);
        return { addHeightMm: h, endBaseDeltaMm: 0, lateralOffsetMm: 0, bankDeg: 0 };
      }

      case "ba": {
        // Gentle B hump (34mm) -> Steep A hump (56mm)
        const h = u < 0.5
          ? 34 * bellCurve(u / 0.5)
          : 56 * bellCurve((u - 0.5) / 0.5);
        return { addHeightMm: h, endBaseDeltaMm: 0, lateralOffsetMm: 0, bankDeg: 0 };
      }

      case "big_ab": {
        // High A kinked ramp (78mm) first -> -2° shallow B dip pocket second
        let h = 0;
        if (u < 0.36) h = 78 * smooth01(u / 0.36);
        else if (u < 0.72) h = 78 * (1 - smooth01((u - 0.36) / 0.36));
        else h = -10 * bellCurve((u - 0.72) / 0.28);
        return { addHeightMm: h, endBaseDeltaMm: 0, lateralOffsetMm: 0, bankDeg: 0 };
      }

      case "big_ba": {
        // Exact Super BA: -2° dip pocket first -> sharp +14° relative launch crest (78mm) -> landing
        let h = 0;
        if (u < 0.28) h = -10 * bellCurve(u / 0.28);
        else if (u < 0.66) h = 78 * smooth01((u - 0.28) / 0.38);
        else h = 78 * (1 - smooth01((u - 0.66) / 0.34));
        return { addHeightMm: h, endBaseDeltaMm: 0, lateralOffsetMm: 0, bankDeg: 0 };
      }

      case "wave_3d": {
        const waves = Math.max(1, Math.round(4 * frac));
        const s = Math.sin(waves * Math.PI * u);
        return { addHeightMm: 32 * s * s, endBaseDeltaMm: 0, lateralOffsetMm: 0, bankDeg: 0 };
      }

      case "wave_2d": {
        const cycles = Math.max(0.5, 2 * frac);
        const envelope = Math.sin(Math.PI * u);
        const lat = 62 * Math.sin(2 * Math.PI * cycles * u) * Math.min(1, envelope * 1.4);
        return { addHeightMm: 0, endBaseDeltaMm: 0, lateralOffsetMm: lat, bankDeg: 0 };
      }

      case "lane_changer": {
        let h = 0;
        if (u < 0.30) h = 172 * smooth01(u / 0.30);
        else if (u <= 0.70) h = 172;
        else h = 172 * (1 - smooth01((u - 0.70) / 0.30));
        return { addHeightMm: h, endBaseDeltaMm: 0, lateralOffsetMm: 0, bankDeg: 0 };
      }

      case "bank_30":
      case "bank_45":
      case "bank_60": {
        const peakBank = meta.bankDeg;
        let ramp = 1.0;
        if (!samePrevBank && u < 0.22) ramp = smooth01(u / 0.22);
        else if (!sameNextBank && u > 0.78) ramp = smooth01((1 - u) / 0.22);
        return { addHeightMm: 0, endBaseDeltaMm: 0, lateralOffsetMm: 0, bankDeg: peakBank * ramp };
      }

      default:
        return { addHeightMm: 0, endBaseDeltaMm: 0, lateralOffsetMm: 0, bankDeg: 0 };
    }
  }

  function segmentIntersect2D(a, b, c, d) {
    const abx = b.x - a.x;
    const abz = b.z - a.z;
    const cdx = d.x - c.x;
    const cdz = d.z - c.z;
    const denom = abx * cdz - abz * cdx;
    if (Math.abs(denom) < 1e-7) return false;
    const acx = c.x - a.x;
    const acz = c.z - a.z;
    const t = (acx * cdz - acz * cdx) / denom;
    const u = (acx * abz - acz * abx) / denom;
    return t > 0.05 && t < 0.95 && u > 0.05 && u < 0.95;
  }

  /**
   * Forward-kinematics modular piece assembler!
   */
  function assemblePieces(rawPieces, options = {}) {
    const pieces = (rawPieces || []).map((p, idx) => normalizePiece(p, idx));
    const closedLoop = options.closedLoop !== false;
    const startHeadingRad = (safeNum(options.startHeadingDeg, 0) * Math.PI) / 180;

    if (!pieces.length) {
      return {
        pieces: [],
        slices: [],
        pieceSpans: [],
        closureInfo: { gapUnits: 0, headingGapDeg: 0, isClosed: true },
      };
    }

    let curX = 0; // world units (1 unit = 550 mm)
    let curZ = 0;
    let curBaseMm = 0;
    let curHeading = startHeadingRad;

    const slices = [];
    const pieceSpans = [];
    const rWorld = CURVE_RADIUS_MM / UNIT_MM;

    for (let pIdx = 0; pIdx < pieces.length; pIdx += 1) {
      const piece = pieces[pIdx];
      const meta = pieceMeta(piece.pieceType);
      const frac = parseFraction(piece.fraction);
      const prevPiece = pieces[(pIdx - 1 + pieces.length) % pieces.length];
      const nextPiece = pieces[(pIdx + 1) % pieces.length];
      const samePrevBank = (pIdx > 0 || closedLoop) && prevPiece && prevPiece.pieceType === piece.pieceType && prevPiece.dir === piece.dir;
      const sameNextBank = (pIdx < pieces.length - 1 || closedLoop) && nextPiece && nextPiece.pieceType === piece.pieceType && nextPiece.dir === piece.dir;

      const startSliceIdx = slices.length;

      if (piece.pieceType === "digital_curve") {
        // Sharp polygonal faceted corner: 8 facets per 180°, 4 per 90°, 2 per 45°
        const sign = piece.dir === "left" ? -1 : 1;
        const totalSweep = Math.PI * frac * sign;
        const facets = Math.max(2, Math.round(8 * frac));
        const cx = curX - sign * rWorld * Math.sin(curHeading);
        const cz = curZ + sign * rWorld * Math.cos(curHeading);

        // Emit exact facet vertices with sharp miter tangents
        for (let f = 0; f <= facets; f += 1) {
          if (f === 0 && pIdx > 0) continue; // share seam vertex cleanly with previous piece
          const u = f / facets;
          const hAngle = curHeading + totalSweep * u;
          const vx = cx + sign * rWorld * Math.sin(hAngle);
          const vz = cz - sign * rWorld * Math.cos(hAngle);
          slices.push({
            pos: { x: vx, y: (curBaseMm * VERT_VISUAL_SCALE) / UNIT_MM, z: vz },
            heading: hAngle,
            bankDeg: 0,
            turnDir: piece.dir,
            pieceIndex: pIdx,
            pieceType: piece.pieceType,
            isSeam: f === 0 || f === facets,
            isDigitalVertex: f > 0 && f < facets,
            u,
          });
        }
        const endAngle = curHeading + totalSweep;
        curX = cx + sign * rWorld * Math.sin(endAngle);
        curZ = cz - sign * rWorld * Math.cos(endAngle);
        curHeading = endAngle;
      } else if (meta.isCurve) {
        // Smooth circular curve or 30° / 45° / 60° banked curve
        const sign = piece.dir === "left" ? -1 : 1;
        const totalSweep = Math.PI * frac * sign;
        const steps = Math.max(6, Math.round(18 * frac));
        const cx = curX - sign * rWorld * Math.sin(curHeading);
        const cz = curZ + sign * rWorld * Math.cos(curHeading);

        for (let s = 0; s <= steps; s += 1) {
          if (s === 0 && pIdx > 0) continue;
          const u = s / steps;
          const hAngle = curHeading + totalSweep * u;
          const prof = samplePieceLocalProfile(piece.pieceType, u, frac, curBaseMm, samePrevBank, sameNextBank);
          const vx = cx + sign * rWorld * Math.sin(hAngle);
          const vz = cz - sign * rWorld * Math.cos(hAngle);
          const yMm = Math.max(0, curBaseMm + prof.addHeightMm);
          slices.push({
            pos: { x: vx, y: (yMm * VERT_VISUAL_SCALE) / UNIT_MM, z: vz },
            heading: hAngle,
            bankDeg: prof.bankDeg,
            turnDir: piece.dir,
            pieceIndex: pIdx,
            pieceType: piece.pieceType,
            isSeam: s === 0 || s === steps,
            isDigitalVertex: false,
            u,
          });
        }
        const endAngle = curHeading + totalSweep;
        curX = cx + sign * rWorld * Math.sin(endAngle);
        curZ = cz - sign * rWorld * Math.cos(endAngle);
        curHeading = endAngle;
      } else {
        // Straight-family piece (straight, start, finish, mantou, dragon_back, saddles, ab/ba, waves, lane_changer)
        const lenWorld = (meta.baseLengthMm / UNIT_MM) * frac;
        const dense = piece.pieceType === "straight" || piece.pieceType === "start" || piece.pieceType === "finish"
          ? Math.max(2, Math.round(4 * frac))
          : Math.max(8, Math.round(14 * (meta.gridUnits || 1) * Math.max(0.5, frac)));

        const cosH = Math.cos(curHeading);
        const sinH = Math.sin(curHeading);
        // Right normal in XZ: cross((cosH, 0, sinH), (0, 1, 0)) = (-sinH, 0, cosH)
        const rx = -sinH;
        const rz = cosH;
        let endDeltaMm = 0;

        for (let s = 0; s <= dense; s += 1) {
          if (s === 0 && pIdx > 0) continue;
          const u = s / dense;
          const prof = samplePieceLocalProfile(piece.pieceType, u, frac, curBaseMm, false, false);
          if (s === dense) endDeltaMm = prof.endBaseDeltaMm;
          const latWorld = prof.lateralOffsetMm / UNIT_MM;
          const vx = curX + cosH * (lenWorld * u) + rx * latWorld;
          const vz = curZ + sinH * (lenWorld * u) + rz * latWorld;
          const yMm = Math.max(0, curBaseMm + prof.addHeightMm);
          slices.push({
            pos: { x: vx, y: (yMm * VERT_VISUAL_SCALE) / UNIT_MM, z: vz },
            heading: curHeading,
            bankDeg: 0,
            turnDir: "none",
            pieceIndex: pIdx,
            pieceType: piece.pieceType,
            isSeam: s === 0 || s === dense,
            isDigitalVertex: false,
            u,
          });
        }
        curX += cosH * lenWorld;
        curZ += sinH * lenWorld;
        curBaseMm = Math.max(0, curBaseMm + endDeltaMm);
      }

      pieceSpans.push({
        pieceIndex: pIdx,
        startSlice: Math.max(0, startSliceIdx - (pIdx > 0 ? 1 : 0)),
        endSlice: slices.length - 1,
      });
    }

    // Auto-elevate un-bridged 2D crossings so crossing flat straights never collide at ground level
    if (pieceSpans.length >= 4) {
      for (let i = 0; i < pieceSpans.length; i += 1) {
        const sA = slices[pieceSpans[i].startSlice];
        const eA = slices[pieceSpans[i].endSlice];
        for (let j = i + 2; j < pieceSpans.length; j += 1) {
          if (closedLoop && i === 0 && j === pieceSpans.length - 1) continue;
          const sB = slices[pieceSpans[j].startSlice];
          const eB = slices[pieceSpans[j].endSlice];
          if (!segmentIntersect2D(sA.pos, eA.pos, sB.pos, eB.pos)) continue;
          const yA = (sA.pos.y + eA.pos.y) * 0.5;
          const yB = (sB.pos.y + eB.pos.y) * 0.5;
          if (Math.abs(yA - yB) >= 0.25) continue;
          // Smoothly arch span j-1 .. j+1 over the lower track
          const loIdx = Math.max(0, pieceSpans[Math.max(0, j - 1)].startSlice);
          const hiIdx = Math.min(slices.length - 1, pieceSpans[Math.min(pieceSpans.length - 1, j + 1)].endSlice);
          const count = Math.max(1, hiIdx - loIdx);
          const bridgeWorldH = (172 * VERT_VISUAL_SCALE) / UNIT_MM;
          for (let k = loIdx; k <= hiIdx; k += 1) {
            const t = (k - loIdx) / count;
            slices[k].pos.y += bridgeWorldH * bellCurve(t);
          }
        }
      }
    }

    // Measure loop closure gap
    const gapUnits = Math.round(Math.hypot(curX, curZ) * 100) / 100;
    const rawDeg = (((curHeading - startHeadingRad) * 180) / Math.PI) % 360;
    const normDeg = ((rawDeg + 540) % 360) - 180;
    const headingGapDeg = Math.round(normDeg);
    const isClosed = gapUnits <= 0.45 && Math.abs(headingGapDeg) <= 18;

    // Distribute sub-half-unit tolerance smoothly when closedLoop so seam snaps flush
    if (closedLoop && slices.length >= 4 && gapUnits > 1e-4 && gapUnits <= 0.65 && Math.abs(headingGapDeg) <= 22) {
      const dx = -curX;
      const dz = -curZ;
      const dy = slices[0].pos.y - slices[slices.length - 1].pos.y;
      const last = slices.length - 1;
      for (let i = 0; i <= last; i += 1) {
        const ratio = i / last;
        slices[i].pos.x += dx * ratio;
        slices[i].pos.z += dz * ratio;
        slices[i].pos.y = Math.max(0, slices[i].pos.y + dy * ratio);
      }
    }

    return {
      pieces,
      slices,
      pieceSpans,
      endState: { x: curX, z: curZ, baseMm: curBaseMm, headingRad: curHeading },
      closureInfo: {
        gapUnits,
        headingGapDeg,
        isClosed,
      },
    };
  }

  /**
   * Computes needed pieces (saddle down + turns + quantized straights) to close ANY open modular track back to (0, 0, startHeading).
   */
  function autoCompleteLoopPieces(rawPieces, startHeadingDeg = 0) {
    const base = (rawPieces || []).map((p, i) => normalizePiece(p, i));
    if (!base.length) {
      return PRESETS[0].pieces.map((p, i) => normalizePiece(p, i));
    }
    const out = base.map((p) => ({ ...p }));
    const R = CURVE_RADIUS_MM / UNIT_MM;
    const startRad = (startHeadingDeg * Math.PI) / 180;

    const pushStraightUnits = (units) => {
      let rem = Math.max(0, Math.round(units * 4) / 4);
      while (rem >= 0.99) {
        out.push(normalizePiece({ pieceType: "straight", fraction: "1", dir: "none" }, out.length));
        rem -= 1;
      }
      if (rem >= 0.74) {
        out.push(normalizePiece({ pieceType: "straight", fraction: "3/4", dir: "none" }, out.length));
        rem -= 0.75;
      }
      if (rem >= 0.49) {
        out.push(normalizePiece({ pieceType: "straight", fraction: "1/2", dir: "none" }, out.length));
        rem -= 0.5;
      }
      if (rem >= 0.24) {
        out.push(normalizePiece({ pieceType: "straight", fraction: "1/4", dir: "none" }, out.length));
      }
    };

    const pushTurnQuarterSteps = (quarters, dir) => {
      let q = Math.round(Math.abs(quarters));
      while (q >= 4) {
        out.push(normalizePiece({ pieceType: "curve", fraction: "1", dir }, out.length));
        q -= 4;
      }
      if (q === 3) out.push(normalizePiece({ pieceType: "curve", fraction: "3/4", dir }, out.length));
      else if (q === 2) out.push(normalizePiece({ pieceType: "curve", fraction: "1/2", dir }, out.length));
      else if (q === 1) out.push(normalizePiece({ pieceType: "curve", fraction: "1/4", dir }, out.length));
    };

    const localState = () => {
      const sim = assemblePieces(out, { closedLoop: false, startHeadingDeg });
      const { x, z, baseMm, headingRad } = sim.endState;
      const cos0 = Math.cos(-startRad);
      const sin0 = Math.sin(-startRad);
      const u = x * cos0 - z * sin0;
      const v = x * sin0 + z * cos0;
      const relDeg = ((((headingRad - startRad) * 180) / Math.PI) % 360 + 540) % 360 - 180;
      return { sim, u, v, baseMm, relDeg };
    };

    // 1. Return any elevated deck back to ground level first
    let st = localState();
    while (st.baseMm >= 45 && out.length < 140) {
      out.push(normalizePiece({ pieceType: "saddle_down_9", fraction: "1", dir: "none" }, out.length));
      st = localState();
    }
    if (st.sim.closureInfo.isClosed) return out;

    // 2. Snap non-orthogonal 45° headings onto 90° cardinal grid
    const mod90 = ((Math.round(st.relDeg / 45) * 45) % 90 + 90) % 90;
    if (mod90 === 45) {
      pushTurnQuarterSteps(1, st.relDeg >= 0 ? "right" : "left");
      st = localState();
    }

    // 3. Bring state into canonical return corridor: relDeg ≈ ±180°, u >= 0, |v| >= 2R
    const card = ((Math.round(st.relDeg / 90) * 90) % 360 + 360) % 360; // 0, 90, 180, 270
    if (card === 0) {
      if (Math.abs(st.v) <= 0.3 && st.u <= -0.2) {
        pushStraightUnits(-st.u);
        return out;
      }
      if (st.u < 0.5) pushStraightUnits(0.75 - st.u);
      st = localState();
      // Turn 90° away from v=0 so |v| >= 2R after turning to 180°
      if (st.v >= 0) {
        pushTurnQuarterSteps(2, "right"); // heading -> +90° (+v)
        st = localState();
        if (st.v < R) pushStraightUnits(R - st.v + 0.25);
        pushTurnQuarterSteps(2, "right"); // heading -> 180°, v >= 2R
      } else {
        pushTurnQuarterSteps(2, "left"); // heading -> -90° (-v)
        st = localState();
        if (st.v > -R) pushStraightUnits(st.v + R + 0.25);
        pushTurnQuarterSteps(2, "left"); // heading -> 180°, v <= -2R
      }
    } else if (card === 90) {
      // Facing +v
      if (st.u < -R + 0.25) {
        // Need u >= 0 after turning +90° to 180° -> turn -90° to 0° first, advance u, then loop
        pushTurnQuarterSteps(2, "left");
        st = localState();
        if (st.u < 0.5) pushStraightUnits(0.75 - st.u);
        pushTurnQuarterSteps(2, "right");
        st = localState();
      }
      // Ensure after turning right (+90° -> 180°, which adds +R to v), |v + R| >= 2R or v + R <= -2R
      if (st.v + R > -2 * R + 0.12 && st.v < R - 0.12) {
        pushStraightUnits(R - st.v);
      }
      pushTurnQuarterSteps(2, "right"); // now at 180°
    } else if (card === 270) {
      // Facing -v
      if (st.u < -R + 0.25) {
        pushTurnQuarterSteps(2, "right");
        st = localState();
        if (st.u < 0.5) pushStraightUnits(0.75 - st.u);
        pushTurnQuarterSteps(2, "left");
        st = localState();
      }
      if (st.v - R < 2 * R - 0.12 && st.v > -R + 0.12) {
        pushStraightUnits(st.v + R);
      }
      pushTurnQuarterSteps(2, "left"); // now at 180°
    }

    // 4. Now relDeg ≈ 180° (facing -u). If u < 0 or |v| < 2R - 0.15, widen corridor once
    st = localState();
    if (st.u < 0) {
      // Overshot u=0 while facing -u: U-turn to +u, pass 0, U-turn back
      const dir = st.v >= 0 ? "right" : "left";
      pushTurnQuarterSteps(4, dir);
      pushStraightUnits(-st.u + 1.0);
      pushTurnQuarterSteps(4, dir);
      st = localState();
    }
    if (Math.abs(st.v) < 2 * R - 0.15) {
      if (st.v >= 0) {
        pushTurnQuarterSteps(2, "left"); // -> +90° (+v)
        pushStraightUnits(2 * R - st.v);
        pushTurnQuarterSteps(2, "right"); // -> 180°
      } else {
        pushTurnQuarterSteps(2, "right"); // -> -90° (-v)
        pushStraightUnits(2 * R + st.v);
        pushTurnQuarterSteps(2, "left"); // -> 180°
      }
      st = localState();
      if (st.u < 0) {
        pushTurnQuarterSteps(4, st.v >= 0 ? "right" : "left");
        pushStraightUnits(-st.u + 1.0);
        pushTurnQuarterSteps(4, st.v >= 0 ? "right" : "left");
        st = localState();
      }
    }

    // 5. Final exact stadium closure from (u >= 0, |v| >= 2R, heading = 180°) -> (0, 0, heading = 0°)!
    if (st.u > 0.12) pushStraightUnits(st.u);
    st = localState();
    const extraV = Math.abs(st.v) - 2 * R;
    if (st.v >= 0) {
      if (extraV <= 0.18) {
        pushTurnQuarterSteps(4, "right");
      } else {
        pushTurnQuarterSteps(2, "right");
        pushStraightUnits(extraV);
        pushTurnQuarterSteps(2, "right");
      }
    } else {
      if (extraV <= 0.18) {
        pushTurnQuarterSteps(4, "left");
      } else {
        pushTurnQuarterSteps(2, "left");
        pushStraightUnits(extraV);
        pushTurnQuarterSteps(2, "left");
      }
    }
    return out;
  }

  /**
   * Fallback converter when legacy AI analysis only returned segments without track3d.pieces
   */
  function inferPieceFromLegacySegment(seg) {
    const text = String((seg && seg.label) || "") + " " + String((seg && seg.rawName) || "") + " " + String((seg && seg.note) || "");
    const fracMatch = text.match(/\b(1\/4|1\/2|3\/4)\b/);
    const fraction = fracMatch ? fracMatch[1] : "1";
    const dir = seg && seg.type === "left_turn" ? "left" : "right";

    if (/60\s*[°度]\s*坡弯|bank\s*60/i.test(text)) return { pieceType: "bank_60", fraction, dir, label: seg.label };
    if (/45\s*[°度]\s*坡弯|bank\s*45/i.test(text)) return { pieceType: "bank_45", fraction, dir, label: seg.label };
    if (/30\s*[°度]\s*坡弯|bank\s*30/i.test(text)) return { pieceType: "bank_30", fraction, dir, label: seg.label };
    if (/角弯|折角|digital/i.test(text)) return { pieceType: "digital_curve", fraction: fracMatch ? fraction : "1/2", dir, label: seg.label };
    if (/XL\s*马鞍|大马鞍/i.test(text)) return { pieceType: "saddle_xl", fraction, dir: "none", label: seg.label };
    if (/11\s*[°度]?\s*上马鞍|11上/i.test(text)) return { pieceType: "saddle_up_11", fraction, dir: "none", label: seg.label };
    if (/11\s*[°度]?\s*下马鞍|11下/i.test(text)) return { pieceType: "saddle_down_11", fraction, dir: "none", label: seg.label };
    if (/9\s*[°度]?\s*上马鞍|9上/i.test(text)) return { pieceType: "saddle_up_9", fraction, dir: "none", label: seg.label };
    if (/9\s*[°度]?\s*下马鞍|9下/i.test(text)) return { pieceType: "saddle_down_9", fraction, dir: "none", label: seg.label };
    if (/超级\s*BA|大\s*BA/i.test(text)) return { pieceType: "big_ba", fraction, dir: "none", label: seg.label };
    if (/超级\s*AB|大\s*AB/i.test(text)) return { pieceType: "big_ab", fraction, dir: "none", label: seg.label };
    if (/\bBA\b|ba坡/i.test(text)) return { pieceType: "ba", fraction, dir: "none", label: seg.label };
    if (/\bAB\b|ab坡/i.test(text)) return { pieceType: "ab", fraction, dir: "none", label: seg.label };
    if (/龙脊|龙背/i.test(text)) return { pieceType: "dragon_back", fraction, dir: "none", label: seg.label };
    if (/馒头/i.test(text)) return { pieceType: "mantou", fraction, dir: "none", label: seg.label };
    if (/立体波浪|搓板/i.test(text)) return { pieceType: "wave_3d", fraction, dir: "none", label: seg.label };
    if (/平面波浪|波浪/i.test(text)) return { pieceType: "wave_2d", fraction, dir: "none", label: seg.label };
    if (/换道|彩虹|立交|跨桥/i.test(text) || (seg && seg.type === "transition")) {
      return { pieceType: "lane_changer", fraction: "1", dir: "none", label: seg && seg.label ? seg.label : "换道桥" };
    }
    if (seg && seg.type === "u_turn") return { pieceType: "curve", fraction: "1", dir: "right", label: seg.label };
    if (seg && seg.type === "left_turn") return { pieceType: "curve", fraction: "1/2", dir: "left", label: seg.label };
    if (seg && seg.type === "right_turn") return { pieceType: "curve", fraction: "1/2", dir: "right", label: seg.label };
    if (seg && seg.type === "jump") return { pieceType: "dragon_back", fraction: "1", dir: "none", label: seg.label };
    return { pieceType: "straight", fraction, dir: "none", label: seg && seg.label ? seg.label : "" };
  }

  function buildTrackSpecFromAnalysis(analysis, options = {}) {
    const laneColors = resolveLaneColors(analysis && analysis.laneOrder);
    let pieces = [];
    let closedLoop = true;
    let startHeadingDeg = 0;

    if (analysis && analysis.track3d && Array.isArray(analysis.track3d.pieces) && analysis.track3d.pieces.length >= 2) {
      closedLoop = analysis.track3d.closedLoop !== false;
      startHeadingDeg = safeNum(analysis.track3d.startHeadingDeg, 0);
      pieces = analysis.track3d.pieces.map((p, idx) => normalizePiece(p, idx));
    } else if (analysis && Array.isArray(analysis.segments) && analysis.segments.length) {
      pieces.push(normalizePiece({ pieceType: "start", fraction: "1", dir: "none", label: "起点" }, 0));
      analysis.segments.forEach((seg, idx) => {
        pieces.push(normalizePiece(inferPieceFromLegacySegment(seg), idx + 1));
      });
      pieces.push(normalizePiece({ pieceType: "finish", fraction: "1", dir: "none", label: "终点" }, pieces.length));
    }

    return {
      name: options.name || "AI 初装五轨赛道",
      closedLoop,
      startHeadingDeg,
      laneColors,
      pieces,
    };
  }

  function buildTrackSpecFromPieces(rawPieces, options = {}) {
    return {
      name: options.name || "五轨积木赛道",
      closedLoop: options.closedLoop !== false,
      startHeadingDeg: safeNum(options.startHeadingDeg, 0),
      laneColors: resolveLaneColors(options.laneOrder),
      pieces: (rawPieces || []).map((p, idx) => normalizePiece(p, idx)),
    };
  }

  function buildTrackSpecFromPreset(presetId) {
    const preset = PRESETS.find((item) => item.id === presetId) || PRESETS[0];
    return {
      id: preset.id,
      name: preset.name,
      subtitle: preset.subtitle,
      closedLoop: preset.closedLoop,
      startHeadingDeg: preset.startHeadingDeg || 0,
      laneColors: resolveLaneColors(preset.laneOrder),
      pieces: preset.pieces.map((p, idx) => normalizePiece(p, idx)),
    };
  }

  function subVec(a, b) {
    return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
  }
  function addVec(a, b) {
    return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
  }
  function scaleVec(a, s) {
    return { x: a.x * s, y: a.y * s, z: a.z * s };
  }
  function crossVec(a, b) {
    return {
      x: a.y * b.z - a.z * b.y,
      y: a.z * b.x - a.x * b.z,
      z: a.x * b.y - a.y * b.x,
    };
  }
  function normVec(a, fallback = { x: 1, y: 0, z: 0 }) {
    const l = Math.hypot(a.x, a.y, a.z);
    return l > 1e-7 ? { x: a.x / l, y: a.y / l, z: a.z / l } : fallback;
  }

  /**
   * Builds full 5-lane 3D mesh from modular trackSpec.
   */
  function buildTrackMesh(trackSpec, options = {}) {
    const rawPieces = Array.isArray(trackSpec && trackSpec.pieces) ? trackSpec.pieces : [];
    const closedLoop = trackSpec ? trackSpec.closedLoop !== false : true;
    const startHeadingDeg = safeNum(trackSpec && trackSpec.startHeadingDeg, 0);
    const selectedPieceIndex = Number.isInteger(options.selectedPieceIndex) ? options.selectedPieceIndex : -1;
    const laneColors = Array.isArray(trackSpec && trackSpec.laneColors) && trackSpec.laneColors.length === 5
      ? trackSpec.laneColors
      : resolveLaneColors([]);

    const assembled = assemblePieces(rawPieces, { closedLoop, startHeadingDeg });
    const { pieces, slices, pieceSpans, closureInfo } = assembled;

    if (slices.length < 2) {
      return {
        name: (trackSpec && trackSpec.name) || "空赛道",
        closedLoop,
        laneColors,
        bounds: { minX: -4, maxX: 4, minY: 0, maxY: 1, minZ: -3, maxZ: 3, radius: 5 },
        slices: [],
        shadows: [],
        piers: [],
        quads: [],
        seams: [],
        callouts: [],
        closureInfo,
        stats: { pieceCount: pieces.length, sliceCount: 0, maxHeightMm: 0, bankCount: 0, obstacleCount: 0, laneCount: 5 },
      };
    }

    // Center mesh around XZ bounding box midpoint
    let minX = Infinity, maxX = -Infinity, minY = 0, maxY = 0.6, minZ = Infinity, maxZ = -Infinity;
    for (const s of slices) {
      minX = Math.min(minX, s.pos.x);
      maxX = Math.max(maxX, s.pos.x);
      maxY = Math.max(maxY, s.pos.y + 0.8);
      minZ = Math.min(minZ, s.pos.z);
      maxZ = Math.max(maxZ, s.pos.z);
    }
    const cx = (minX + maxX) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    for (const s of slices) {
      s.pos.x -= cx;
      s.pos.z -= cz;
    }
    minX -= cx; maxX -= cx; minZ -= cz; maxZ -= cz;

    const trackWidth = (TRACK_WIDTH_MM / UNIT_MM) * 0.86;
    const halfWidth = trackWidth * 0.5;
    const laneWidth = trackWidth / 5;
    const deckThick = 0.068;
    const outerWallH = (WALL_HEIGHT_MM * VERT_VISUAL_SCALE) / UNIT_MM;
    const innerDividerH = outerWallH * 0.52;
    const wallThick = 0.036;
    const up = { x: 0, y: 1, z: 0 };

    // Build cross-section frames
    for (let i = 0; i < slices.length; i += 1) {
      const prev = i > 0 ? slices[i - 1] : (closedLoop && closureInfo.isClosed ? slices[slices.length - 2] : slices[0]);
      const next = i < slices.length - 1 ? slices[i + 1] : (closedLoop && closureInfo.isClosed ? slices[1] : slices[slices.length - 1]);
      const rawDelta = subVec(next.pos, prev.pos);
      const fallbackT = { x: Math.cos(slices[i].heading), y: 0, z: Math.sin(slices[i].heading) };
      const T = Math.hypot(rawDelta.x, rawDelta.y, rawDelta.z) > 1e-5 ? normVec(rawDelta, fallbackT) : fallbackT;
      const flatR = normVec(crossVec(T, up), { x: -Math.sin(slices[i].heading), y: 0, z: Math.cos(slices[i].heading) });
      const flatN = normVec(crossVec(flatR, T), up);

      // Inward banking: left turn raises right (+R) outer edge -> +bankRad; right turn raises left (-R) outer edge -> -bankRad
      const bankMagRad = (Math.abs(slices[i].bankDeg) * Math.PI) / 180;
      const signedBank = slices[i].turnDir === "right" ? -bankMagRad : bankMagRad;
      const cosB = Math.cos(signedBank);
      const sinB = Math.sin(signedBank);
      const R = normVec(addVec(scaleVec(flatR, cosB), scaleVec(flatN, sinB)), flatR);
      const N = normVec(crossVec(R, T), flatN);

      // Pivot bank around inner edge so inner lane stays flush with base height & outer lane rises full W*sin(bank)!
      const bankCenterLift = halfWidth * Math.sin(bankMagRad);
      const centerTop = {
        x: slices[i].pos.x,
        y: Math.max(deckThick + 0.012, slices[i].pos.y + deckThick + bankCenterLift),
        z: slices[i].pos.z,
      };
      maxY = Math.max(maxY, centerTop.y + bankCenterLift + outerWallH + 0.3);

      slices[i].T = T;
      slices[i].R = R;
      slices[i].N = N;
      slices[i].centerTop = centerTop;
      slices[i].topPts = [];
      slices[i].botPts = [];
      for (let lane = 0; lane <= 5; lane += 1) {
        const offset = -halfWidth + lane * laneWidth;
        const deckTop = addVec(centerTop, scaleVec(R, offset));
        const deckBot = addVec(deckTop, scaleVec(N, -deckThick));
        slices[i].topPts.push(deckTop);
        slices[i].botPts.push(deckBot);
      }
      slices[i].leftWallTop = addVec(slices[i].topPts[0], scaleVec(N, outerWallH));
      slices[i].rightWallTop = addVec(slices[i].topPts[5], scaleVec(N, outerWallH));
      slices[i].leftOuterWallTop = addVec(slices[i].leftWallTop, scaleVec(R, -wallThick));
      slices[i].rightOuterWallTop = addVec(slices[i].rightWallTop, scaleVec(R, wallThick));
      slices[i].leftOuterBot = addVec(slices[i].botPts[0], scaleVec(R, -wallThick));
      slices[i].rightOuterBot = addVec(slices[i].botPts[5], scaleVec(R, wallThick));
    }

    const quads = [];
    const shadows = [];
    const seams = [];

    function pushQuad(v0, v1, v2, v3, color, layer, extra = {}) {
      const e1 = subVec(v1, v0);
      const e2 = subVec(v3, v0);
      const normal = normVec(crossVec(e1, e2), up);
      quads.push({
        vertices: [v0, v1, v2, v3],
        normal,
        color,
        strokeColor: extra.strokeColor || "",
        layer,
        twoSided: Boolean(extra.twoSided),
        pieceIndex: extra.pieceIndex != null ? extra.pieceIndex : -1,
        selected: Boolean(extra.selected),
      });
    }

    for (let i = 0; i < slices.length - 1; i += 1) {
      const a = slices[i];
      const b = slices[i + 1];
      const pIdx = b.pieceIndex;
      const pType = b.pieceType;
      const pMeta = pieceMeta(pType);
      const isSelected = pIdx === selectedPieceIndex;
      const isStart = pType === "start" && b.u <= 0.45;
      const isFinish = pType === "finish" && b.u >= 0.55;
      const isChanger = pType === "lane_changer" && b.u >= 0.3 && b.u <= 0.7;

      // Ground shadow
      shadows.push([
        { x: a.topPts[0].x, y: 0.004, z: a.topPts[0].z },
        { x: b.topPts[0].x, y: 0.004, z: b.topPts[0].z },
        { x: b.topPts[5].x, y: 0.004, z: b.topPts[5].z },
        { x: a.topPts[5].x, y: 0.004, z: a.topPts[5].z },
      ]);

      const skirtColor = isSelected ? "#3a5a66" : "#21313a";
      const wallColor = isSelected
        ? "#c2f279"
        : (pType !== "straight" && pType !== "curve" ? pMeta.badgeColor : "#637f8c");
      const capColor = isSelected ? "#e9f9c2" : (b.isDigitalVertex ? "#fbbf24" : "#9cb9c5");

      pushQuad(a.leftOuterBot, b.leftOuterBot, b.leftOuterWallTop, a.leftOuterWallTop, skirtColor, "skirt", { twoSided: true, pieceIndex: pIdx, selected: isSelected });
      pushQuad(b.rightOuterBot, a.rightOuterBot, a.rightOuterWallTop, b.rightOuterWallTop, skirtColor, "skirt", { twoSided: true, pieceIndex: pIdx, selected: isSelected });

      pushQuad(a.topPts[0], b.topPts[0], b.leftWallTop, a.leftWallTop, wallColor, "wall", { twoSided: true, strokeColor: capColor, pieceIndex: pIdx, selected: isSelected });
      pushQuad(b.topPts[5], a.topPts[5], a.rightWallTop, b.rightWallTop, wallColor, "wall", { twoSided: true, strokeColor: capColor, pieceIndex: pIdx, selected: isSelected });

      pushQuad(a.leftOuterWallTop, b.leftOuterWallTop, b.leftWallTop, a.leftWallTop, capColor, "wall", { twoSided: true, pieceIndex: pIdx, selected: isSelected });
      pushQuad(a.rightWallTop, b.rightWallTop, b.rightOuterWallTop, a.rightOuterWallTop, capColor, "wall", { twoSided: true, pieceIndex: pIdx, selected: isSelected });

      for (let lane = 0; lane < 5; lane += 1) {
        let color = laneColors[lane].color;
        if (isFinish) {
          color = (i + lane) % 2 === 0 ? "#182126" : "#f1f5f9";
        } else if (isChanger) {
          color = laneColors[(4 - lane)].color;
        }
        pushQuad(
          a.topPts[lane],
          b.topPts[lane],
          b.topPts[lane + 1],
          a.topPts[lane + 1],
          color,
          isStart || isFinish ? "marker" : "lane",
          { twoSided: true, pieceIndex: pIdx, selected: isSelected },
        );

        if (lane >= 1 && lane <= 4) {
          const aDivTop = addVec(a.topPts[lane], scaleVec(a.N, innerDividerH));
          const bDivTop = addVec(b.topPts[lane], scaleVec(b.N, innerDividerH));
          pushQuad(a.topPts[lane], b.topPts[lane], bDivTop, aDivTop, "#324650", "divider", { twoSided: true, pieceIndex: pIdx });
        }
      }

      if (b.isSeam || b.isDigitalVertex) {
        seams.push({
          a: addVec(b.topPts[0], scaleVec(b.N, 0.008)),
          b: addVec(b.topPts[5], scaleVec(b.N, 0.008)),
          isDigital: b.isDigitalVertex,
          selected: isSelected,
        });
      }
    }

    // Support piers under elevated bridges AND under outer side of steep 30°/45°/60° banked curves
    const piers = [];
    for (let i = 2; i < slices.length - 1; i += 4) {
      const s = slices[i];
      const leftH = s.botPts[1].y;
      const rightH = s.botPts[4].y;
      if (Math.max(leftH, rightH) < 0.22) continue;

      let blockedBelow = false;
      for (let j = 0; j < slices.length; j += 2) {
        if (Math.abs(i - j) <= 6) continue;
        const other = slices[j];
        if (other.centerTop.y >= Math.max(leftH, rightH) - 0.12) continue;
        if (Math.hypot(other.pos.x - s.pos.x, other.pos.z - s.pos.z) < trackWidth * 0.78) {
          blockedBelow = true;
          break;
        }
      }
      if (blockedBelow) continue;

      piers.push({
        topA: leftH >= 0.18 ? s.botPts[1] : null,
        botA: leftH >= 0.18 ? { x: s.botPts[1].x, y: 0, z: s.botPts[1].z } : null,
        topB: rightH >= 0.18 ? s.botPts[4] : null,
        botB: rightH >= 0.18 ? { x: s.botPts[4].x, y: 0, z: s.botPts[4].z } : null,
        radius: 0.055,
      });
    }

    // Build obstacle & selected-piece callouts
    const callouts = [];
    let bankCount = 0;
    let obstacleCount = 0;
    let maxHeightMm = 0;

    for (const s of slices) {
      const mm = Math.round(((s.centerTop.y - deckThick) * UNIT_MM) / VERT_VISUAL_SCALE);
      if (mm > maxHeightMm) maxHeightMm = mm;
    }

    for (const span of pieceSpans) {
      const piece = pieces[span.pieceIndex];
      const meta = pieceMeta(piece.pieceType);
      if (meta.bankDeg > 0) bankCount += 1;
      if (piece.pieceType !== "straight" && piece.pieceType !== "curve" && piece.pieceType !== "start" && piece.pieceType !== "finish") {
        obstacleCount += 1;
      }
      if (meta.peakHeightMm > maxHeightMm) maxHeightMm = meta.peakHeightMm;

      const isNotable = piece.pieceType !== "straight" && piece.pieceType !== "curve";
      const isSelected = span.pieceIndex === selectedPieceIndex;
      if (!isNotable && !isSelected) continue;

      const midSlice = slices[Math.floor((span.startSlice + span.endSlice) * 0.5)] || slices[span.startSlice];
      const fracTag = formatFractionTag(piece.fraction);
      const baseText = piece.label || meta.shortLabel;
      const text = isSelected
        ? ("#" + (span.pieceIndex + 1) + " " + baseText + (fracTag ? "·" + fracTag : ""))
        : (baseText + (fracTag && baseText.indexOf(fracTag) < 0 ? "·" + fracTag : ""));

      callouts.push({
        id: "C" + (span.pieceIndex + 1),
        pieceIndex: span.pieceIndex,
        selected: isSelected,
        label: text,
        badgeColor: isSelected ? "#c2f279" : meta.badgeColor,
        anchor: addVec(midSlice.centerTop, scaleVec(midSlice.N, outerWallH * 1.1)),
        head: addVec(midSlice.centerTop, scaleVec(midSlice.N, outerWallH * 1.1 + (isSelected ? 0.68 : 0.48))),
      });
    }

    const radius = Math.max(4.2, Math.hypot(maxX - minX, maxZ - minZ) * 0.56);

    return {
      name: (trackSpec && trackSpec.name) || "五轨积木 3D 赛道",
      closedLoop,
      laneColors,
      bounds: { minX, maxX, minY, maxY, minZ, maxZ, radius },
      pieces,
      pieceSpans,
      slices,
      shadows,
      piers,
      quads,
      seams,
      callouts,
      closureInfo,
      stats: {
        pieceCount: pieces.length,
        sliceCount: slices.length,
        maxHeightMm,
        bankCount,
        obstacleCount,
        laneCount: 5,
      },
    };
  }

  return {
    CURVE_RADIUS_MM,
    DEFAULT_LANE_COLORS,
    FRACTION_OPTIONS,
    PIECE_CATALOG,
    PIECE_CATEGORIES,
    PRESETS,
    TRACK_WIDTH_MM,
    UNIT_MM,
    assemblePieces,
    autoCompleteLoopPieces,
    buildTrackMesh,
    buildTrackSpecFromAnalysis,
    buildTrackSpecFromPieces,
    buildTrackSpecFromPreset,
    formatFractionTag,
    normalizePiece,
    parseFraction,
    pieceMeta,
    resolveLaneColors,
    samplePieceLocalProfile,
  };
});
