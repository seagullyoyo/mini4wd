(() => {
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
    },
    required: ["overview", "directionEvidence", "start", "finish", "laneOrder", "segments", "longestStraightSegmentId", "dangerousSegmentIds", "cutInSegmentIds", "uncertainAreas", "defensive", "aggressive"],
  };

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
    return data;
  }

  const api = { schema, validateAnalysis };
  globalThis.Mini4wdRoadbookSchema = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
