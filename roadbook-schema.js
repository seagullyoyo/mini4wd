(() => {
  const PIECE_TYPES = [
    "start",
    "finish",
    "straight",
    "curve",
    "digital_curve",
    "bank_30",
    "bank_45",
    "bank_60",
    "mantou",
    "dragon_back",
    "saddle_up_9",
    "saddle_down_9",
    "saddle_up_11",
    "saddle_down_11",
    "saddle_xl",
    "ab",
    "ba",
    "big_ab",
    "big_ba",
    "wave_3d",
    "wave_2d",
    "lane_changer",
  ];
  const PIECE_FRACTIONS = ["1", "3/4", "1/2", "1/4"];
  const PIECE_DIRS = ["none", "left", "right"];
  const CURVE_PIECE_SET = new Set(["curve", "digital_curve", "bank_30", "bank_45", "bank_60"]);
  const PIECE_TYPE_SET = new Set(PIECE_TYPES);
  const PIECE_FRACTION_SET = new Set(PIECE_FRACTIONS);
  const PIECE_DIR_SET = new Set(PIECE_DIRS);

  const point = {
    type: "object",
    properties: {
      x: { type: "number", minimum: 0, maximum: 1 },
      y: { type: "number", minimum: 0, maximum: 1 },
    },
    required: ["x", "y"],
  };
  const route = {
    type: "object",
    properties: {
      summary: { type: "string" },
      risk: { type: "string", enum: ["low", "medium", "high"] },
      pathPoints: { type: "array", items: point, maxItems: 120 },
      segments: {
        type: "array",
        maxItems: 160,
        items: {
          type: "object",
          properties: {
            segmentId: { type: "string" },
            lane: { type: "integer", minimum: 1, maximum: 5 },
            action: { type: "string", enum: ["hold", "change", "prepare", "caution"] },
            reason: { type: "string" },
            risk: { type: "string", enum: ["low", "medium", "high"] },
          },
          required: ["segmentId", "lane", "action", "reason", "risk"],
        },
      },
    },
    required: ["summary", "risk", "pathPoints", "segments"],
  };
  const schema = {
    type: "object",
    properties: {
      overview: { type: "string" },
      directionEvidence: { type: "string" },
      start: {
        type: "object",
        properties: { ...point.properties, confidence: { type: "number", minimum: 0, maximum: 1 }, evidence: { type: "string" } },
        required: ["x", "y", "confidence", "evidence"],
      },
      finish: {
        type: "object",
        properties: { ...point.properties, confidence: { type: "number", minimum: 0, maximum: 1 }, evidence: { type: "string" } },
        required: ["x", "y", "confidence", "evidence"],
      },
      laneOrder: { type: "array", items: { type: "string" }, minItems: 5, maxItems: 5 },
      segments: {
        type: "array",
        maxItems: 160,
        items: {
          type: "object",
          properties: {
            id: { type: "string" },
            type: { type: "string", enum: ["straight", "left_turn", "right_turn", "u_turn", "jump", "transition", "unknown"] },
            label: { type: "string" },
            rawName: { type: "string" },
            ...point.properties,
            confidence: { type: "number", minimum: 0, maximum: 1 },
            laneStart: { type: ["integer", "null"], minimum: 1, maximum: 5 },
            laneEnd: { type: ["integer", "null"], minimum: 1, maximum: 5 },
            relativeLength: { type: "number", minimum: 0, maximum: 1 },
            risk: { type: "string", enum: ["low", "medium", "high", "unknown"] },
            note: { type: "string" },
          },
          required: ["id", "type", "label", "rawName", "x", "y", "confidence", "laneStart", "laneEnd", "relativeLength", "risk", "note"],
        },
      },
      longestStraightSegmentId: { type: "string" },
      dangerousSegmentIds: { type: "array", items: { type: "string" }, maxItems: 3 },
      cutInSegmentIds: { type: "array", items: { type: "string" }, maxItems: 40 },
      uncertainAreas: {
        type: "array",
        maxItems: 40,
        items: {
          type: "object",
          properties: {
            segmentId: { type: "string" },
            reason: { type: "string" },
            confidence: { type: "number", minimum: 0, maximum: 1 },
          },
          required: ["segmentId", "reason", "confidence"],
        },
      },
      defensive: route,
      aggressive: route,
      track3d: {
        type: "object",
        properties: {
          closedLoop: { type: "boolean" },
          startHeadingDeg: { type: "number", minimum: -180, maximum: 360 },
          pieces: {
            type: "array",
            maxItems: 160,
            items: {
              type: "object",
              properties: {
                pieceType: { type: "string", enum: PIECE_TYPES },
                fraction: { type: "string", enum: PIECE_FRACTIONS },
                dir: { type: "string", enum: PIECE_DIRS },
                label: { type: "string" },
              },
              required: ["pieceType", "fraction", "dir"],
            },
          },
        },
        required: ["closedLoop", "pieces"],
      },
    },
    required: ["overview", "directionEvidence", "start", "finish", "laneOrder", "segments", "longestStraightSegmentId", "dangerousSegmentIds", "cutInSegmentIds", "uncertainAreas", "defensive", "aggressive"],
  };

  function clampNumber(value, min, max, fallback) {
    const num = Number(value);
    if (!Number.isFinite(num)) return fallback;
    return Math.max(min, Math.min(max, num));
  }

  function normalizeFraction(raw) {
    const str = String(raw == null ? "1" : raw).trim();
    if (PIECE_FRACTION_SET.has(str)) return str;
    const num = Number(str);
    if (Number.isFinite(num)) {
      if (num <= 0.31) return "1/4";
      if (num <= 0.62) return "1/2";
      if (num <= 0.87) return "3/4";
    }
    return "1";
  }

  function validateAnalysis(data) {
    if (!data || !Array.isArray(data.segments) || !data.defensive || !data.aggressive) {
      throw new Error("模型返回的路书结构不完整。");
    }
    const seenIds = new Set();
    data.segments = data.segments.filter((segment) => {
      if (!segment || typeof segment.id !== "string" || !segment.id || seenIds.has(segment.id)) return false;
      const validPoint = Number.isFinite(segment.x) && Number.isFinite(segment.y) &&
        segment.x >= 0 && segment.x <= 1 && segment.y >= 0 && segment.y <= 1;
      if (validPoint) seenIds.add(segment.id);
      return validPoint;
    });
    const segmentIds = new Set(data.segments.map((segment) => segment.id));
    for (const routeName of ["defensive", "aggressive"]) {
      data[routeName].segments = (Array.isArray(data[routeName].segments) ? data[routeName].segments : [])
        .filter((segment) => segment && segmentIds.has(segment.segmentId) && segment.lane >= 1 && segment.lane <= 5);
      data[routeName].pathPoints = (Array.isArray(data[routeName].pathPoints) ? data[routeName].pathPoints : [])
        .filter((item) => item && Number.isFinite(item.x) && Number.isFinite(item.y) &&
          item.x >= 0 && item.x <= 1 && item.y >= 0 && item.y <= 1);
    }
    data.dangerousSegmentIds = (Array.isArray(data.dangerousSegmentIds) ? data.dangerousSegmentIds : [])
      .filter((id) => segmentIds.has(id)).slice(0, 3);
    data.cutInSegmentIds = (Array.isArray(data.cutInSegmentIds) ? data.cutInSegmentIds : [])
      .filter((id) => segmentIds.has(id));
    data.uncertainAreas = (Array.isArray(data.uncertainAreas) ? data.uncertainAreas : [])
      .filter((item) => item && segmentIds.has(item.segmentId));
    if (!segmentIds.has(data.longestStraightSegmentId)) data.longestStraightSegmentId = "";
    data.laneOrder = Array.isArray(data.laneOrder) ? data.laneOrder.slice(0, 5).map((value) => String(value).slice(0, 60)) : [];

    if (data.track3d && Array.isArray(data.track3d.pieces)) {
      const pieces = data.track3d.pieces
        .filter((item) => item && typeof item === "object")
        .slice(0, 160)
        .map((item) => {
          const pieceType = PIECE_TYPE_SET.has(item.pieceType) ? item.pieceType : "straight";
          const fraction = normalizeFraction(item.fraction);
          let dir = PIECE_DIR_SET.has(item.dir) ? item.dir : "none";
          if (CURVE_PIECE_SET.has(pieceType) && dir === "none") dir = "right";
          if (!CURVE_PIECE_SET.has(pieceType)) dir = "none";
          return {
            pieceType,
            fraction,
            dir,
            ...(item.label ? { label: String(item.label).slice(0, 40) } : {}),
          };
        });
      if (pieces.length >= 2) {
        data.track3d = {
          closedLoop: Boolean(data.track3d.closedLoop),
          startHeadingDeg: clampNumber(data.track3d.startHeadingDeg, -180, 360, 0),
          pieces,
        };
      } else {
        delete data.track3d;
      }
    } else if (data.track3d !== undefined) {
      delete data.track3d;
    }
    return data;
  }

  const api = { PIECE_TYPES, PIECE_FRACTIONS, PIECE_DIRS, schema, validateAnalysis };
  globalThis.Mini4wdRoadbookSchema = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
