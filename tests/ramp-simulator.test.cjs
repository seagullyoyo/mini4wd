"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const RampSim = require("../ramp-simulator/ramp-sim-core.js");

const root = path.resolve(__dirname, "..");

test("ramp simulator solver computes valid default contact state", () => {
  assert.equal(RampSim.DEFAULTS.wheelbase, 80);
  assert.equal(RampSim.DEFAULTS.wheelDiameter, 23);
  for (const frog of RampSim.DEFAULTS.frogs) {
    assert.equal(frog.diameter, 8);
  }
  const result = RampSim.solve(RampSim.DEFAULTS);
  assert.deepEqual(result.errors, []);
  assert.equal(result.wheels.length, 4);
  const rearMain = result.wheels.find((w) => w.id === "rear-main");
  const frontMain = result.wheels.find((w) => w.id === "front-main");
  assert.equal(frontMain.x - rearMain.x, 80);
  assert.equal(frontMain.r * 2, 23);
  assert.ok(result.contacts.length >= 1);
  assert.ok(Number.isFinite(result.pose.z));
  assert.ok(result.minimumGap >= -0.01);
});

test("ramp simulator HTML loads external scripts and compare controls for CSP compatibility", () => {
  const html = fs.readFileSync(path.join(root, "ramp-simulator", "vehicle-ramp-simulator.html"), "utf8");
  assert.match(html, /<script src="\.\/ramp-sim-core\.js" defer><\/script>/);
  assert.match(html, /<script src="\.\/ramp-sim-ui\.js" defer><\/script>/);
  assert.doesNotMatch(html, /<script>(?!<\/script>)/);
  assert.match(html, /id="compare-toggle"/);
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
  // Default chassis bottom is 1.5 mm above ground (wheel radius 11.5 - frameDrop 10 = 1.5)
  assert.equal(RampSim.DEFAULTS.wheelDiameter / 2 - RampSim.DEFAULTS.frameDrop, 1.5);

  const defaultTrays = RampSim.trays(RampSim.DEFAULTS);
  const f0 = defaultTrays.find((t) => t.id === "front");
  const r0 = defaultTrays.find((t) => t.id === "rear");
  // Unlifted (lift = 0): tray top flush with chassis bottom (-10)
  assert.equal(f0.thickness, 1.5);
  assert.equal(f0.top, -10);
  assert.equal(f0.bottom, -11.5);
  assert.equal(r0.top, -10);
  assert.equal(r0.bottom, -11.5);
  // Length definitions: frontmost edge to front axle (+40), rearmost edge to rear axle (-40)
  assert.equal(f0.right - RampSim.DEFAULTS.wheelbase / 2, RampSim.DEFAULTS.mounts[0].length);
  assert.equal(-RampSim.DEFAULTS.wheelbase / 2 - r0.left, RampSim.DEFAULTS.mounts[1].length);

  const cfg = RampSim.clone(RampSim.DEFAULTS);
  cfg.mounts[0].lift = 1.5;
  cfg.mounts[0].length = 28;
  cfg.mounts[1].lift = 3;
  cfg.mounts[1].length = 48;
  cfg.frogs[2].enabled = true;
  const geo = RampSim.geometry(cfg);
  const trays = RampSim.trays(cfg);
  const frontTray = trays.find((t) => t.id === "front");
  const rearTray = trays.find((t) => t.id === "rear");
  // Lifted by 1.5 mm: tray bottom flush with chassis bottom (-10)
  assert.equal(frontTray.bottom, -10);
  assert.equal(frontTray.top, -8.5);
  assert.equal(frontTray.right - cfg.wheelbase / 2, 28);
  assert.equal(-cfg.wheelbase / 2 - rearTray.left, 48);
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
  const frogSnap = RampSim.snapDragValue("frog", "front", { x: 62.0, z: -2.0 }, RampSim.DEFAULTS);
  assert.equal(frogSnap.z, -10.75);
  assert.equal(frogSnap.x, 62.4);
  assert.equal(frogSnap.axleDist, 22.4);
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
  b.frogs[0].axleDist = 25;
  const diffs = RampSim.diffConfigs(a, b);
  assert.equal(diffs.length, 4);
  assert.match(diffs.join(" | "), /主轮 23 → 24 mm/);
  assert.match(diffs.join(" | "), /前托板 抬高 0→1\.5 mm/);
  assert.match(diffs.join(" | "), /前蛙腿 距前轴 22\.4→25/);
  assert.match(diffs.join(" | "), /前刹车海绵 关 → 开\(2mm\)/);
});
