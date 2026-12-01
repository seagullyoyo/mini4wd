"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const RampSim = require("../ramp-simulator/ramp-sim-core.js");

const root = path.resolve(__dirname, "..");

test("ramp simulator solver computes valid default contact state", () => {
  assert.equal(RampSim.DEFAULTS.wheelbase, 80);
  assert.equal(RampSim.DEFAULTS.wheelDiameter, 22.8);
  assert.equal(RampSim.DEFAULTS.frameDrop, 9.9);
  for (const frog of RampSim.DEFAULTS.frogs) {
    assert.equal(frog.diameter, 8);
  }
  const result = RampSim.solve(RampSim.DEFAULTS);
  assert.deepEqual(result.errors, []);
  assert.equal(result.wheels.length, 4);
  const rearMain = result.wheels.find((w) => w.id === "rear-main");
  const frontMain = result.wheels.find((w) => w.id === "front-main");
  assert.equal(frontMain.x - rearMain.x, 80);
  assert.ok(Math.abs(frontMain.r * 2 - 22.8) < 1e-9);
  assert.ok(result.contacts.length >= 1);
  assert.ok(Number.isFinite(result.pose.z));
  assert.ok(result.minimumGap >= -0.01);
});

test("ramp simulator HTML loads external scripts and compare controls for CSP compatibility", () => {
  const html = fs.readFileSync(path.join(root, "ramp-simulator", "vehicle-ramp-simulator.html"), "utf8");
  assert.match(html, /<script src="\.\/ramp-sim-core\.js" defer><\/script>/);
  assert.match(html, /<script src="\.\/ramp-sim-ui\.js" defer><\/script>/);
  assert.doesNotMatch(html, /<script>(?!<\/script>)/);
  assert.match(html, /id="obstacle-options"/);
  assert.match(html, /id="curvature-panel"/);
  assert.match(html, /id="compare-toggle"/);
  assert.match(html, /id="kind-btn-cars"/);
  assert.match(html, /id="kind-btn-ramps"/);
  assert.match(html, /id="play-speed"/);
  assert.match(html, /id="suggest-btn"/);
  assert.match(html, /id="suggest-card"/);
  assert.match(html, /class="tip-pop"/);
  assert.match(html, /#play\{/);
  assert.match(html, /\.suggest-tabs\{/);
  assert.match(html, /\.suggest-spec-grid\{/);
  assert.match(html, /id="scene-b"/);
  assert.match(html, /id="compare-results"/);
  assert.match(html, /03 \/ 前后常驻托板/);
  assert.match(html, /id="slot-data-a"/);
  assert.match(html, /id="slot-data-b"/);
  assert.match(html, /id="slot-parts-a"/);
  assert.match(html, /id="slot-parts-b"/);
  // #scene must not have higher-specificity ID height rules overriding .scene-svg in split view
  assert.doesNotMatch(html, /#scene\{/);
});

test("mounts are named trays with 1.5mm thickness, chassis-bottom lift baseline, axle-referenced lengths, and frogs stay flush", () => {
  assert.deepEqual(RampSim.DEFAULTS.mounts.map((m) => m.name), ["前托板", "后托板"]);
  // Default chassis bottom is 1.5 mm above ground on 22.8 mm tires (11.4 - 9.9 = 1.5)
  assert.ok(Math.abs(RampSim.DEFAULTS.wheelDiameter / 2 - RampSim.DEFAULTS.frameDrop - 1.5) < 1e-9);
  assert.equal(RampSim.DEFAULTS.mounts[0].length, 35);
  assert.equal(RampSim.DEFAULTS.mounts[1].length, 50);

  const defaultTrays = RampSim.trays(RampSim.DEFAULTS);
  const f0 = defaultTrays.find((t) => t.id === "front");
  const r0 = defaultTrays.find((t) => t.id === "rear");
  // Unlifted (lift = 0): front tray bottom is 2.25mm above chassis bottom (-9.9), rear is 2.15mm above
  assert.equal(f0.thickness, 1.5);
  assert.ok(Math.abs(f0.bottom - (-9.9 + 2.25)) < 1e-9);
  assert.ok(Math.abs(f0.top - (-9.9 + 2.25 + 1.5)) < 1e-9);
  assert.ok(Math.abs(r0.bottom - (-9.9 + 2.15)) < 1e-9);
  assert.ok(Math.abs(r0.top - (-9.9 + 2.15 + 1.5)) < 1e-9);
  // Length definitions: frontmost edge to front axle (+40), rearmost edge to rear axle (-40)
  assert.equal(f0.right - RampSim.DEFAULTS.wheelbase / 2, 35);
  assert.equal(-RampSim.DEFAULTS.wheelbase / 2 - r0.left, 50);

  // Default geometry has no protruding roller arms or frog edges past the front/rear trays
  const defaultGeo = RampSim.geometry(RampSim.DEFAULTS);
  assert.equal(defaultGeo.segments.filter((s) => s.type === "arm").length, 0);
  for (const w of defaultGeo.wheels) {
    assert.ok(w.x + w.r <= f0.right + 1e-9);
    assert.ok(w.x - w.r >= r0.left - 1e-9);
  }

  const cfg = RampSim.clone(RampSim.DEFAULTS);
  cfg.mounts[0].lift = 1.5;
  cfg.mounts[0].length = 38;
  cfg.mounts[1].lift = 2;
  cfg.mounts[1].length = 55;
  cfg.frogs[2].enabled = true;
  const geo = RampSim.geometry(cfg);
  const trays = RampSim.trays(cfg);
  const frontTray = trays.find((t) => t.id === "front");
  const rearTray = trays.find((t) => t.id === "rear");
  assert.ok(Math.abs(frontTray.bottom - (-9.9 + 2.25 + 1.5)) < 1e-9);
  assert.ok(Math.abs(rearTray.bottom - (-9.9 + 2.15 + 2)) < 1e-9);
  assert.equal(frontTray.right - cfg.wheelbase / 2, 38);
  assert.equal(-cfg.wheelbase / 2 - rearTray.left, 55);
  assert.equal(geo.wheels.find((w) => w.id === "front").z, frontTray.z);
  assert.equal(geo.wheels.find((w) => w.id === "waist").z, rearTray.z);
  assert.equal(geo.wheels.find((w) => w.id === "rear").z, rearTray.z);
  // Frog horizontal position is axleDist from nearest axle
  assert.equal(geo.wheels.find((w) => w.id === "front").x, cfg.wheelbase / 2 + cfg.frogs[0].axleDist);
  assert.equal(geo.wheels.find((w) => w.id === "waist").x, -cfg.wheelbase / 2 - cfg.frogs[1].axleDist);
  assert.equal(geo.wheels.find((w) => w.id === "rear").x, -cfg.wheelbase / 2 - cfg.frogs[2].axleDist);
});

test("pickDraggable snaps to nearby frog leg and brake sponge within grab radius", () => {
  const cfg = RampSim.clone(RampSim.DEFAULTS);
  cfg.brakes[0].enabled = true;
  const state = RampSim.solve(cfg);
  const frontFrog = state.wheels.find((w) => w.kind === "frog" && w.id === "front");
  const frontBrake = state.polygons.find((p) => p.type === "brake" && p.side === "front");

  // Direct hit on front frog center -> not snapped
  const direct = RampSim.pickDraggable(state, frontFrog.cx, frontFrog.cz, 12);
  assert.equal(direct.kind, "frog");
  assert.equal(direct.id, "front");
  assert.equal(direct.snapped, false);

  // Near miss 5mm outside frog rim -> auto-snaps to front frog
  const nearFrog = RampSim.pickDraggable(state, frontFrog.cx + frontFrog.r + 5, frontFrog.cz, 12);
  assert.equal(nearFrog.kind, "frog");
  assert.equal(nearFrog.id, "front");
  assert.equal(nearFrog.snapped, true);

  // Near miss just below front brake sponge -> auto-snaps to front brake
  const bx = frontBrake.worldVertices.reduce((s, v) => s + v.x, 0) / frontBrake.worldVertices.length;
  const bz = Math.min(...frontBrake.worldVertices.map((v) => v.z)) - 3;
  const nearBrake = RampSim.pickDraggable(state, bx, bz, 12);
  assert.equal(nearBrake.kind, "brake");
  assert.equal(nearBrake.id, "front");
  assert.equal(nearBrake.snapped, true);

  // Far away point -> null
  assert.equal(RampSim.pickDraggable(state, 500, 500, 12), null);
});

test("worldToBodyDelta and snapDragValue handle pitched drag and magnetic alignment", () => {
  const theta = Math.PI / 6; // 30 deg
  const body = RampSim.worldToBodyDelta(Math.cos(theta) * 10, Math.sin(theta) * 10, theta);
  assert.ok(Math.abs(body.dx - 10) < 1e-9);
  assert.ok(Math.abs(body.dz) < 1e-9);

  // Brake sponge near tray snaps flush to dz=0 and centered dx=0
  const brakeSnap = RampSim.snapDragValue("brake", "front", { dx: 0.4, dz: -0.5 }, RampSim.DEFAULTS);
  assert.equal(brakeSnap.dx, 0);
  assert.equal(brakeSnap.dz, 0);
  assert.ok(brakeSnap.snaps.includes("贴合托板"));

  // Frog leg always locks z to its tray height regardless of vertical drag offset
  const frogSnap = RampSim.snapDragValue("frog", "front", { x: 74.6, z: -2.0 }, RampSim.DEFAULTS);
  assert.equal(frogSnap.z, -6.9);
  assert.equal(frogSnap.x, 75);
  assert.equal(frogSnap.axleDist, 35);
  assert.ok(frogSnap.snaps.includes("与前托板齐平"));
});

test("diffConfigs summarizes vehicle setup differences while ignoring shared ramp state", () => {
  const a = RampSim.clone(RampSim.DEFAULTS);
  const b = RampSim.clone(RampSim.DEFAULTS);
  b.curvature = 0.005;
  b.position = 0.4;
  assert.deepEqual(RampSim.diffConfigs(a, b), []);

  b.wheelDiameter = 24;
  b.mounts[0].lift = 1.5;
  b.brakes[0].enabled = true;
  b.frogs[0].axleDist = 38;
  const diffs = RampSim.diffConfigs(a, b);
  assert.equal(diffs.length, 4);
  assert.match(diffs.join(" | "), /主轮 22\.8 → 24 mm/);
  assert.match(diffs.join(" | "), /前托板 抬高 0→1\.5 mm/);
  assert.match(diffs.join(" | "), /前蛙腿 距前轴 31→38/);
  assert.match(diffs.join(" | "), /前刹车海绵 关 → 开\(2mm\)/);
});

test("Super BA preset obstacle models -2deg (12cm) into +14deg (20cm) piecewise terrain accurately", () => {
  const obs = RampSim.OBSTACLES.find((o) => o.id === "super-ba");
  assert.ok(obs);
  assert.equal(obs.name, "超级BA");

  const cfg = RampSim.clone(RampSim.DEFAULTS);
  cfg.terrainId = "super-ba";
  const t = RampSim.terrain(cfg);
  assert.equal(t.kind, "polyline");
  assert.equal(RampSim.ground(-50, t), 0);
  assert.equal(RampSim.ground(0, t), 0);

  const d2r = Math.PI / 180;
  const x1 = 120 * Math.cos(-2 * d2r);
  const z1 = 120 * Math.sin(-2 * d2r);
  const x2 = x1 + 200 * Math.cos(12 * d2r);
  const z2 = z1 + 200 * Math.sin(12 * d2r);
  assert.ok(Math.abs(RampSim.ground(x1, t) - z1) < 1e-9);
  assert.ok(Math.abs(RampSim.ground(x2, t) - z2) < 1e-9);

  // Sweep across flat approach, -2 deg crest, -2 deg slope, +14 deg valley, and +12 deg climb
  for (const pos of [-1.5, 0, 0.8, 1.5, 3.0, 4.5]) {
    cfg.position = pos;
    const state = RampSim.solve(cfg);
    assert.deepEqual(state.errors, []);
    assert.ok(state.contacts.length >= 1);
    assert.ok(state.minimumGap >= -0.01, `penetration at pos=${pos}: ${state.minimumGap}`);
  }

  // On the flat approach, pitch is 0 deg; well up the +12 deg ramp, pitch is ~+12 deg
  cfg.position = -1.5;
  const flatState = RampSim.solve(cfg);
  assert.ok(Math.abs(flatState.pose.theta) < 1e-4);
  assert.equal(flatState.mainGrounded, 2);

  cfg.position = 3.2;
  const climbState = RampSim.solve(cfg);
  assert.ok(Math.abs(climbState.pose.theta * (180 / Math.PI) - 12) < 0.05);
  assert.equal(climbState.mainGrounded, 2);
});

test("same-car different-ramp comparison helpers sync progress and describe terrain differences", () => {
  const a = RampSim.clone(RampSim.DEFAULTS);
  const b = RampSim.clone(RampSim.DEFAULTS);
  assert.deepEqual(RampSim.diffTerrains(a, b), []);

  // Different curvatures on free-curve terrain
  b.curvature = 1 / 200;
  const curvDiff = RampSim.diffTerrains(a, b);
  assert.equal(curvDiff.length, 1);
  assert.match(curvDiff[0], /480\.0 mm → .*200\.0 mm/);

  // Free curve vs Super BA trims excess flat-running on the longer ramp so both share equal span
  b.terrainId = "super-ba";
  const obsDiff = RampSim.diffTerrains(a, b);
  assert.equal(obsDiff.length, 1);
  assert.match(obsDiff[0], /超级BA/);

  const ranges = RampSim.comparePlayRanges(a, b);
  assert.ok(Math.abs((ranges.A.max - ranges.A.min) - (ranges.B.max - ranges.B.min)) < 1e-9);

  // Both ramps start in flat-running (2 main wheels grounded) and finish in flat-running (2 main wheels grounded)
  for (const [cfg, rng] of [[a, ranges.A], [b, ranges.B]]) {
    const startState = RampSim.solve({ ...cfg, position: rng.min });
    const endState = RampSim.solve({ ...cfg, position: rng.max });
    assert.deepEqual(startState.errors, []);
    assert.deepEqual(endState.errors, []);
    assert.equal(startState.mainGrounded, 2);
    assert.equal(endState.mainGrounded, 2);
  }

  // Start -> start, end -> end, midpoint -> midpoint at exact 1:1 physical speed
  a.position = ranges.A.min;
  assert.ok(Math.abs(RampSim.syncPositionAcrossTerrains(a, b) - ranges.B.min) < 1e-9);
  a.position = ranges.A.max;
  assert.ok(Math.abs(RampSim.syncPositionAcrossTerrains(a, b) - ranges.B.max) < 1e-9);
  a.position = (ranges.A.min + ranges.A.max) / 2;
  assert.ok(Math.abs(RampSim.syncPositionAcrossTerrains(a, b) - (ranges.B.min + ranges.B.max) / 2) < 1e-9);
});

test("suggestBrakeFrogSetup evaluates all 24 frog×brake topologies, returns verified Top 3, and achieves accurate separation", () => {
  const scenarios = [
    {
      name: "Curve(R480) vs SuperBA(12/20)",
      left: (c) => c,
      right: (c) => ({ ...c, terrainId: "super-ba" }),
      minLeftRatio: 0.60,
      maxRightRatio: 0.45,
      minDelta: 0.25
    },
    {
      name: "Curve(R144) vs SuperBA(12/20)",
      left: (c) => ({ ...c, curvature: 1 / 144 }),
      right: (c) => ({ ...c, terrainId: "super-ba" }),
      minLeftRatio: 0.40,
      maxRightRatio: 0.35,
      minDelta: 0.20
    },
    {
      name: "SuperBA(12/20) vs Curve(R1200)",
      left: (c) => ({ ...c, terrainId: "super-ba" }),
      right: (c) => ({ ...c, curvature: 1 / 1200 }),
      minLeftRatio: 0.30,
      maxRightRatio: 0.0,
      minDelta: 0.30
    },
    {
      name: "Curve(R144) vs Curve(R480)",
      left: (c) => ({ ...c, curvature: 1 / 144 }),
      right: (c) => c,
      minLeftRatio: 0.35,
      maxRightRatio: 0.0,
      minDelta: 0.35
    },
    {
      name: "Curve(R480) vs Flat",
      left: (c) => c,
      right: (c) => ({ ...c, curvature: 0 }),
      minLeftRatio: 0.75,
      maxRightRatio: 0.0,
      minDelta: 0.75
    },
    {
      name: "Custom wheel & trays: Curve(R480) vs Flat",
      left: (c) => ({
        ...c,
        wheelDiameter: 24,
        mounts: [
          { id: "front", name: "前托板", lift: 1.5, length: 38 },
          { id: "rear", name: "后托板", lift: 0.5, length: 45 }
        ]
      }),
      right: (c) => ({
        ...c,
        curvature: 0,
        wheelDiameter: 24,
        mounts: [
          { id: "front", name: "前托板", lift: 1.5, length: 38 },
          { id: "rear", name: "后托板", lift: 0.5, length: 45 }
        ]
      }),
      minLeftRatio: 0.65,
      maxRightRatio: 0.0,
      minDelta: 0.65
    }
  ];

  for (const sc of scenarios) {
    const a = sc.left(RampSim.clone(RampSim.DEFAULTS));
    const b = sc.right(RampSim.clone(RampSim.DEFAULTS));
    const res = RampSim.suggestBrakeFrogSetup(a, b);

    // Exhaustive coverage & Top 3 contract
    assert.equal(res.searchStats.topologiesEvaluated, 24, `${sc.name}: expected 24 topologies`);
    assert.equal(res.top3.length, 3, `${sc.name}: expected Top 3 plans`);
    assert.deepEqual(res.top3.map((p) => p.rank), [1, 2, 3]);
    assert.equal(res.identicalTerrains, false);

    // Distinctness across Top 3 and non-increasing scores
    const sigs = new Set(res.top3.map((p) => JSON.stringify([p.cfg.frogs, p.cfg.brakes])));
    assert.equal(sigs.size, 3, `${sc.name}: Top 3 must be distinct configs`);
    assert.ok(res.top3[0].score >= res.top3[1].score - 1e-9);
    assert.ok(res.top3[1].score >= res.top3[2].score - 1e-9);

    for (const plan of res.top3) {
      assert.deepEqual(RampSim.validate(plan.cfg), [], `${sc.name} #${plan.rank}: invalid config`);
      // Fixed geometry preserved
      assert.equal(plan.cfg.wheelDiameter, a.wheelDiameter);
      assert.equal(plan.cfg.wheelbase, a.wheelbase);
      assert.equal(plan.cfg.frameDrop, a.frameDrop);
      assert.deepEqual(plan.cfg.mounts, a.mounts);

      // Flat-ground clearance strictly holds (no dragging brakes, both main wheels grounded)
      const flat = RampSim.solve({ ...plan.cfg, terrainId: "curve", curvature: 0, position: 0 });
      assert.equal(flat.mainGrounded, 2, `${sc.name} #${plan.rank}: flat ground mainGrounded != 2`);
      const flatBrakes = flat.polygons.filter((p) => p.type === "brake");
      assert.ok(flatBrakes.length >= 1);
      for (const br of flatBrakes) {
        assert.ok(br.gap >= 0.1, `${sc.name} #${plan.rank}: flat brake gap ${br.gap} < 0.1`);
      }

      // Structured explanation contract
      assert.equal(plan.structured.brakes.length, 2);
      assert.equal(plan.structured.frogs.length, 3);
      assert.ok(plan.structured.reason.length > 10);
    }

    // Exactness check: reported Top 1 metrics match independent 48-sample solve() measurements
    const top1CfgL = { ...res.top3[0].cfg, terrainId: a.terrainId, curvature: a.curvature };
    const top1CfgR = { ...res.top3[0].cfg, terrainId: b.terrainId, curvature: b.curvature };
    const checkL = RampSim.measureBrakeContact(top1CfgL, RampSim.playRange(top1CfgL), 48);
    const checkR = RampSim.measureBrakeContact(top1CfgR, RampSim.playRange(top1CfgR), 48);
    assert.ok(Math.abs(res.after.left.ratio - checkL.ratio) < 1e-9, `${sc.name}: left ratio mismatch`);
    assert.ok(Math.abs(res.after.right.ratio - checkR.ratio) < 1e-9, `${sc.name}: right ratio mismatch`);

    // Effectiveness targets
    assert.ok(res.after.left.ratio >= sc.minLeftRatio, `${sc.name}: left ${res.after.left.ratio} < ${sc.minLeftRatio}`);
    assert.ok(res.after.right.ratio <= sc.maxRightRatio + 1e-9, `${sc.name}: right ${res.after.right.ratio} > ${sc.maxRightRatio}`);
    assert.ok(res.after.left.ratio - res.after.right.ratio >= sc.minDelta, `${sc.name}: delta too small`);
  }

  // Identical terrains still return valid Top 3 with identicalTerrains flag
  const same = RampSim.suggestBrakeFrogSetup(RampSim.clone(RampSim.DEFAULTS), RampSim.clone(RampSim.DEFAULTS));
  assert.equal(same.identicalTerrains, true);
  assert.equal(same.top3.length, 3);
});
