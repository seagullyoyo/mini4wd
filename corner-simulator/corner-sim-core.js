(function(root) {
  'use strict';
  const D2R = Math.PI / 180;
  const LANE_WIDTH = 110; // fixed 5-lane net track width (mm)
  const LANE_PITCH = 115; // 110 mm net width + ~5 mm divider wall
  const CURVE_PRESETS = [
    { id: 'lane-1', lane: 1, name: '1道', desc: '最内 · 曲率最大', radius: 500 },
    { id: 'lane-2', lane: 2, name: '2道', desc: '内侧', radius: 500 + LANE_PITCH },
    { id: 'lane-3', lane: 3, name: '3道', desc: '中道', radius: 500 + LANE_PITCH * 2 },
    { id: 'lane-4', lane: 4, name: '4道', desc: '外侧', radius: 500 + LANE_PITCH * 3 },
    { id: 'lane-5', lane: 5, name: '5道', desc: '最外 · 曲率最小', radius: 500 + LANE_PITCH * 4 },
    { id: 'flat', lane: 0, name: '直道', desc: 'κ = 0', radius: Infinity },
  ];
  // Top-down vehicle body coordinates (mm):
  // +x = right side of car, +y = forward (front of car).
  // Origin (0, 0) = midpoint between front and rear main roller axles.
  const DEFAULTS = {
    curvature: 1 / 500, // mm^-1 (5-lane Lane 1, R_c = 500 mm)
    laneWidth: LANE_WIDTH,
    turnDir: 'left',    // 'left' (outer wall on right +x) or 'right' (outer wall on left -x)
    position: 0.6,      // progress along track in units of rollerBase: <0 straight, 0 entry, >0 in curve
    rollerBase: 130,    // front-to-rear main roller longitudinal span (mm)
    frontMainWidth: 104,// outer-to-outer width of front main rollers (mm)
    rearMainWidth: 104, // outer-to-outer width of rear main rollers (mm)
    frontMainDiameter: 13,
    rearMainDiameter: 19,
    auxSymmetric: false,
    auxRollers: [
      { id: 'front-aux-l', side: 'left', end: 'front', name: '左前辅助导轮', enabled: true, x: -41.5, y: 71.0, diameter: 19, preset: '19' },
      { id: 'front-aux-r', side: 'right', end: 'front', name: '右前辅助导轮', enabled: true, x: 41.5, y: 71.0, diameter: 19, preset: '19' },
      { id: 'rear-aux-l', side: 'left', end: 'rear', name: '左后辅助导轮', enabled: false, x: -44.0, y: -72.0, diameter: 13, preset: '13' },
      { id: 'rear-aux-r', side: 'right', end: 'rear', name: '右后辅助导轮', enabled: false, x: 44.0, y: -72.0, diameter: 13, preset: '13' },
    ],
  };

  const clone = (value) => JSON.parse(JSON.stringify(value));
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  function validate(cfg) {
    const errors = [];
    function inRange(v, lo, hi, label) {
      if (!Number.isFinite(v) || v < lo || v > hi) errors.push(`${label}须在 ${lo}–${hi} mm 之间`);
    }
    inRange(cfg.rollerBase, 60, 200, '导轮前后距');
    inRange(cfg.frontMainWidth, 50, LANE_WIDTH - 1, '前主导轮总宽');
    inRange(cfg.rearMainWidth, 50, LANE_WIDTH - 1, '后主导轮总宽');
    inRange(cfg.frontMainDiameter, 5, 30, '前主导轮外径');
    inRange(cfg.rearMainDiameter, 5, 30, '后主导轮外径');
    if (!Number.isFinite(cfg.curvature) || cfg.curvature < 0 || cfg.curvature > 0.008) {
      errors.push('弯道曲率 κ 须在 0–0.008 mm⁻¹ 之间（0 为直道）');
    }
    if (cfg.curvature > 0 && 1 / cfg.curvature <= LANE_WIDTH / 2 + 20) {
      errors.push('弯道半径过小，须大于跑道半宽 + 20 mm');
    }
    if (!Number.isFinite(cfg.position) || cfg.position < -1.2 || cfg.position > 1.6) {
      errors.push('过弯位置超出范围');
    }
    for (const a of cfg.auxRollers || []) {
      if (!a.enabled) continue;
      inRange(a.diameter, 5, 30, a.name + '外径');
      inRange(a.x, -80, 80, a.name + '横向 x');
      inRange(a.y, -120, 120, a.name + '纵向 y');
    }
    return errors;
  }

  // Track geometry in world coordinates (X, Y):
  // Car travels +Y along straight (s <= 0), then curves at s > 0 into a circular arc
  // of centerline radius R_c = 1/κ.
  // sign = +1 for left turn (center of curvature at (-R_c, 0), outer wall on right +X)
  // sign = -1 for right turn (center of curvature at (+R_c, 0), outer wall on left -X)
  function track(cfg) {
    const R = cfg.curvature === 0 ? Infinity : 1 / cfg.curvature;
    const W = LANE_WIDTH;
    const halfW = W / 2;
    const dir = cfg.turnDir === 'right' ? -1 : 1;
    const cx = Number.isFinite(R) ? -dir * R : 0;
    const cy = 0;
    return {
      R,
      W,
      halfW,
      dir,
      cx,
      cy,
      rOuter: Number.isFinite(R) ? R + halfW : Infinity,
      rInner: Number.isFinite(R) ? R - halfW : Infinity,
      curvature: cfg.curvature,
    };
  }

  // Centerline frame at arc-length s (s <= 0 straight, s > 0 circular arc):
  // returns { x, y, heading, tx, ty, outX, outY }
  // heading = angle of forward tangent measured CCW from +Y (0 on straight, +theta on left turn)
  // out = unit normal pointing toward the OUTER wall (right +X on left turn, left -X on right turn)
  function centerlineAt(s, t) {
    if (!Number.isFinite(t.R) || s <= 0) {
      return { x: 0, y: s, heading: 0, tx: 0, ty: 1, outX: t.dir, outY: 0 };
    }
    const alpha = s / t.R; // arc angle in radians >= 0
    const heading = t.dir * alpha;
    // Center of curvature is (cx, 0) = (-dir * R, 0).
    // At s = 0, vector from center to (0,0) is (+dir * R, 0).
    // Rotating by heading = dir * alpha gives:
    const cosA = Math.cos(alpha), sinA = Math.sin(alpha);
    const outX = t.dir * cosA;
    const outY = sinA;
    const x = t.cx + t.R * outX;
    const y = t.cy + t.R * outY;
    const tx = -t.dir * sinA;
    const ty = cosA;
    return { x, y, heading, tx, ty, outX, outY };
  }

  // Point on outer (+1) or inner (-1) wall at arc-length s along centerline
  function wallPointAt(s, which, t) {
    const c = centerlineAt(s, t);
    const offset = which === 'outer' ? t.halfW : -t.halfW;
    return { x: c.x + offset * c.outX, y: c.y + offset * c.outY };
  }

  // Exact signed distance from world point (wx, wy) to the outer wall and inner wall
  // (positive when strictly inside the lane, negative when penetrating past the wall).
  // Also returns closest wall point and inward unit normal.
  function wallDistances(wx, wy, t) {
    if (!Number.isFinite(t.R)) {
      const outX = t.dir * t.halfW;
      const inX = -t.dir * t.halfW;
      const dOut = t.halfW - t.dir * wx;
      const dIn = t.halfW + t.dir * wx;
      return {
        outer: { distance: dOut, x: outX, y: wy, nx: -t.dir, ny: 0 },
        inner: { distance: dIn, x: inX, y: wy, nx: t.dir, ny: 0 },
      };
    }
    // Straight piece (y <= 0) and circular arc piece (angle >= 0 from (cx, 0) to (0, 0)):
    // For outer wall (convex boundary of the lane): signed distance = min of distances to the two pieces?
    // Actually both pieces are C1-tangent at y = 0!
    // In the half-plane y <= 0, the nearest point on the C1 wall is on the straight line (x = ±halfW, y = wy).
    // In the half-plane y > 0, the nearest point on the C1 wall is on the circular arc centered at (cx, 0).
    // Let's verify: the straight line meets the circle orthogonally to the line y = 0, so y = 0 is the exact Voronoi boundary!
    if (wy <= 0) {
      const outX = t.dir * t.halfW;
      const inX = -t.dir * t.halfW;
      return {
        outer: { distance: t.halfW - t.dir * wx, x: outX, y: wy, nx: -t.dir, ny: 0 },
        inner: { distance: t.halfW + t.dir * wx, x: inX, y: wy, nx: t.dir, ny: 0 },
      };
    }
    const dx = wx - t.cx;
    const dy = wy - t.cy;
    const rho = Math.hypot(dx, dy) || 1e-9;
    const ux = dx / rho;
    const uy = dy / rho;
    return {
      outer: {
        distance: t.rOuter - rho,
        x: t.cx + t.rOuter * ux,
        y: t.cy + t.rOuter * uy,
        nx: -ux,
        ny: -uy,
      },
      inner: {
        distance: rho - t.rInner,
        x: t.cx + t.rInner * ux,
        y: t.cy + t.rInner * uy,
        nx: ux,
        ny: uy,
      },
    };
  }

  function geometry(cfg) {
    const halfL = cfg.rollerBase / 2;
    const rf = cfg.frontMainDiameter / 2;
    const rr = cfg.rearMainDiameter / 2;
    const xf = Math.max(0, cfg.frontMainWidth / 2 - rf);
    const xr = Math.max(0, cfg.rearMainWidth / 2 - rr);
    const rollers = [
      { id: 'front-main-l', name: '左前主导轮', kind: 'main', end: 'front', side: 'left', x: -xf, y: halfL, r: rf, diameter: cfg.frontMainDiameter },
      { id: 'front-main-r', name: '右前主导轮', kind: 'main', end: 'front', side: 'right', x: xf, y: halfL, r: rf, diameter: cfg.frontMainDiameter },
      { id: 'rear-main-l', name: '左后主导轮', kind: 'main', end: 'rear', side: 'left', x: -xr, y: -halfL, r: rr, diameter: cfg.rearMainDiameter },
      { id: 'rear-main-r', name: '右后主导轮', kind: 'main', end: 'rear', side: 'right', x: xr, y: -halfL, r: rr, diameter: cfg.rearMainDiameter },
    ];
    for (const a of cfg.auxRollers || []) {
      if (!a.enabled) continue;
      rollers.push({
        id: a.id,
        name: a.name,
        kind: 'aux',
        end: a.end,
        side: a.side,
        x: a.x,
        y: a.y,
        r: a.diameter / 2,
        diameter: a.diameter,
      });
    }
    const arms = [
      { id: 'spine', a: { x: 0, y: -halfL }, b: { x: 0, y: halfL } },
      { id: 'front-bar', a: { x: -xf, y: halfL }, b: { x: xf, y: halfL } },
      { id: 'rear-bar', a: { x: -xr, y: -halfL }, b: { x: xr, y: -halfL } },
    ];
    for (const a of cfg.auxRollers || []) {
      if (!a.enabled) continue;
      const anchorY = a.end === 'front' ? halfL : -halfL;
      const anchorX = clamp(a.x, a.end === 'front' ? -xf : -xr, a.end === 'front' ? xf : xr);
      arms.push({ id: `${a.id}-arm`, a: { x: anchorX, y: anchorY }, b: { x: a.x, y: a.y }, aux: true });
    }
    return { rollers, arms, halfL, xf, xr };
  }

  // Transform body-local (x, y) to world (wx, wy) given pose { x, y, heading }.
  // At heading = 0: body +x -> world +X, body +y -> world +Y.
  // Rotating CCW by heading:
  //   wx = pose.x + cos(h)*x - sin(h)*y
  //   wy = pose.y + sin(h)*x + cos(h)*y
  function transform(p, pose) {
    const c = Math.cos(pose.heading), s = Math.sin(pose.heading);
    return { x: pose.x + c * p.x - s * p.y, y: pose.y + s * p.x + c * p.y };
  }

  function solve(cfg) {
    const errors = validate(cfg);
    if (errors.length) return { errors };
    const t = track(cfg);
    const geo = geometry(cfg);
    const s = cfg.position * cfg.rollerBase;
    const cl = centerlineAt(s, t);

    // For a given relative yaw psi (rad), find the maximum lateral offset u along cl.out
    // such that no roller penetrates the outer wall.
    function maxOutwardU(psi) {
      const heading = cl.heading + psi;
      const c = Math.cos(heading), sn = Math.sin(heading);
      function minOuterGap(u) {
        const px = cl.x + u * cl.outX;
        const py = cl.y + u * cl.outY;
        let minG = Infinity;
        for (const r of geo.rollers) {
          const wx = px + c * r.x - sn * r.y;
          const wy = py + sn * r.x + c * r.y;
          const g = wallDistances(wx, wy, t).outer.distance - r.r;
          if (g < minG) minG = g;
        }
        return minG;
      }
      // Bracket u: minOuterGap(u) is monotonically decreasing with u.
      let lo = -t.W, hi = t.W;
      // Ensure lo is feasible (gap >= 0) and hi penetrates (gap < 0)
      while (minOuterGap(lo) < 0 && lo > -t.W * 4) lo -= t.W;
      while (minOuterGap(hi) > 0 && hi < t.W * 4) hi += t.W;
      for (let i = 0; i < 42; i++) {
        const mid = (lo + hi) / 2;
        if (minOuterGap(mid) >= 0) lo = mid;
        else hi = mid;
      }
      // Check inner wall clearance at u = lo
      const px = cl.x + lo * cl.outX;
      const py = cl.y + lo * cl.outY;
      let minInner = Infinity;
      for (const r of geo.rollers) {
        const wx = px + c * r.x - sn * r.y;
        const wy = py + sn * r.x + c * r.y;
        const g = wallDistances(wx, wy, t).inner.distance - r.r;
        if (g < minInner) minInner = g;
      }
      return { u: lo, minInner };
    }

    // Coarse search over relative yaw psi in [-24 deg, +24 deg] maximizing outward u
    // while preferring poses that do not penetrate the inner wall (minInner >= -0.002).
    const count = 240, minPsi = -24 * D2R, maxPsi = 24 * D2R, step = (maxPsi - minPsi) / count;
    let bestIdx = Math.floor(count / 2), bestScore = -Infinity;
    function scoreOf(res) {
      // Strong penalty if inner wall is penetrated so car stays inside lane whenever geometrically possible
      return res.minInner < -0.001 ? res.u + res.minInner * 1000 : res.u;
    }
    for (let i = 0; i <= count; i++) {
      const psi = minPsi + i * step;
      const sc = scoreOf(maxOutwardU(psi));
      if (sc > bestScore) { bestScore = sc; bestIdx = i; }
    }
    let lo = minPsi + Math.max(0, bestIdx - 2) * step;
    let hi = minPsi + Math.min(count, bestIdx + 2) * step;
    const ratio = (Math.sqrt(5) - 1) / 2;
    for (let i = 0; i < 40; i++) {
      const a = hi - ratio * (hi - lo);
      const b = lo + ratio * (hi - lo);
      if (scoreOf(maxOutwardU(a)) > scoreOf(maxOutwardU(b))) hi = b;
      else lo = a;
    }
    let psi = (lo + hi) / 2;
    if (Math.abs(psi) < 1e-8) psi = 0;
    const best = maxOutwardU(psi);
    const pose = {
      x: cl.x + best.u * cl.outX,
      y: cl.y + best.u * cl.outY,
      heading: cl.heading + psi,
      yaw: psi,
      lateralOffset: best.u,
      station: s,
    };

    const tol = 0.01;
    const rollers = geo.rollers.map((r) => {
      const w = transform(r, pose);
      const wd = wallDistances(w.x, w.y, t);
      const outerGapRaw = wd.outer.distance - r.r;
      const innerGapRaw = wd.inner.distance - r.r;
      const touchingOuter = outerGapRaw <= tol;
      const touchingInner = innerGapRaw <= tol;
      return {
        ...r,
        wx: w.x,
        wy: w.y,
        outerGap: Math.max(0, outerGapRaw),
        innerGap: Math.max(0, innerGapRaw),
        outerGapRaw,
        innerGapRaw,
        outerContact: wd.outer,
        innerContact: wd.inner,
        touchingOuter,
        touchingInner,
        touching: touchingOuter || touchingInner,
      };
    });

    const arms = geo.arms.map((arm) => ({
      ...arm,
      wa: transform(arm.a, pose),
      wb: transform(arm.b, pose),
    }));

    const outerContacts = rollers.filter((r) => r.touchingOuter);
    const innerContacts = rollers.filter((r) => r.touchingInner);
    const minInnerGap = Math.min(...rollers.map((r) => r.innerGapRaw));
    const jammed = minInnerGap < -0.05;
    const maxRight = Math.max(...rollers.map((r) => r.x + r.r));
    const minLeft = Math.min(...rollers.map((r) => r.x - r.r));
    const maxWidth = maxRight - minLeft;

    return {
      errors: [],
      cfg: clone(cfg),
      track: t,
      centerline: cl,
      geometry: geo,
      pose,
      rollers,
      arms,
      outerContacts,
      innerContacts,
      minInnerGap: Math.max(0, minInnerGap),
      jammed,
      maxWidth,
    };
  }

  // Convert world delta (dwx, dwy) to body-local delta (dx, dy) for car heading.
  function worldToBodyDelta(dwx, dwy, heading) {
    const c = Math.cos(heading), s = Math.sin(heading);
    return { dx: c * dwx + s * dwy, dy: -s * dwx + c * dwy };
  }

  // Pick nearest enabled auxiliary roller within maxWorldDist (for proximity auto-snap dragging).
  function pickDraggable(state, wx, wy, maxWorldDist) {
    if (!state || state.errors?.length) return null;
    let best = null;
    for (const r of state.rollers || []) {
      if (r.kind !== 'aux') continue;
      const centerDist = Math.hypot(wx - r.wx, wy - r.wy);
      const dist = Math.max(0, centerDist - r.r);
      if (dist > maxWorldDist) continue;
      if (!best || dist < best.dist - 1e-6 || (Math.abs(dist - best.dist) <= 1e-6 && centerDist < best.centerDist)) {
        best = { kind: 'aux', id: r.id, side: r.side, end: r.end, name: r.name, dist, centerDist, center: { x: r.wx, y: r.wy }, radius: r.r };
      }
    }
    if (!best) return null;
    return { ...best, distance: best.dist, snapped: best.dist > 1e-6 };
  }

  function snapDragValue(rollerId, local, cfg) {
    const round1 = (v) => Math.round(v * 10) / 10;
    const snaps = [];
    const target = (cfg.auxRollers || []).find((a) => a.id === rollerId);
    const r = target ? target.diameter / 2 : 9.5;
    const sign = target && target.side === 'left' ? -1 : 1;
    let x = clamp(local.x, -80, 80);
    let y = clamp(local.y, -120, 120);

    // Keep side consistent when symmetric mode is on
    if (cfg.auxSymmetric) {
      if (sign > 0 && x < 5) x = 5;
      if (sign < 0 && x > -5) x = -5;
    }

    // Magnetic snap to regulation 104mm / 105mm outer width
    const x104 = sign * (52 - r);
    const x105 = sign * (52.5 - r);
    const halfL = cfg.rollerBase / 2;
    const mainY = target && target.end === 'rear' ? -halfL : halfL;

    if (Math.abs(x - x104) <= 0.7) { x = round1(x104); snaps.push('总宽 104mm'); }
    else if (Math.abs(x - x105) <= 0.7) { x = round1(x105); snaps.push('105mm 规限'); }
    else { x = round1(x); }

    if (Math.abs(y - mainY) <= 0.8) { y = round1(mainY); snaps.push('与主导轮齐平'); }
    else { y = round1(y); }

    return { x, y, snaps };
  }

  function nudgeAux(rollerId, dx, dy, cfg) {
    const target = (cfg.auxRollers || []).find((a) => a.id === rollerId && a.enabled);
    if (!target) return null;
    const round2 = (v) => Math.round(v * 100) / 100;
    let x = round2(clamp(target.x + dx, -80, 80));
    const y = round2(clamp(target.y + dy, -120, 120));
    if (cfg.auxSymmetric) {
      if (target.side === 'right' && x < 5) x = 5;
      if (target.side === 'left' && x > -5) x = -5;
    }
    return { x, y };
  }

  function diffConfigs(a, b) {
    const diffs = [];
    const n = (v) => Number(v).toFixed(1).replace(/\.0$/, '');
    const ne = (u, v, eps = 0.05) => Math.abs(u - v) > eps;
    if (ne(a.rollerBase, b.rollerBase)) diffs.push(`导轮前后距 ${n(a.rollerBase)} → ${n(b.rollerBase)} mm`);
    if (ne(a.frontMainWidth, b.frontMainWidth)) diffs.push(`前主宽 ${n(a.frontMainWidth)} → ${n(b.frontMainWidth)} mm`);
    if (ne(a.rearMainWidth, b.rearMainWidth)) diffs.push(`后主宽 ${n(a.rearMainWidth)} → ${n(b.rearMainWidth)} mm`);
    if (ne(a.frontMainDiameter, b.frontMainDiameter)) diffs.push(`前主导轮 Ø${n(a.frontMainDiameter)} → Ø${n(b.frontMainDiameter)}`);
    if (ne(a.rearMainDiameter, b.rearMainDiameter)) diffs.push(`后主导轮 Ø${n(a.rearMainDiameter)} → Ø${n(b.rearMainDiameter)}`);
    for (const ra of a.auxRollers || []) {
      const rb = (b.auxRollers || []).find((x) => x.id === ra.id);
      if (!rb) continue;
      if (ra.enabled !== rb.enabled) {
        diffs.push(`${ra.name} ${ra.enabled ? '开' : '关'} → ${rb.enabled ? '开' : '关'}`);
        continue;
      }
      if (!ra.enabled) continue;
      const parts = [];
      if (ne(ra.x, rb.x)) parts.push(`x ${n(ra.x)}→${n(rb.x)}`);
      if (ne(ra.y, rb.y)) parts.push(`y ${n(ra.y)}→${n(rb.y)}`);
      if (ne(ra.diameter, rb.diameter)) parts.push(`Ø${n(ra.diameter)}→Ø${n(rb.diameter)}`);
      if (parts.length) diffs.push(`${ra.name} ${parts.join(' · ')}`);
    }
    return diffs;
  }

  root.CornerSim = {
    LANE_WIDTH,
    LANE_PITCH,
    CURVE_PRESETS,
    DEFAULTS,
    clone,
    clamp,
    validate,
    track,
    centerlineAt,
    wallPointAt,
    wallDistances,
    geometry,
    transform,
    solve,
    worldToBodyDelta,
    pickDraggable,
    snapDragValue,
    nudgeAux,
    diffConfigs,
  };
  if (typeof module === 'object' && module.exports) module.exports = root.CornerSim;
})(typeof window !== 'undefined' ? window : globalThis);
