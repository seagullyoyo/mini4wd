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

test("worldToBodyDelta and snapDragValue handle pitched drag and physical bounds clamping", () => {
  const theta = Math.PI / 6; // 30 deg
  const body = RampSim.worldToBodyDelta(Math.cos(theta) * 10, Math.sin(theta) * 10, theta);
  assert.ok(Math.abs(body.dx - 10) < 1e-9);
  assert.ok(Math.abs(body.dz) < 1e-9);

  // DEFAULTS.brakes no longer carries vertical dz offset; UI omits data-field="dz"
  for (const br of RampSim.DEFAULTS.brakes) {
    assert.equal("dz" in br, false);
  }
  const uiJs = fs.readFileSync(path.join(root, "ramp-simulator", "ramp-sim-ui.js"), "utf8");
  assert.doesNotMatch(uiJs, /data-field="dz"/);

  // Brake sponge snaps centered dx=0, stays bonded (no dz), and clamps inside tray & tire bounds
  const brakeSnap = RampSim.snapDragValue("brake", "front", { dx: 0.4 }, RampSim.DEFAULTS);
  assert.equal(brakeSnap.dx, 0);
  assert.equal("dz" in brakeSnap, false);
  assert.ok(brakeSnap.snaps.includes("贴合托板"));

  const bx = RampSim.brakeDxBounds("front", RampSim.DEFAULTS.brakes[0].length, RampSim.DEFAULTS);
  const brakeClampHi = RampSim.snapDragValue("brake", "front", { dx: 50 }, RampSim.DEFAULTS);
  const brakeClampLo = RampSim.snapDragValue("brake", "front", { dx: -50 }, RampSim.DEFAULTS);
  assert.ok(brakeClampHi.dx <= bx.max + 1e-6);
  assert.ok(brakeClampLo.dx >= bx.min - 1e-6);

  // Frog leg always locks z to tray height and clamps axleDist strictly inside tray & clear of tire
  const fbFront = RampSim.frogAxleDistBounds("front", 8, RampSim.DEFAULTS);
  const frogSnap = RampSim.snapDragValue("frog", "front", { x: 85, z: -2.0 }, RampSim.DEFAULTS);
  assert.equal(frogSnap.z, -6.9);
  assert.equal(frogSnap.axleDist, fbFront.max);
  assert.equal(frogSnap.x, 71);
  assert.ok(frogSnap.snaps.includes("与前托板齐平"));

  const frogSnapInner = RampSim.snapDragValue("frog", "front", { x: 40, z: -2.0 }, RampSim.DEFAULTS);
  assert.ok(frogSnapInner.axleDist >= fbFront.min - 1e-6);

  // validate() rejects out-of-tray, tire-interfering, and overlapping frog/brake placements
  const badFrogOut = RampSim.clone(RampSim.DEFAULTS);
  badFrogOut.frogs[0].axleDist = 35; // Ø8 edge at 79 > 75 front tray edge
  assert.ok(RampSim.validate(badFrogOut).length > 0);

  const badFrogTire = RampSim.clone(RampSim.DEFAULTS);
  badFrogTire.frogs[0].axleDist = 12; // inside tire radius 11.4 + frog radius 4 = 15.4
  assert.ok(RampSim.validate(badFrogTire).length > 0);

  const badFrogOverlap = RampSim.clone(RampSim.DEFAULTS);
  badFrogOverlap.frogs[2].enabled = true;
  badFrogOverlap.frogs[2].axleDist = 32; // overlaps waist frog at 30.6
  assert.ok(RampSim.validate(badFrogOverlap).length > 0);

  const badBrakeOut = RampSim.clone(RampSim.DEFAULTS);
  badBrakeOut.brakes[0].enabled = true;
  badBrakeOut.brakes[0].dx = 15; // overhangs tray right edge
  assert.ok(RampSim.validate(badBrakeOut).length > 0);

  const badBrakeTire = RampSim.clone(RampSim.DEFAULTS);
  badBrakeTire.brakes[0].enabled = true;
  badBrakeTire.brakes[0].dx = -10; // hits front tire at x=51.4
  assert.ok(RampSim.validate(badBrakeTire).length > 0);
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
      minLeftRatio: 0.35,
      maxRightRatio: 0.40,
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

      // Strict physical assembly bounds: inside tray, clear of tires, bonded flush (no dz), no frog overlap
      const rMain = plan.cfg.wheelDiameter / 2;
      const trays = RampSim.trays(plan.cfg);
      for (const bCfg of plan.cfg.brakes) {
        assert.equal("dz" in bCfg, false);
        if (!bCfg.enabled) continue;
        const bb = RampSim.brakeDxBounds(bCfg.id, bCfg.length, plan.cfg);
        assert.ok(bb.valid, `${sc.name} #${plan.rank}: brake ${bCfg.id} invalid span`);
        assert.ok(bCfg.dx >= bb.min - 1e-6 && bCfg.dx <= bb.max + 1e-6, `${sc.name} #${plan.rank}: brake ${bCfg.id} dx=${bCfg.dx} outside [${bb.min}, ${bb.max}]`);
      }
      for (const fCfg of plan.cfg.frogs) {
        if (!fCfg.enabled) continue;
        const tr = trays.find((t) => t.id === RampSim.trayIdForFrog(fCfg.id));
        const fx = RampSim.frogX(fCfg, plan.cfg), rf = fCfg.diameter / 2;
        assert.ok(fx - rf >= tr.left - 1e-6 && fx + rf <= tr.right + 1e-6, `${sc.name} #${plan.rank}: frog ${fCfg.id} outside tray`);
        const axleX = fCfg.id === "front" ? plan.cfg.wheelbase / 2 : -plan.cfg.wheelbase / 2;
        assert.ok(Math.abs(fx - axleX) >= rMain + rf - 1e-6, `${sc.name} #${plan.rank}: frog ${fCfg.id} interferes with main wheel`);
      }
      if (plan.cfg.frogs[1].enabled && plan.cfg.frogs[2].enabled) {
        const sep = Math.abs(RampSim.frogX(plan.cfg.frogs[1], plan.cfg) - RampSim.frogX(plan.cfg.frogs[2], plan.cfg));
        assert.ok(sep >= (plan.cfg.frogs[1].diameter + plan.cfg.frogs[2].diameter) / 2 - 1e-6);
      }

      // Flat-ground clearance strictly holds (no dragging brakes, both main wheels grounded)
      const flat = RampSim.solve({ ...plan.cfg, terrainId: "curve", curvature: 0, position: 0 });
      assert.equal(flat.mainGrounded, 2, `${sc.name} #${plan.rank}: flat ground mainGrounded != 2`);
      const flatBrakes = flat.polygons.filter((p) => p.type === "brake");
      assert.ok(flatBrakes.length >= 1);
      for (const br of flatBrakes) {
        assert.equal(br.bonded, true);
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

  // Identical terrains return an honest infeasible baseline with zero frogs and zero brakes ("如无必要勿增")
  const same = RampSim.suggestBrakeFrogSetup(RampSim.clone(RampSim.DEFAULTS), RampSim.clone(RampSim.DEFAULTS));
  assert.equal(same.identicalTerrains, true);
  assert.equal(same.feasible, false);
  assert.equal(same.top3.length, 1);
  assert.equal(same.top3[0].cfg.brakes.some((b) => b.enabled), false);
  assert.equal(same.top3[0].cfg.frogs.some((f) => f.enabled), false);
});

test("suggestBrakeFrogSetup finds asymmetric dual-brake optima and prunes non-touching brakes", () => {
  // User scenario: front/rear mount lift 1.5 mm, lengths 35/50 mm, tires 22.8 mm, Super BA vs R=480
  const base = RampSim.clone(RampSim.DEFAULTS);
  base.wheelDiameter = 22.8;
  base.mounts = [
    { id: "front", name: "前托板", lift: 1.5, length: 35 },
    { id: "rear", name: "后托板", lift: 1.5, length: 50 }
  ];
  const leftSuperBa = { ...RampSim.clone(base), terrainId: "super-ba" };
  const rightR480 = { ...RampSim.clone(base), terrainId: "curve", curvature: 1 / 480 };

  const res = RampSim.suggestBrakeFrogSetup(leftSuperBa, rightR480);
  assert.equal(res.feasible, true);
  const top1 = res.top3[0];
  assert.deepEqual(RampSim.validate(top1.cfg), []);
  assert.equal(top1.cfg.brakes[0].enabled, true, "Top 1 should enable front brake");
  assert.equal(top1.cfg.brakes[1].enabled, true, "Top 1 should enable rear brake");
  assert.ok(top1.metrics.left.frontRatio > 0, "Top 1 front brake must contact Left");
  assert.ok(top1.metrics.left.rearRatio > 0, "Top 1 rear brake must contact Left");
  assert.ok(top1.metrics.left.ratio >= 0.25, `Top 1 left ratio ${top1.metrics.left.ratio} < 0.25`);
  assert.equal(top1.metrics.right.ratio, 0, "Top 1 should maintain 0% contact on Right R=480");

  // Also test lift=0 on SuperBA vs R=480 and swap R=480 vs SuperBA, plus R=144 vs R=480
  const base0 = RampSim.clone(RampSim.DEFAULTS);
  const checkPairs = [
    [leftSuperBa, rightR480],
    [{ ...RampSim.clone(base0), terrainId: "super-ba" }, RampSim.clone(base0)],
    [rightR480, leftSuperBa],
    [{ ...RampSim.clone(base), curvature: 1 / 144 }, rightR480]
  ];
  for (const [lCfg, rCfg] of checkPairs) {
    const out = RampSim.suggestBrakeFrogSetup(lCfg, rCfg);
    assert.equal(out.feasible, true);
    for (const plan of out.top3) {
      if (plan.cfg.brakes[0].enabled && plan.cfg.brakes[1].enabled && plan.metrics.left.ratio > 0) {
        assert.ok(plan.metrics.left.frontRatio > 0, `Dual-brake #${plan.rank} has dead front brake`);
        assert.ok(plan.metrics.left.rearRatio > 0, `Dual-brake #${plan.rank} has dead rear brake`);
      }
    }
  }
});

test("suggestBrakeFrogSetup enforces Occam's razor on infeasible pairs and strict ablation optimality on feasible pairs", () => {
  // 1. User counterexample: κL=0.000786 (R=1272.3) vs κR=0.00208333 (R=480) with lift=1.5/1.5
  const baseLift15 = RampSim.clone(RampSim.DEFAULTS);
  baseLift15.wheelDiameter = 22.8;
  baseLift15.mounts = [
    { id: "front", name: "前托板", lift: 1.5, length: 35 },
    { id: "rear", name: "后托板", lift: 1.5, length: 50 }
  ];
  const infeasibleCases = [
    {
      name: "Counterexample 0.000786 vs 0.00208333 (lift 1.5)",
      left: { ...RampSim.clone(baseLift15), terrainId: "curve", curvature: 0.000786 },
      right: { ...RampSim.clone(baseLift15), terrainId: "curve", curvature: 0.00208333 }
    },
    {
      name: "Flat vs R480 (lift 0)",
      left: { ...RampSim.clone(RampSim.DEFAULTS), terrainId: "curve", curvature: 0 },
      right: { ...RampSim.clone(RampSim.DEFAULTS), terrainId: "curve", curvature: 1 / 480 }
    },
    {
      name: "Flat vs R480 (lift 1.5)",
      left: { ...RampSim.clone(baseLift15), terrainId: "curve", curvature: 0 },
      right: { ...RampSim.clone(baseLift15), terrainId: "curve", curvature: 1 / 480 }
    },
    {
      name: "R2400 vs R480 (lift 1.5)",
      left: { ...RampSim.clone(baseLift15), terrainId: "curve", curvature: 1 / 2400 },
      right: { ...RampSim.clone(baseLift15), terrainId: "curve", curvature: 1 / 480 }
    },
    {
      name: "Ultra-high lift 10/10 R480 vs Flat",
      left: (() => { const c = RampSim.clone(RampSim.DEFAULTS); c.mounts[0].lift = 10; c.mounts[1].lift = 10; return c; })(),
      right: (() => { const c = RampSim.clone(RampSim.DEFAULTS); c.mounts[0].lift = 10; c.mounts[1].lift = 10; c.curvature = 0; return c; })()
    }
  ];

  for (const ic of infeasibleCases) {
    const res = RampSim.suggestBrakeFrogSetup(ic.left, ic.right);
    assert.equal(res.feasible, false, `${ic.name}: must report infeasible`);
    assert.ok(res.infeasibleReason.length > 10, `${ic.name}: must explain why`);
    assert.equal(res.top3.length, 1, `${ic.name}: should return single clean minimal baseline`);
    assert.equal(res.top3[0].cfg.brakes.some((b) => b.enabled), false, `${ic.name}: must not add useless brakes`);
    assert.equal(res.top3[0].cfg.frogs.some((f) => f.enabled), false, `${ic.name}: must not add useless frogs`);
  }

  // 2. When lift=0, 0.000786 vs 0.00208333 IS physically feasible and achieves strong Left > Right
  const lift0L = { ...RampSim.clone(RampSim.DEFAULTS), curvature: 0.000786 };
  const lift0R = { ...RampSim.clone(RampSim.DEFAULTS), curvature: 0.00208333 };
  const resLift0 = RampSim.suggestBrakeFrogSetup(lift0L, lift0R);
  assert.equal(resLift0.feasible, true);
  assert.ok(resLift0.after.left.ratio >= 0.35, `Expected lift=0 left >= 35%, got ${resLift0.after.left.ratio}`);
  assert.ok(resLift0.after.left.strength >= 30, `Expected lift=0 strength >= 30, got ${resLift0.after.left.strength}`);
  assert.ok(resLift0.after.right.ratio <= 0.10, `Expected lift=0 right <= 10%, got ${resLift0.after.right.ratio}`);
  assert.ok(resLift0.after.left.ratio > resLift0.after.right.ratio);

  // 3. Strict ablation optimality invariant on feasible Top 1: every enabled frog & brake must contribute strictly
  const ablationPairs = [
    [{ ...RampSim.clone(baseLift15), terrainId: "super-ba" }, { ...RampSim.clone(baseLift15), terrainId: "curve", curvature: 1 / 480 }],
    [{ ...RampSim.clone(baseLift15), terrainId: "curve", curvature: 1 / 480 }, { ...RampSim.clone(baseLift15), terrainId: "super-ba" }],
    [{ ...RampSim.clone(baseLift15), terrainId: "curve", curvature: 1 / 144 }, { ...RampSim.clone(baseLift15), terrainId: "curve", curvature: 1 / 480 }],
    [{ ...RampSim.clone(baseLift15), terrainId: "curve", curvature: 1 / 144 }, { ...RampSim.clone(baseLift15), terrainId: "super-ba" }],
    [(() => { const c = RampSim.clone(RampSim.DEFAULTS); c.mounts[0].lift = -1; c.mounts[1].lift = -1; c.curvature = 1 / 144; return c; })(),
     (() => { const c = RampSim.clone(RampSim.DEFAULTS); c.mounts[0].lift = -1; c.mounts[1].lift = -1; c.curvature = 1 / 480; return c; })()],
    [(() => { const c = RampSim.clone(RampSim.DEFAULTS); c.mounts[0].lift = 4; c.mounts[1].lift = 4; return c; })(),
     (() => { const c = RampSim.clone(RampSim.DEFAULTS); c.mounts[0].lift = 4; c.mounts[1].lift = 4; c.curvature = 0; return c; })()]
  ];
  for (const [lCfg, rCfg] of ablationPairs) {
    const out = RampSim.suggestBrakeFrogSetup(lCfg, rCfg);
    assert.equal(out.feasible, true);
    const t1 = out.top3[0];
    assert.ok(t1.score > 0);
    assert.ok(t1.metrics.left.ratio > t1.metrics.right.ratio);
    for (let i = 0; i < 3; i++) {
      if (!t1.cfg.frogs[i].enabled) continue;
      const alt = RampSim.clone(t1.cfg);
      alt.frogs[i].enabled = false;
      const mLA = RampSim.measureBrakeContact({ ...alt, terrainId: lCfg.terrainId, curvature: lCfg.curvature }, RampSim.playRange({ ...alt, terrainId: lCfg.terrainId, curvature: lCfg.curvature }), 48);
      const mRB = RampSim.measureBrakeContact({ ...alt, terrainId: rCfg.terrainId, curvature: rCfg.curvature }, RampSim.playRange({ ...alt, terrainId: rCfg.terrainId, curvature: rCfg.curvature }), 48);
      const degraded = mLA.strength < t1.metrics.left.strength - 1e-6 || mLA.ratio < t1.metrics.left.ratio - 1e-6 || mRB.ratio > t1.metrics.right.ratio + 1e-6 || mLA.dualRatio < t1.metrics.left.dualRatio - 1e-6;
      assert.ok(degraded, `Top 1 frog ${t1.cfg.frogs[i].id} was redundant (removing it did not help Left or protect Right)`);
    }
  }
});

test("measureBrakeContact quantifies area, duration, and entry angle and prefers full engagement over tiny point grazes", () => {
  assert.equal(RampSim.BRAKE_WIDTH, 55);
  assert.equal(RampSim.BRAKE_COMPRESSION, 0.5);

  const base = RampSim.clone(RampSim.DEFAULTS);
  base.mounts[0].lift = 1.5;
  base.mounts[1].lift = 1.5;

  // 1. On Super BA, 15.5mm slope-matched beveled front brake vs 4mm point-graze sliver
  const sSliver = { ...RampSim.clone(base), terrainId: "super-ba" };
  sSliver.frogs[0].enabled = false;
  sSliver.frogs[2].enabled = false;
  sSliver.brakes[0] = { ...sSliver.brakes[0], enabled: true, thickness: 1, thin: 0.3, length: 4, dx: 12.3 };
  const sWedge = RampSim.clone(sSliver);
  sWedge.brakes[0] = { ...sWedge.brakes[0], enabled: true, thickness: 3, thin: 0.3, length: 15.5, dx: 6.5 };

  const mSliver = RampSim.measureBrakeContact(sSliver, RampSim.playRange(sSliver), 48);
  const mWedge = RampSim.measureBrakeContact(sWedge, RampSim.playRange(sWedge), 48);
  assert.ok(mSliver.strength > 0 && mSliver.avgContactArea > 0 && mSliver.avgEntryAngleDeg > 0);
  assert.ok(mWedge.strength >= 2.5 * mSliver.strength, `Expected wedge strength >= 2.5x sliver (${mWedge.strength} vs ${mSliver.strength})`);
  assert.ok(mWedge.avgContactArea >= 2.0 * mSliver.avgContactArea, `Expected wedge area >= 2x sliver (${mWedge.avgContactArea} vs ${mSliver.avgContactArea})`);

  // 2. On R480, beveled 3/0.3 L14 rear sponge vs flat 3/3 L14 rear sponge
  const cFlat = RampSim.clone(base);
  cFlat.frogs.forEach((f) => { f.enabled = false; });
  cFlat.brakes[1] = { ...cFlat.brakes[1], enabled: true, thickness: 3, thin: 3, length: 14, dx: 0 };
  const cBevel = RampSim.clone(cFlat);
  cBevel.brakes[1].thin = 0.3;

  const mFlat = RampSim.measureBrakeContact(cFlat, RampSim.playRange(cFlat), 48);
  const mBevel = RampSim.measureBrakeContact(cBevel, RampSim.playRange(cBevel), 48);
  assert.ok(mBevel.strength >= 2.0 * mFlat.strength, `Expected beveled R480 strength >= 2x flat (${mBevel.strength} vs ${mFlat.strength})`);
  assert.ok(mBevel.avgContactArea >= 2.0 * mFlat.avgContactArea, `Expected beveled R480 area >= 2x flat (${mBevel.avgContactArea} vs ${mFlat.avgContactArea})`);

  // 3. Optimizer with quantified Braking Strength avoids <6mm slivers and achieves strong separation
  const pairs = [
    [{ ...RampSim.clone(base), terrainId: "super-ba" }, RampSim.clone(base)],
    [{ ...RampSim.clone(RampSim.DEFAULTS), terrainId: "super-ba" }, RampSim.clone(RampSim.DEFAULTS)],
    [{ ...RampSim.clone(base), curvature: 1 / 144 }, RampSim.clone(base)],
    [{ ...RampSim.clone(RampSim.DEFAULTS), curvature: 1 / 144 }, RampSim.clone(RampSim.DEFAULTS)]
  ];
  for (const [idx, [lCfg, rCfg]] of pairs.entries()) {
    const out = RampSim.suggestBrakeFrogSetup(lCfg, rCfg);
    assert.equal(out.feasible, true, `Pair ${idx} should be feasible`);
    const top1 = out.top3[0];
    assert.equal(top1.metrics.right.ratio, 0, `Pair ${idx} should have 0% Right contact`);
    for (const b of top1.cfg.brakes) {
      if (b.enabled) assert.ok(b.length >= 6, `Pair ${idx} brake ${b.id} length=${b.length} < 6mm`);
    }
    if (idx === 0) assert.ok(top1.metrics.left.strength >= 25, `Super BA lift 1.5 strength ${top1.metrics.left.strength} < 25`);
  }
});

test("brake edge-distance helpers convert flush/inset distances accurately and HTML includes flat-ground blueprint modal", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const cfg = RampSim.clone(RampSim.DEFAULTS);
  // Front brake flush with front tray outer edge (edgeDist = 0)
  const dxFrontFlush = RampSim.brakeDxFromEdgeDist("front", 0, 10, cfg);
  assert.ok(Math.abs(RampSim.brakeEdgeDist({ id: "front", length: 10, dx: dxFrontFlush }, cfg)) < 1e-9);
  // Rear brake flush with rear tray outer edge (edgeDist = 0)
  const dxRearFlush = RampSim.brakeDxFromEdgeDist("rear", 0, 14, cfg);
  assert.ok(Math.abs(RampSim.brakeEdgeDist({ id: "rear", length: 14, dx: dxRearFlush }, cfg)) < 1e-9);

  // Round-trip conversion with non-zero edge inset & custom tray lengths
  cfg.mounts[0].length = 42;
  cfg.mounts[1].length = 58;
  const dxF5 = RampSim.brakeDxFromEdgeDist("front", 5.2, 12, cfg);
  const dxR7 = RampSim.brakeDxFromEdgeDist("rear", 7.4, 16, cfg);
  assert.ok(Math.abs(RampSim.brakeEdgeDist({ id: "front", length: 12, dx: dxF5 }, cfg) - 5.2) < 1e-9);
  assert.ok(Math.abs(RampSim.brakeEdgeDist({ id: "rear", length: 16, dx: dxR7 }, cfg) - 7.4) < 1e-9);

  const ebF = RampSim.brakeEdgeDistBounds("front", 12, cfg);
  const ebR = RampSim.brakeEdgeDistBounds("rear", 16, cfg);
  assert.equal(ebF.valid, true);
  assert.equal(ebR.valid, true);
  assert.ok(ebF.minEdge < 1e-9 && ebF.maxEdge > 10);
  assert.ok(ebR.minEdge < 1e-9 && ebR.maxEdge > 10);

  // Structured summary in suggestBrakeFrogSetup uses intuitive edge distance instead of Δx
  const sba = { ...RampSim.clone(RampSim.DEFAULTS), terrainId: "super-ba" };
  const r480 = RampSim.clone(RampSim.DEFAULTS);
  const sug = RampSim.suggestBrakeFrogSetup(sba, r480);
  const frontSummary = sug.top3[0].structured.brakes[0].summary;
  const rearSummary = sug.top3[0].structured.brakes[1].summary;
  assert.doesNotMatch(frontSummary, /Δx/);
  assert.doesNotMatch(rearSummary, /Δx/);
  if (sug.top3[0].cfg.brakes[0].enabled) assert.match(frontSummary, /前沿/);
  if (sug.top3[0].cfg.brakes[1].enabled) assert.match(rearSummary, /后沿/);

  // Blueprint modal & SVG containers and playback loupe exist in HTML & UI script
  const html = fs.readFileSync(path.join(__dirname, "..", "ramp-simulator", "vehicle-ramp-simulator.html"), "utf8");
  const uiJs = fs.readFileSync(path.join(__dirname, "..", "ramp-simulator", "ramp-sim-ui.js"), "utf8");
  assert.match(html, /id="blueprint-modal"/);
  assert.match(html, /id="blueprint-svg"/);
  assert.match(html, /id="blueprint-export"/);
  assert.match(html, /\.blueprint-dialog\{/);
  assert.match(html, /id="scene-loupe"/);
  assert.match(html, /id="scene-loupe-svg"/);
  assert.match(html, /\.scene-loupe\{/);
  assert.match(uiJs, /function updateLoupe\(/);
  assert.match(uiJs, /function hideLoupe\(/);
});

test("solver prevents brake/frog ground penetration and UI clips surface/polygon strokes cleanly inside boundaries", () => {
  const fs = require("node:fs");
  const path = require("node:path");

  // 1. Overlapping waist frog + rear brake across multiple curves & super-ba never penetrates ground
  for (const tid of ["curve", "super-ba"]) {
    const curvs = tid === "curve" ? [0, 1 / 480, 1 / 144] : [0];
    for (const curv of curvs) {
      for (const th of [1, 2, 3]) {
        const cfg = RampSim.clone(RampSim.DEFAULTS);
        cfg.terrainId = tid;
        cfg.curvature = curv;
        cfg.mounts[0].lift = 1.5;
        cfg.mounts[1].lift = 1.5;
        cfg.frogs[0].enabled = false;
        cfg.frogs[1] = { id: "waist", name: "腰部蛙腿", enabled: true, axleDist: 30.6, diameter: 8, preset: "8" };
        cfg.frogs[2].enabled = false;
        cfg.brakes[1] = { id: "rear", name: "后刹车海绵", enabled: true, thickness: th, thin: 0.3, length: 14, dx: 0 };
        const rng = RampSim.playRange(cfg);
        for (let i = 0; i <= 50; i++) {
          const pos = rng.min + (rng.max - rng.min) * i / 50;
          const s = RampSim.solve({ ...cfg, position: pos });
          assert.ok(s.minimumGap >= -1e-6, `${tid} curv=${curv} th=${th} pos=${pos}: minimumGap=${s.minimumGap}`);
        }
      }
    }
  }

  // 2. With lift=1.5, 830 (d=8) waist frog holds 3mm brake above track when frog touches; 620 (d=6) lets 3mm brake touch and lifts frog
  const c830 = RampSim.clone(RampSim.DEFAULTS);
  c830.terrainId = "curve";
  c830.curvature = 1 / 480;
  c830.mounts[1].lift = 1.5;
  c830.frogs[0].enabled = false;
  c830.frogs[1] = { id: "waist", name: "腰部蛙腿", enabled: true, axleDist: 30.6, diameter: 8, preset: "8" };
  c830.brakes[1] = { id: "rear", name: "后刹车海绵", enabled: true, thickness: 3, thin: 0.3, length: 18, dx: 0 };
  const s830 = RampSim.solve({ ...c830, position: 0.7 });
  const waist830 = s830.wheels.find((w) => w.id === "waist");
  const brake830 = s830.polygons.find((p) => p.id === "brake-rear");
  assert.equal(waist830.touching, true);
  assert.equal(brake830.touching, false);
  assert.ok(brake830.rawGap > 0.1, `Expected positive brake gap under 830 frog, got ${brake830.rawGap}`);

  const c620 = RampSim.clone(c830);
  c620.frogs[1].diameter = 6;
  c620.frogs[1].preset = "6";
  const s620 = RampSim.solve({ ...c620, position: 0.7 });
  const waist620 = s620.wheels.find((w) => w.id === "waist");
  const brake620 = s620.polygons.find((p) => p.id === "brake-rear");
  assert.equal(brake620.touching, true);
  assert.equal(waist620.touching, false);
  assert.ok(waist620.rawGap > 0.1, `Expected 620 frog lifted above ground by 3mm brake, got ${waist620.rawGap}`);

  // 3. UI clips terrain surface stroke below ground line & polygon strokes inside edges, without <title> tooltip popup in drawScene
  const uiJs = fs.readFileSync(path.join(__dirname, "..", "ramp-simulator", "ramp-sim-ui.js"), "utf8");
  assert.match(uiJs, /terrain-surface-clip-/);
  assert.match(uiJs, /poly-clip-/);
  assert.match(uiJs, /data-contact-dot/);
  const drawSceneMatch = uiJs.match(/function drawScene\([\s\S]*?\n  \}/);
  assert.ok(drawSceneMatch, "Expected drawScene function in ramp-sim-ui.js");
  assert.doesNotMatch(drawSceneMatch[0], /element\(svg,'title'\)/);
});

test("45°坡弯 preset obstacle matches physical gauge dimensions (34.4cm surface, ~34.1cm proj, 2.786cm rise) and supports brake optimization", () => {
  const obs = RampSim.OBSTACLES.find((o) => o.id === "bank-45");
  assert.ok(obs, "Expected bank-45 obstacle in OBSTACLES");
  assert.equal(obs.name, "45°坡弯");

  const cfg = { ...RampSim.clone(RampSim.DEFAULTS), terrainId: "bank-45" };
  assert.deepEqual(RampSim.validate(cfg), []);
  const t = RampSim.terrain(cfg);
  assert.equal(t.kind, "curve");
  assert.equal(t.id, "bank-45");

  // Surface length = 154 mm flat + 190 mm arc = 344.0 mm (34.4 cm)
  const arcLen = t.R * t.angle;
  assert.ok(Math.abs(t.flatLead + arcLen - 344.0) < 0.01, `Expected 344mm total surface length, got ${t.flatLead + arcLen}`);
  // Horizontal projection = 154 + endX ≈ 341.25 mm (~33.8-34.1 cm)
  const totalHoriz = t.flatLead + t.endX;
  assert.ok(totalHoriz > 337 && totalHoriz < 342, `Expected ~33.8-34.1cm horizontal projection, got ${totalHoriz}mm`);
  // Vertical rise at arc end = 27.86 mm (2.786 cm)
  const riseAtEnd = RampSim.ground(t.endX, t);
  assert.ok(Math.abs(riseAtEnd - 27.86) < 0.01, `Expected 27.86mm vertical rise, got ${riseAtEnd}mm`);
  // Radius ~ 643.2 mm, curvature ~ 0.001555 mm^-1, angle ~ 16.93 deg (0.2954 rad)
  assert.ok(Math.abs(t.R - 643.18) < 0.5);
  assert.ok(Math.abs(t.angleDeg - 16.93) < 0.1);
  assert.ok(Array.isArray(t.markers) && t.markers.length === 3);
  assert.match(RampSim.describeTerrain(cfg), /45°坡弯/);

  // Full playRange traversal is valid and free of penetration
  const rng = RampSim.playRange(cfg);
  assert.ok(rng.min < -0.8 && rng.max > 3.0);
  for (let i = 0; i <= 40; i++) {
    const pos = rng.min + (rng.max - rng.min) * i / 40;
    const s = RampSim.solve({ ...cfg, position: pos });
    assert.equal(s.errors.length, 0);
    assert.ok(s.minimumGap >= -1e-6, `Penetration at pos=${pos}: ${s.minimumGap}`);
  }

  // Optimization: Super BA (left: brake hard) vs 45°坡弯 (right: avoid brake rub)
  const leftSba = { ...RampSim.clone(RampSim.DEFAULTS), terrainId: "super-ba" };
  const rightBank = { ...RampSim.clone(RampSim.DEFAULTS), terrainId: "bank-45" };
  const sug = RampSim.suggestBrakeFrogSetup(leftSba, rightBank);
  assert.equal(sug.feasible, true);
  assert.equal(sug.searchStats.topologiesEvaluated, 24);
  assert.equal(sug.top3.length, 3);
  assert.ok(sug.top3[0].metrics.left.strength > 5, `Expected strong braking on Super BA, got ${sug.top3[0].metrics.left.strength}`);
  assert.ok(sug.top3[0].metrics.right.ratio < sug.top3[0].metrics.left.ratio, "Expected strictly less brake contact on 45°坡弯");
});
