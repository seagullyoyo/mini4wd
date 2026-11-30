"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const CornerSim = require("../corner-simulator/corner-sim-core.js");

const root = path.resolve(__dirname, "..");

test("corner simulator fixes lane width at 110mm and provides 5-lane Lane 1..5 radii in decreasing curvature order", () => {
  assert.equal(CornerSim.LANE_WIDTH, 110);
  assert.equal(CornerSim.DEFAULTS.laneWidth, 110);
  const lanes = CornerSim.CURVE_PRESETS.filter((p) => p.lane >= 1 && p.lane <= 5);
  assert.deepEqual(lanes.map((p) => p.lane), [1, 2, 3, 4, 5]);
  assert.deepEqual(lanes.map((p) => p.radius), [500, 615, 730, 845, 960]);
  // Even if caller passes a different laneWidth, track() keeps it fixed at 110mm
  assert.equal(CornerSim.track({ ...CornerSim.DEFAULTS, laneWidth: 150 }).W, 110);
});

test("corner simulator solves default curve with valid outer-wall contacts and inner clearance", () => {
  const res = CornerSim.solve(CornerSim.DEFAULTS);
  assert.deepEqual(res.errors, []);
  assert.equal(res.rollers.length, 6);
  assert.ok(res.outerContacts.length >= 2, "steady-state cornering should rest on at least two outer rollers");
  assert.equal(res.jammed, false);
  assert.ok(res.minInnerGap > 0.5, "standard 104mm car in 110mm lane should clear the inner wall");
});

test("moving front auxiliary roller outward transfers outer-wall contact from main roller to auxiliary roller", () => {
  const cfgMain = CornerSim.clone(CornerSim.DEFAULTS);
  // Tuck front aux rollers inward so front main roller contacts outer wall
  cfgMain.auxRollers[0].x = -36;
  cfgMain.auxRollers[1].x = 36;
  const sMain = CornerSim.solve(cfgMain);
  assert.ok(sMain.outerContacts.some((r) => r.id === "front-main-r"));
  assert.ok(!sMain.outerContacts.some((r) => r.id === "front-aux-r"));

  // Push front aux rollers outward so front aux roller takes over outer-wall contact
  const cfgAux = CornerSim.clone(CornerSim.DEFAULTS);
  cfgAux.auxRollers[0].x = -43;
  cfgAux.auxRollers[1].x = 43;
  const sAux = CornerSim.solve(cfgAux);
  assert.ok(sAux.outerContacts.some((r) => r.id === "front-aux-r"));
  assert.ok(!sAux.outerContacts.some((r) => r.id === "front-main-r"));
});

test("pickDraggable and snapDragValue support proximity auto-snap and regulation width alignment", () => {
  const state = CornerSim.solve(CornerSim.DEFAULTS);
  const auxR = state.rollers.find((r) => r.id === "front-aux-r");

  const direct = CornerSim.pickDraggable(state, auxR.wx, auxR.wy, 12);
  assert.equal(direct.id, "front-aux-r");
  assert.equal(direct.snapped, false);

  const near = CornerSim.pickDraggable(state, auxR.wx + auxR.r + 4, auxR.wy, 12);
  assert.equal(near.id, "front-aux-r");
  assert.equal(near.snapped, true);

  assert.equal(CornerSim.pickDraggable(state, 999, 999, 12), null);

  // Snap to 104mm total width (52 - 9.5 = 42.5) and main roller y (+65)
  const snapped = CornerSim.snapDragValue("front-aux-r", { x: 42.2, y: 65.4 }, CornerSim.DEFAULTS);
  assert.equal(snapped.x, 42.5);
  assert.equal(snapped.y, 65);
  assert.ok(snapped.snaps.includes("总宽 104mm"));
  assert.ok(snapped.snaps.includes("与主导轮齐平"));
});

test("diffConfigs ignores shared track parameters and reports roller setup differences", () => {
  const a = CornerSim.clone(CornerSim.DEFAULTS);
  const b = CornerSim.clone(CornerSim.DEFAULTS);
  b.curvature = 1 / 335;
  b.position = 1.1;
  assert.deepEqual(CornerSim.diffConfigs(a, b), []);

  b.frontMainDiameter = 19;
  b.auxRollers[1].x = 43;
  const diffs = CornerSim.diffConfigs(a, b);
  assert.equal(diffs.length, 2);
  assert.match(diffs.join(" | "), /前主导轮 Ø13 → Ø19/);
  assert.match(diffs.join(" | "), /右前辅助导轮 x 41\.5→43/);
});

test("asymmetric auxiliary rollers are allowed by default and compute exact left-to-right total width", () => {
  assert.equal(CornerSim.DEFAULTS.auxSymmetric, false);
  const cfg = CornerSim.clone(CornerSim.DEFAULTS);
  // Move only right front auxiliary roller outward and forward, leaving left unchanged
  cfg.auxRollers[1].x = 44.5; // right edge = 44.5 + 9.5 = 54.0
  cfg.auxRollers[1].y = 74.0;
  cfg.auxRollers[0].x = -40.0; // left edge = -40.0 - 9.5 = -49.5 (main left edge is -52.0)
  const res = CornerSim.solve(cfg);
  assert.deepEqual(res.errors, []);
  // Exact total width = rightmost (54.0) - leftmost (-52.0) = 106.0 (not 54*2 = 108)
  assert.ok(Math.abs(res.maxWidth - 106.0) < 1e-6);
  const leftAux = res.rollers.find((r) => r.id === "front-aux-l");
  const rightAux = res.rollers.find((r) => r.id === "front-aux-r");
  assert.equal(leftAux.x, -40.0);
  assert.equal(rightAux.x, 44.5);

  // Keyboard arrow nudge adjusts only the selected auxiliary roller within bounds
  const nudged = CornerSim.nudgeAux("front-aux-r", 0.2, -1.0, cfg);
  assert.deepEqual(nudged, { x: 44.7, y: 73 });
  assert.equal(CornerSim.nudgeAux("rear-aux-l", 0.2, 0, cfg), null);
});

test("corner simulator HTML is CSP-compliant and uses symmetric split compare cards", () => {
  const html = fs.readFileSync(path.join(root, "corner-simulator", "vehicle-corner-simulator.html"), "utf8");
  assert.match(html, /<script src="\.\/corner-sim-core\.js" defer><\/script>/);
  assert.match(html, /<script src="\.\/corner-sim-ui\.js" defer><\/script>/);
  assert.doesNotMatch(html, /<script>(?!<\/script>)/);
  assert.doesNotMatch(html, /#scene\{/);
  assert.match(html, /id="slot-data-a"/);
  assert.match(html, /id="slot-data-b"/);
  assert.match(html, /id="slot-parts-a"/);
  assert.match(html, /id="slot-parts-b"/);
  assert.match(html, /id="lane-select-a"/);
  assert.match(html, /id="lane-select-b"/);
  assert.match(html, /道次对比/);
  assert.doesNotMatch(html, /id="lane-width"/);
});
