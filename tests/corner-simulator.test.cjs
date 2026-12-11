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

test("suggestAuxRollerSetup enforces full-trajectory feasibility (straight + entry + curve) across rigid and [1.5, 3.0]mm spring-collapse modes", async () => {
  const verifyPositions = [-1.05, -0.55, -0.2, 0.0, 0.2, 0.4, 0.65, 0.88, CornerSim.STEADY_POSITION];

  function verifyPlanFullTrajectory(plan, targets, passes) {
    assert.equal(plan.regulationLegal, true);
    assert.deepEqual(CornerSim.validateRegulation(plan.cfg), []);
    assert.ok(plan.maxWidth <= 105.05);
    assert.ok(plan.maxLength <= 165.05);

    // Straight track must NEVER have auxiliary roller contact (stays uncollapsed at κ = 0)
    const sFlat = CornerSim.solve({ ...plan.cfg, curvature: 0, position: 0 });
    assert.equal(sFlat.frontCollapseActual, 0);
    assert.equal(sFlat.rearCollapseActual, 0);
    assert.equal(sFlat.rollers.some((r) => r.kind === "aux" && r.touching), false, `Straight must never touch aux in T=[${targets}]`);

    // Verify every curved lane across Straight (-1.05) -> Entry -> Steady Curve (+1.05)
    for (const preset of CornerSim.CURVE_PRESETS) {
      if (preset.lane === 0) continue;
      const k = 1 / preset.radius;
      let straightHit = false;
      let entryHit = false;
      let steadyHit = false;
      for (const pos of verifyPositions) {
        const s = CornerSim.solve({ ...plan.cfg, curvature: k, position: pos });
        assert.equal(s.jammed, false);
        assert.equal(s.rollers.some((r) => r.touchingInner), false, `No inner wall contact on ${preset.name} pos=${pos}`);
        const outHit = s.rollers.some((r) => r.kind === "aux" && r.touchingOuter);
        if (outHit) {
          if (pos <= -0.95) straightHit = true;
          else if (pos < CornerSim.STEADY_POSITION - 0.08) entryHit = true;
          else steadyHit = true;
        }
      }
      assert.equal(straightHit, false, `Lane ${preset.lane} straight stage must never touch aux`);
      if (passes.includes(preset.lane)) {
        assert.equal(entryHit, false, `Pass lane ${preset.lane} must NOT touch during corner entry in T=[${targets}]`);
        assert.equal(steadyHit, false, `Pass lane ${preset.lane} must NOT touch in steady curve in T=[${targets}]`);
      }
      if (targets.includes(preset.lane)) {
        assert.equal(steadyHit, true, `Target lane ${preset.lane} MUST touch in curve in T=[${targets}]`);
      }
    }
  }

  // Exact 16 full-trajectory feasible subsets under [0, cap] on-demand stay collapse (cap ∈ [1.5, 3.0]mm):
  // EVERY subset where passLanes is empty or forms a single contiguous interval [minP..maxP]!
  for (let mask = 0; mask < 32; mask++) {
    const targets = [];
    const passes = [];
    for (let l = 1; l <= 5; l++) {
      if (mask & (1 << (l - 1))) targets.push(l);
      else passes.push(l);
    }

    // A) Rigid mode (allowCollapse: false) -> 6 monotone prefix subsets
    const resRigid = CornerSim.suggestAuxRollerSetup(CornerSim.DEFAULTS, targets, passes, { symmetric: true, allowCollapse: false });
    const expectedRigid = targets.length === 0 || passes.length === 0 || Math.max(...targets) < Math.min(...passes);
    assert.equal(resRigid.feasible, expectedRigid, `Rigid feasibility mismatch for T=[${targets}]`);
    if (resRigid.feasible) {
      verifyPlanFullTrajectory(resRigid.top3[0], targets, passes);
    }

    // B) Default spring-collapse mode (allowCollapse: true) -> all 16 contiguous-pass subsets (including [1, 5] & [1, 2, 3, 5])!
    const expectedCollapse = passes.length <= 1 || (Math.max(...passes) - Math.min(...passes) + 1 === passes.length);
    const res = CornerSim.suggestAuxRollerSetup(CornerSim.DEFAULTS, targets, passes, { symmetric: true });
    assert.equal(res.feasible, expectedCollapse, `Collapse feasibility mismatch for T=[${targets}] P=[${passes}]`);
    if (res.feasible) {
      assert.ok(res.top3.length >= 1);
      verifyPlanFullTrajectory(res.top3[0], targets, passes);
    } else {
      assert.equal(res.top3[0].pairCount, 0);
      assert.equal(res.alternatives.length, 2);
    }
  }

  // Specific check for [1, 5] touch + [2, 3, 4] pass: NOW FEASIBLE via spring collapse + non-collapsing rear aux!
  const r15 = CornerSim.suggestAuxRollerSetup(CornerSim.DEFAULTS, [1, 5], [2, 3, 4], { symmetric: true });
  assert.equal(r15.feasible, true);
  assert.equal(r15.top3[0].main.hasCollapse, true);
  assert.equal(r15.top3[0].front.enabled, true);
  assert.equal(r15.top3[0].rear.enabled, true);
  assert.equal(r15.top3[0].rear.syncCollapse, false, "Tail aux must choose non-collapsing mode to engage gentler outer Lane 5");

  // Disconnected pass set [1, 5] pass + [2, 3, 4] touch remains geometrically infeasible and offers [1..4] & [2..5]
  const rMid = CornerSim.suggestAuxRollerSetup(CornerSim.DEFAULTS, [2, 3, 4], [1, 5], { symmetric: true });
  assert.equal(rMid.feasible, false);
  assert.deepEqual(rMid.alternatives.map((a) => a.targetLanes), [[1, 2, 3, 4], [2, 3, 4, 5]]);

  // Async slice-yielding optimizer matches synchronous result
  const seen = [];
  const defRes = CornerSim.suggestAuxRollerSetup(CornerSim.DEFAULTS, [1, 5], [2, 3, 4], { symmetric: true });
  const asyncRes = await CornerSim.suggestAuxRollerSetupAsync(CornerSim.DEFAULTS, [1, 5], [2, 3, 4], {
    symmetric: true,
    sliceMs: 4,
    onProgress: (p) => seen.push(p),
  });
  assert.equal(asyncRes.feasible, true);
  assert.ok(seen.length >= 1);
  assert.equal(asyncRes.top3[0].title, defRes.top3[0].title);
});

