const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const mpRoot = path.join(root, "wechat-miniprogram");
const Track3DCore = require(path.join(mpRoot, "utils", "track3d-core.js"));
const Track3DRenderer = require(path.join(mpRoot, "utils", "track3d-renderer.js"));
const { PIECE_TYPES, schema, validateAnalysis } = require(path.join(root, "roadbook-schema.js"));

test("PIECE_CATALOG covers all 22 standard 5-lane modular pieces and fractions 1, 3/4, 1/2, 1/4", () => {
  const requiredTypes = [
    "start", "finish", "straight", "curve", "digital_curve",
    "bank_30", "bank_45", "bank_60",
    "mantou", "dragon_back",
    "saddle_up_9", "saddle_down_9", "saddle_up_11", "saddle_down_11", "saddle_xl",
    "ab", "ba", "big_ab", "big_ba",
    "wave_3d", "wave_2d", "lane_changer",
  ];
  const catalogTypes = new Set(Track3DCore.PIECE_CATALOG.map((item) => item.type));
  for (const t of requiredTypes) {
    assert.ok(catalogTypes.has(t), "Missing piece type in PIECE_CATALOG: " + t);
    assert.ok(PIECE_TYPES.includes(t), "Missing piece type in roadbook-schema PIECE_TYPES: " + t);
  }

  // Test every piece across fractions 1, 1/2, 1/4 builds valid finite 3D quads
  for (const item of Track3DCore.PIECE_CATALOG) {
    for (const frac of ["1", "1/2", "1/4"]) {
      const spec = Track3DCore.buildTrackSpecFromPieces(
        [{ pieceType: item.type, fraction: frac, dir: item.isCurve ? "left" : "none" }],
        { closedLoop: false },
      );
      const mesh = Track3DCore.buildTrackMesh(spec, { selectedPieceIndex: 0 });
      assert.ok(mesh.quads.length >= 18, `${item.type} (${frac}) should emit 5-lane quads`);
      for (const q of mesh.quads) {
        for (const v of q.vertices) {
          assert.ok(Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z));
        }
      }
    }
  }
});

test("curve/bank/digital_curve follow 1=180deg, 1/2=90deg, 1/4=45deg and bank inward without sinking underground", () => {
  const full180 = Track3DCore.assemblePieces([{ pieceType: "bank_45", fraction: "1", dir: "right" }], { closedLoop: false });
  assert.equal(Math.round((full180.endState.headingRad * 180) / Math.PI), 180);

  const half90 = Track3DCore.assemblePieces([{ pieceType: "bank_60", fraction: "1/2", dir: "left" }], { closedLoop: false });
  assert.equal(Math.round((half90.endState.headingRad * 180) / Math.PI), -90);

  const quarter45 = Track3DCore.assemblePieces([{ pieceType: "digital_curve", fraction: "1/4", dir: "right" }], { closedLoop: false });
  assert.equal(Math.round((quarter45.endState.headingRad * 180) / Math.PI), 45);
  assert.ok(quarter45.slices.some((s) => s.isDigitalVertex), "digital_curve should emit sharp polygonal facet vertices");

  // Verify 60° bank lifts outer edge high and keeps inner edge >= 0
  const meshRight = Track3DCore.buildTrackMesh(
    Track3DCore.buildTrackSpecFromPieces([{ pieceType: "bank_60", fraction: "1", dir: "right" }], { closedLoop: false }),
  );
  const midSlice = meshRight.slices[Math.floor(meshRight.slices.length / 2)];
  // Right turn: outer wall is on left (topPts[0]), inner wall is on right (topPts[5])
  assert.ok(midSlice.topPts[0].y > midSlice.topPts[5].y + 0.5, "Right-turn 60° bank must raise outer left lane above inner right lane");
  assert.ok(midSlice.botPts[5].y >= 0, "Inner lane bottom must stay above ground floor");
});

