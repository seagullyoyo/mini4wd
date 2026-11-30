const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { schema, validateAnalysis } = require("../server.js");

const root = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const client = fs.readFileSync(path.join(root, "roadbook.js"), "utf8");

function route() {
  return {
    summary: "沿外侧保持稳定",
    risk: "low",
    pathPoints: [{ x: 0.2, y: 0.3 }, { x: 1.1, y: 0.5 }, null],
    segments: [
      { segmentId: "S01", lane: 2 },
      { segmentId: "missing", lane: 2 },
      { segmentId: "S01", lane: 6 },
    ],
  };
}

function analysis() {
  return {
    overview: "五轨赛道",
    directionEvidence: "起点至终点",
    start: { x: 0.1, y: 0.9, confidence: 0.9, evidence: "只有彩色起点线" },
    finish: { x: 0.8, y: 0.9, confidence: 0.9, evidence: "彩线带黑白格" },
    laneOrder: ["1道 蓝", "2道", "3道", "4道", "5道 白", "多余项"],
    segments: [
      { id: "S01", type: "straight", x: 0.5, y: 0.5, label: "直线", confidence: 0.9 },
      { id: "S01", type: "jump", x: 0.4, y: 0.4, label: "重复编号", confidence: 0.9 },
      { id: "S02", type: "jump", x: 2, y: 0.4, label: "越界点", confidence: 0.9 },
      { id: "S03", type: "u_turn", x: 0.3, y: 0.7, label: "U弯", confidence: 0.7 },
    ],
    longestStraightSegmentId: "not-a-segment",
    dangerousSegmentIds: ["S01", "missing", "S03", "S04", "S05"],
    cutInSegmentIds: ["S03", "missing"],
    uncertainAreas: [{ segmentId: "S03", reason: "标签不清" }, null, { segmentId: "missing" }],
    defensive: route(),
    aggressive: route(),
  };
}

test("roadbook UI selectors point to existing page elements", () => {
  const allIds = [...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
  const ids = new Set(allIds);
  const selectors = [...client.matchAll(/\$\("([^"]+)"\)/g)].map((match) => match[1]);
  for (const selector of selectors) assert.ok(ids.has(selector), "Missing roadbook element #" + selector);
  assert.equal(ids.size, allIds.length, "HTML ids must be unique");
});

test("roadbook scripts load after their user and storage dependencies", () => {
  const userStore = html.indexOf("<script src=\"user-store.js\"");
  const storage = html.indexOf("<script src=\"roadbook-storage.js\"");
  const roadbook = html.indexOf("<script src=\"roadbook.js\"");
  assert.ok(userStore >= 0 && userStore < storage && storage < roadbook);
});

test("Gemini schema leaves unknown lanes nullable and caps risk findings", () => {
  const segment = schema.properties.segments.items;
  assert.deepEqual(segment.properties.laneStart.type, ["integer", "null"]);
  assert.equal(schema.properties.dangerousSegmentIds.maxItems, 3);
  assert.equal(schema.properties.laneOrder.minItems, 5);
  assert.equal(schema.properties.laneOrder.maxItems, 5);
});

test("analysis validation removes duplicate, out-of-bounds, and orphan route data", () => {
  const result = validateAnalysis(analysis());
  assert.deepEqual(result.segments.map(({ id }) => id), ["S01", "S03"]);
  assert.equal(result.longestStraightSegmentId, "");
  assert.deepEqual(result.dangerousSegmentIds, ["S01", "S03"]);
  assert.deepEqual(result.cutInSegmentIds, ["S03"]);
  assert.deepEqual(result.uncertainAreas.map(({ segmentId }) => segmentId), ["S03"]);
  assert.equal(result.defensive.segments.length, 1);
  assert.deepEqual(result.defensive.pathPoints, [{ x: 0.2, y: 0.3 }]);
  assert.equal(result.laneOrder.length, 5);
});