test("validateRegulation enforces (12.6, 13.2], (16.6, 17.2], (18.6, 19.2] diameters, 105x165mm box, wheel mid-axles, and main+aux co-optimization", () => {
  // 1. Strict half-open diameter bands: (12.6, 13.2], (16.6, 17.2], (18.6, 19.2]
  assert.equal(CornerSim.isLegalRollerDiameter(12.6), false);
  assert.equal(CornerSim.isLegalRollerDiameter(12.65), true);
  assert.equal(CornerSim.isLegalRollerDiameter(13.2), true);
  assert.equal(CornerSim.isLegalRollerDiameter(13.25), false);
  assert.equal(CornerSim.isLegalRollerDiameter(16.6), false);
  assert.equal(CornerSim.isLegalRollerDiameter(17.0), true);
  assert.equal(CornerSim.isLegalRollerDiameter(17.2), true);
  assert.equal(CornerSim.isLegalRollerDiameter(18.6), false);
  assert.equal(CornerSim.isLegalRollerDiameter(19.0), true);
  assert.equal(CornerSim.isLegalRollerDiameter(19.2), true);
  assert.equal(CornerSim.isLegalRollerDiameter(9.0), false);

  // 2. Wheel mid-axle exclusion: front rear-edge >= +wheelbase/2 (+40), rear front-edge <= -wheelbase/2 (-40)
  const illegalAxleCfg = {
    ...CornerSim.clone(CornerSim.DEFAULTS),
    wheelbase: 80,
    frontMainY: 45.0, // 45.0 - 6.5 = +38.5 < +40.0 -> crosses behind front wheel axle!
    rearMainY: -65.0,
    frontMainDiameter: 13.0,
    rearMainDiameter: 19.0,
    auxRollers: [],
  };
  assert.match(CornerSim.validateRegulation(illegalAxleCfg).join(" | "), /越过了前轮中轴/);

  // 3. Verify Point 4 geometric behavior:
  // Front 13mm main (y=+47.5, W=104.8) + Front 17mm aux narrower & more forward (y=+75.5, W=99.6) -> touches ONLY Lane 1!
  // Rear 13mm main (y=-75.0, W=104.8) + Rear 17mm aux narrower & MORE FORWARD (y=-49.0, W=104.4) -> sits inside [-75, +47.5] chord,
  // where curved outer wall bows AWAY from car, so gap on Lane 5 (>1.3mm) > gap on Straight (0.2mm) > 0 -> NEVER touches Lane 5!
  const point4Cfg = {
    ...CornerSim.clone(CornerSim.DEFAULTS),
    wheelbase: 80,
    frontMainY: 47.5,
    rearMainY: -74.5,
    rollerBase: 122.0,
    frontMainWidth: 104.8,
    rearMainWidth: 104.8,
    frontMainDiameter: 13.0,
    rearMainDiameter: 13.0,
    auxSymmetric: true,
    auxRollers: [
      { id: "front-aux-l", side: "left", end: "front", name: "左前辅", enabled: true, x: -(97.8 / 2 - 8.5), y: 75.5, diameter: 17.0, preset: "17" },
      { id: "front-aux-r", side: "right", end: "front", name: "右前辅", enabled: true, x: 97.8 / 2 - 8.5, y: 75.5, diameter: 17.0, preset: "17" },
      { id: "rear-aux-l", side: "left", end: "rear", name: "左后辅", enabled: true, x: -(104.4 / 2 - 8.5), y: -49.0, diameter: 17.0, preset: "17" },
      { id: "rear-aux-r", side: "right", end: "rear", name: "右后辅", enabled: true, x: 104.4 / 2 - 8.5, y: -49.0, diameter: 17.0, preset: "17" },
    ],
  };
  assert.deepEqual(CornerSim.validateRegulation(point4Cfg), [], "Point 4 setup satisfies all size, 105x165mm, and wheel-axle rules");
  const ev4 = CornerSim.evaluateAllLanes(point4Cfg, null);
  assert.equal(ev4.straightResult.anyAuxTouching, false);
  const lane1 = ev4.laneResults.find((l) => l.lane === 1);
  const lane2 = ev4.laneResults.find((l) => l.lane === 2);
  const lane5 = ev4.laneResults.find((l) => l.lane === 5);
  assert.equal(lane1.steadyTouching, true, "Front 17mm forward aux cleanly engages on Lane 1");
  assert.equal(lane2.anyAuxTouching, false, "Lane 2 stays clear");
  assert.equal(lane5.anyAuxTouching, false, "Rigid rear stay keeps forward-shifted rear 17mm aux clear of Lane 5");

  // 3b. Enable [1.5, 3.0]mm stay collapse UPPER LIMIT + rear syncCollapse=false (actual collapse ∈ [0, cap] on demand!):
  // - Any cap in [0, 3.0]mm is legal (0 = rigid lower bound, [1.5, 3.0]mm = standard spring upper limit)
  // - Straightaway: actual collapse = 0.00mm (no collapse)
  // - Corner entry: front stay only compresses as pushed by the inward-bending curved wall (world heading never goes < 0!)
  // - Lane 5 steady: non-collapsing rear aux stops rear stay early at < rearCollapse cap!
  assert.equal(CornerSim.isLegalStayCollapse(0), true);
  assert.equal(CornerSim.isLegalStayCollapse(0.8), true);
  assert.equal(CornerSim.isLegalStayCollapse(1.5), true);
  assert.equal(CornerSim.isLegalStayCollapse(3.0), true);
  assert.equal(CornerSim.isLegalStayCollapse(-0.1), false);
  assert.equal(CornerSim.isLegalStayCollapse(3.4), false);

  const springPoint4Cfg = {
    ...CornerSim.clone(point4Cfg),
    frontCollapse: 3.0,
    rearCollapse: 2.2,
    auxRollers: [
      { id: "front-aux-l", side: "left", end: "front", name: "左前辅", enabled: true, x: -(96.8 / 2 - 8.5), y: 75.5, diameter: 17.0, preset: "17", syncCollapse: true },
      { id: "front-aux-r", side: "right", end: "front", name: "右前辅", enabled: true, x: 96.8 / 2 - 8.5, y: 75.5, diameter: 17.0, preset: "17", syncCollapse: true },
      { id: "rear-aux-l", side: "left", end: "rear", name: "左后辅", enabled: true, x: -(102.7 / 2 - 8.5), y: -49.0, diameter: 17.0, preset: "17", syncCollapse: false },
      { id: "rear-aux-r", side: "right", end: "rear", name: "右后辅", enabled: true, x: 102.7 / 2 - 8.5, y: -49.0, diameter: 17.0, preset: "17", syncCollapse: false },
    ],
  };
  assert.deepEqual(CornerSim.validateRegulation(springPoint4Cfg), []);
  const sStr = CornerSim.solve({ ...springPoint4Cfg, curvature: 0, position: 0 });
  assert.equal(sStr.frontCollapseActual, 0);
  assert.equal(sStr.rearCollapseActual, 0);
  for (const pos of [-0.6, -0.3, -0.2, -0.1, 0.0, 0.2, 0.5, 1.05]) {
    const sEntry = CornerSim.solve({ ...springPoint4Cfg, curvature: 1 / 960, position: pos });
    assert.ok(sEntry.pose.heading >= -1e-5, `Left-turn world heading must never go negative on entry (pos=${pos}, heading=${sEntry.pose.heading})`);
  }
  const sLane5Steady = CornerSim.solve({ ...springPoint4Cfg, curvature: 1 / 960, position: CornerSim.STEADY_POSITION });
  assert.ok(sLane5Steady.rearCollapseActual > 0 && sLane5Steady.rearCollapseActual < springPoint4Cfg.rearCollapse - 0.05,
    `Rear stay should collapse on demand (${sLane5Steady.rearCollapseActual}mm) and stop before its ${springPoint4Cfg.rearCollapse}mm cap when rigid rear aux touches Lane 5`);
  const evSpring = CornerSim.evaluateAllLanes(springPoint4Cfg, null);
  assert.equal(evSpring.straightResult.anyAuxTouching, false, "Zero straightaway contact");
  assert.deepEqual(
    evSpring.laneResults.map((l) => ({ lane: l.lane, any: l.anyAuxTouching, steady: l.steadyTouching })),
    [
      { lane: 1, any: true, steady: true },
      { lane: 2, any: false, steady: false },
      { lane: 3, any: false, steady: false },
      { lane: 4, any: false, steady: false },
      { lane: 5, any: true, steady: true },
    ]
  );

  // 4. Co-optimization (tuneMain: true) adjusts main roller positions/sizes within rules to boost separation margin ~3x
  const fixedMainRes = CornerSim.suggestAuxRollerSetup(CornerSim.DEFAULTS, [1, 2], [3, 4, 5], { symmetric: true, tuneMain: false });
  const coTunedRes = CornerSim.suggestAuxRollerSetup(CornerSim.DEFAULTS, [1, 2], [3, 4, 5], { symmetric: true, tuneMain: true });
  assert.equal(coTunedRes.feasible, true);
  assert.equal(coTunedRes.top3[0].main.changed, true);
  assert.ok(coTunedRes.top3[0].balancedMargin > fixedMainRes.top3[0].balancedMargin + 0.15, "Co-tuning main rollers significantly widens lane margin");
  assert.deepEqual(CornerSim.validateRegulation(coTunedRes.top3[0].cfg), []);

  // 5. Strict <= 165.0mm total car length with auxiliary rollers installed across drag, nudge, fractional diameters, and dual-end extremes
  const dragOver = CornerSim.snapDragValue("front-aux-r", { x: 41.5, y: 110 }, CornerSim.DEFAULTS);
  // DEFAULTS rearMainTip = -65 - 9.5 = -74.5, front-aux-r r = 9.5 -> max front y = -74.5 + 165 - 9.5 = +81.0
  assert.equal(dragOver.y, 81.0);
  assert.ok(dragOver.snaps.includes("165mm 车长上限"));

  const nudgeOver = CornerSim.nudgeAux("front-aux-r", 0, 40, CornerSim.DEFAULTS);
  assert.equal(nudgeOver.y, 81.0);

  // Fractional .1mm diameters (r = 9.55mm + 6.5mm) must use floor/ceil so total length never rounds up to 165.05mm
  const fracCfg = CornerSim.clone(CornerSim.DEFAULTS);
  fracCfg.rearMainDiameter = 19.1; // r = 9.55, rearMainTip = -65 - 9.55 = -74.55
  fracCfg.auxSymmetric = true;
  fracCfg.auxRollers[0].diameter = 13.0;
  fracCfg.auxRollers[1].diameter = 13.0;
  fracCfg.auxRollers[0].y = 95.0;
  fracCfg.auxRollers[1].y = 95.0;
  CornerSim.clampToRegulation(fracCfg, { priorityEnd: "front" });
  assert.deepEqual(CornerSim.validateRegulation(fracCfg), []);
  assert.ok(CornerSim.solve(fracCfg).maxLength <= 165.0 + 1e-7);

  // Extreme dual-aux conflict: wheelbase = 100, front aux pushed far forward (+96, Ø19.2), then rear aux enabled (Ø19.2)
  const dualExtreme = CornerSim.clone(CornerSim.DEFAULTS);
  dualExtreme.wheelbase = 100;
  dualExtreme.frontMainY = 58;
  dualExtreme.rearMainY = -58;
  dualExtreme.auxSymmetric = true;
  dualExtreme.auxRollers.forEach((a) => {
    a.enabled = true;
    a.diameter = 19.2;
    a.y = a.end === "front" ? 96 : -80;
  });
  CornerSim.clampToRegulation(dualExtreme, { priorityEnd: "rear" });
  assert.deepEqual(CornerSim.validateRegulation(dualExtreme), []);
  assert.ok(CornerSim.solve(dualExtreme).maxLength <= 165.0 + 1e-7);
});