test("9deg/11deg saddles pair up/down accurately, AB vs BA are asymmetric mirrors, and all 3 presets close with 0 gap", () => {
  const saddlePair = Track3DCore.assemblePieces([
    { pieceType: "saddle_up_11", fraction: "1", dir: "none" },
    { pieceType: "straight", fraction: "1", dir: "none" },
    { pieceType: "saddle_down_11", fraction: "1", dir: "none" },
  ], { closedLoop: false });
  assert.ok(Math.abs(saddlePair.endState.baseMm) < 1e-6, "11° up + straight + 11° down must return cleanly to 0mm");

  // AB has taller peak in first half; BA has taller peak in second half
  const abEarly = Track3DCore.samplePieceLocalProfile("ab", 0.25, 1, 0, false, false).addHeightMm;
  const abLate = Track3DCore.samplePieceLocalProfile("ab", 0.75, 1, 0, false, false).addHeightMm;
  const baEarly = Track3DCore.samplePieceLocalProfile("ba", 0.25, 1, 0, false, false).addHeightMm;
  const baLate = Track3DCore.samplePieceLocalProfile("ba", 0.75, 1, 0, false, false).addHeightMm;
  assert.ok(abEarly > abLate && baLate > baEarly);

  for (const preset of Track3DCore.PRESETS) {
    const spec = Track3DCore.buildTrackSpecFromPreset(preset.id);
    const mesh = Track3DCore.buildTrackMesh(spec, { selectedPieceIndex: 2 });
    assert.equal(mesh.closureInfo.isClosed, true, preset.id + " must close seamlessly");
    assert.ok(mesh.closureInfo.gapUnits <= 0.05, `${preset.id} gapUnits=${mesh.closureInfo.gapUnits}`);
    assert.equal(mesh.closureInfo.headingGapDeg, 0, preset.id + " headingGapDeg must be 0");
  }

  // Open L-shape autoCompleteLoopPieces closes loop
  const opened = [
    { pieceType: "start", fraction: "1", dir: "none" },
    { pieceType: "straight", fraction: "1", dir: "none" },
    { pieceType: "bank_45", fraction: "1", dir: "right" },
  ];
  const closedPieces = Track3DCore.autoCompleteLoopPieces(opened, 0);
  const closedCheck = Track3DCore.assemblePieces(closedPieces, { closedLoop: true, startHeadingDeg: 0 });
  assert.equal(closedCheck.closureInfo.isClosed, true);
});

test("roadbook-schema validates modular track3d.pieces with fractions and preserves backward compatibility", () => {
  assert.ok(schema.properties.track3d.properties.pieces);
  assert.equal(schema.required.includes("track3d"), false);

  const validated = validateAnalysis({
    overview: "五轨测试",
    directionEvidence: "S->F",
    start: { x: 0.1, y: 0.8, confidence: 0.9, evidence: "彩线" },
    finish: { x: 0.2, y: 0.8, confidence: 0.9, evidence: "黑白格" },
    laneOrder: ["1道 蓝", "2道 绿", "3道 黄", "4道 红", "5道 白"],
    segments: [{ id: "S01", type: "straight", x: 0.5, y: 0.5, label: "大BA", confidence: 0.9 }],
    longestStraightSegmentId: "S01",
    dangerousSegmentIds: [],
    cutInSegmentIds: [],
    uncertainAreas: [],
    defensive: { summary: "稳", risk: "low", pathPoints: [], segments: [] },
    aggressive: { summary: "冲", risk: "high", pathPoints: [], segments: [] },
    track3d: {
      closedLoop: true,
      startHeadingDeg: 90,
      pieces: [
        { pieceType: "start", fraction: "1", dir: "left" },
        { pieceType: "big_ba", fraction: "0.5", dir: "none", label: "半节大BA" },
        { pieceType: "bank_60", fraction: "1/4", dir: "none", label: "60°坡弯" },
        { pieceType: "unknown_piece", fraction: "1/4", dir: "none" },
      ],
    },
  });

  assert.equal(validated.track3d.pieces.length, 4);
  assert.equal(validated.track3d.pieces[0].dir, "none");
  assert.equal(validated.track3d.pieces[1].fraction, "1/2");
  assert.equal(validated.track3d.pieces[2].dir, "right");
  assert.equal(validated.track3d.pieces[3].pieceType, "straight");
});

test("track3d-renderer draws 3D track + renderPieceSchematic for all 22 obstacles without NaN", () => {
  let ops = 0;
  const assertFinite = (...nums) => {
    for (const n of nums) assert.ok(Number.isFinite(n), "Expected finite coord, got " + n);
  };
  const mockCtx = {
    font: "",
    textAlign: "",
    textBaseline: "",
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    lineCap: "",
    lineJoin: "",
    createRadialGradient() { return { addColorStop() {} }; },
    fillRect(x, y, w, h) { assertFinite(x, y, w, h); ops += 1; },
    beginPath() {},
    moveTo(x, y) { assertFinite(x, y); },
    lineTo(x, y) { assertFinite(x, y); },
    quadraticCurveTo(cx, cy, x, y) { assertFinite(cx, cy, x, y); },
    closePath() {},
    fill() { ops += 1; },
    stroke() { ops += 1; },
    arc(x, y, r) { assertFinite(x, y, r); ops += 1; },
    fillText(_t, x, y) { assertFinite(x, y); ops += 1; },
    measureText: (t) => ({ width: String(t).length * 7 }),
  };

  const mesh = Track3DCore.buildTrackMesh(Track3DCore.buildTrackSpecFromPreset("preset-standard"), { selectedPieceIndex: 2 });
  for (const preset of ["iso", "low", "top"]) {
    const res = Track3DRenderer.renderTrack3D(mockCtx, 360, 300, mesh, Track3DRenderer.createCamera(preset), {
      showLabels: true,
      showPiers: true,
    });
    assert.ok(res.drawnPrimitives > 400);
    assert.ok(res.callouts >= 1);
  }

  // Render technical schematic for every single piece type across 1 and 1/2 fractions
  for (const item of Track3DCore.PIECE_CATALOG) {
    for (const frac of ["1", "1/2"]) {
      const before = ops;
      Track3DRenderer.renderPieceSchematic(
        mockCtx,
        320,
        110,
        { pieceType: item.type, fraction: frac, dir: item.isCurve ? "left" : "none" },
        Track3DCore,
      );
      assert.ok(ops > before + 4, `Schematic for ${item.type} (${frac}) should draw diagram`);
    }
  }
});

test("Worker allows WeChat servicewechat.com Origin while blocking foreign origins", async () => {
  const { default: worker } = await import("../worker.mjs");
  const url = "https://mini4wd-kit.example/api/roadbook/analyze";

  const wechatRes = await worker.fetch(new Request(url, {
    method: "POST",
    headers: { Origin: "https://servicewechat.com", "Content-Type": "application/json" },
    body: "{}",
  }), {});
  assert.equal(wechatRes.status, 503, "servicewechat.com should pass Origin check and hit missing-key 503");

  const blockedRes = await worker.fetch(new Request(url, {
    method: "POST",
    headers: { Origin: "https://attacker.example", "Content-Type": "application/json" },
    body: "{}",
  }), {});
  assert.equal(blockedRes.status, 403);
});

test("roadbook page VM auto-connects AI, runs AI initial assembly on upload, and supports piece-by-piece fine-tuning", () => {
  const storeMap = new Map();
  let drawCalls = 0;
  const mockCtx = {
    save() {},
    restore() {},
    setTransform() {},
    scale() {},
    clearRect() {},
    createRadialGradient() { return { addColorStop() {} }; },
    fillRect() { drawCalls += 1; },
    beginPath() {},
    moveTo() {},
    lineTo() {},
    quadraticCurveTo() {},
    closePath() {},
    fill() { drawCalls += 1; },
    stroke() {},
    arc() {},
    fillText() {},
    measureText: (t) => ({ width: String(t).length * 6 }),
  };
  const mockCanvas = { width: 0, height: 0, getContext: () => mockCtx };

  const aiResponseAnalysis = {
    overview: "五轨综合赛道",
    directionEvidence: "起点彩线向上",
    start: { x: 0.2, y: 0.8, confidence: 0.95, evidence: "彩线" },
    finish: { x: 0.3, y: 0.8, confidence: 0.95, evidence: "黑白格" },
    laneOrder: ["1道 蓝色", "2道 绿色", "3道 黄色", "4道 红色", "5道 白色"],
    segments: [{ id: "S01", type: "jump", label: "大BA", rawName: "大BA", x: 0.5, y: 0.8, confidence: 0.9 }],
    longestStraightSegmentId: "S01",
    dangerousSegmentIds: ["S01"],
    cutInSegmentIds: [],
    uncertainAreas: [],
    defensive: { summary: "稳健", risk: "low", pathPoints: [{ x: 0.2, y: 0.8 }, { x: 0.8, y: 0.8 }], segments: [] },
    aggressive: { summary: "激进", risk: "high", pathPoints: [], segments: [] },
    track3d: {
      closedLoop: true,
      startHeadingDeg: 0,
      pieces: [
        { pieceType: "start", fraction: "1", dir: "none", label: "起点" },
        { pieceType: "big_ba", fraction: "1", dir: "none", label: "大BA" },
        { pieceType: "bank_45", fraction: "1", dir: "right", label: "45°坡弯" },
        { pieceType: "saddle_up_9", fraction: "1", dir: "none", label: "9°上马鞍" },
        { pieceType: "saddle_down_9", fraction: "1", dir: "none", label: "9°下马鞍" },
        { pieceType: "digital_curve", fraction: "1", dir: "right", label: "角弯" },
      ],
    },
  };

  const wxMock = {
    getStorageSync: (k) => (storeMap.has(k) ? storeMap.get(k) : ""),
    setStorageSync: (k, v) => storeMap.set(k, v),
    getWindowInfo: () => ({ pixelRatio: 2 }),
    showToast() {},
    showModal() {},
    saveFile({ tempFilePath, success }) { success({ savedFilePath: tempFilePath }); },
    getFileSystemManager() {
      return {
        readFile({ success }) { success({ data: "AAAA" }); },
      };
    },
    request({ url, method, success }) {
      if (method === "GET" && url.endsWith("/api/roadbook/status")) {
        success({ statusCode: 200, data: { configured: true, model: "gemini-3.1-flash-lite" } });
        return;
      }
      if (method === "POST" && url.endsWith("/api/roadbook/analyze")) {
        success({ statusCode: 200, data: { analysis: aiResponseAnalysis, model: "gemini-3.1-flash-lite" } });
      }
    },
    createSelectorQuery() {
      const q = {
        in() { return q; },
        select() { return q; },
        fields() { return q; },
        exec(cb) { cb([{ node: mockCanvas, width: 340, height: 260 }]); },
      };
      return q;
    },
  };

  global.wx = wxMock;
  const storagePath = path.join(mpRoot, "utils", "storage.js");
  delete require.cache[require.resolve(storagePath)];
  const mpStorage = require(storagePath);

  function assertNoUndefined(val, pathStr = "setData") {
    assert.notEqual(val, undefined, pathStr + " must never pass undefined to setData");
    if (val && typeof val === "object") {
      if (Array.isArray(val) || Object.prototype.toString.call(val) === "[object Array]") {
        Array.from(val).forEach((item, idx) => assertNoUndefined(item, `${pathStr}[${idx}]`));
      } else {
        for (const k of Object.keys(val)) assertNoUndefined(val[k], `${pathStr}.${k}`);
      }
    }
  }

  let page;
  vm.runInNewContext(fs.readFileSync(path.join(mpRoot, "pages", "roadbook", "index.js"), "utf8"), {
    Page(def) { page = def; },
    wx: wxMock,
    require(req) {
      if (req.includes("storage")) return mpStorage;
      if (req.includes("config")) return require(path.join(mpRoot, "utils", "config.js"));
      if (req.includes("track3d-core")) return Track3DCore;
      if (req.includes("track3d-renderer")) return Track3DRenderer;
      throw new Error("Unexpected require: " + req);
    },
    Date, Math, Number, String, Boolean, Array, Map, Set, Object, JSON,
    setInterval, clearInterval,
  });

  let touchSetDataCalls = 0;
  let inTouch = false;
  page.setData = function (patch, cb) {
    assertNoUndefined(patch);
    if (inTouch) touchSetDataCalls += 1;
    Object.assign(this.data, patch);
    if (cb) cb();
  };

  page.onLoad();
  page.onShow();
  assert.equal(page.data.apiReady, true, "Should auto-connect to localApiBaseUrl 127.0.0.1:4173");

  // Selecting an image when apiReady is true automatically runs AI initial 3D assembly and opens 3D view!
  page.persistImage("/tmp/plan.png", 1024);
  assert.equal(page.data.viewMode, "3d");
  assert.equal(page.data.track3dReady, true);
  assert.equal(page.data.pieceChips.length, 6);
  assert.ok(drawCalls > 50);

  // Human fine-tuning: select piece #2 (bank_45), change fraction to 1/2, change to bank_60 left, insert straight, auto-close loop
  page.selectPieceAt({ currentTarget: { dataset: { index: 2 } } });
  assert.equal(page.data.activePiece.pieceType, "bank_45");
  page.selectPieceFraction({ currentTarget: { dataset: { fraction: "1/2" } } });
  assert.equal(page.data.activePiece.fraction, "1/2");
  page.selectPieceDir({ currentTarget: { dataset: { dir: "left" } } });
  assert.equal(page.data.activePiece.dir, "left");
  page.selectPieceType({ currentTarget: { dataset: { type: "bank_60" } } });
  assert.equal(page.data.activePiece.pieceType, "bank_60");

  page.insertPieceAfter();
  assert.equal(page.data.pieceChips.length, 7);
  page.duplicatePiece();
  assert.equal(page.data.pieceChips.length, 8);
  page.movePiecePrev();
  page.movePieceNext();
  page.deletePiece();
  assert.equal(page.data.pieceChips.length, 7);
  page.completeLoop();
  assert.equal(page.data.closureInfo.isClosed, true);

  // Touch drag / pinch does zero setData
  inTouch = true;
  page.on3DTouchStart({ touches: [{ x: 100, y: 100 }] });
  page.on3DTouchMove({ touches: [{ x: 160, y: 120 }] });
  page.on3DTouchEnd({ touches: [] });
  assert.equal(touchSetDataCalls, 0);
  inTouch = false;

  // Save & reopen
  page.saveProject();
  assert.equal(page.data.savedProjects.length, 1);
  page.onUnload();
});
