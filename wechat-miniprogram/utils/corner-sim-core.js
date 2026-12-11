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
  // Legal roller outer diameter intervals (mm): (12.6, 13.2], (16.6, 17.2], (18.6, 19.2]
  const LEGAL_DIAMETER_BANDS = [
    { id: '13', name: '13mm系', rangeText: '(12.6, 13.2]', minExclusive: 12.6, maxInclusive: 13.2, nominal: 13.0, samples: [13.0, 13.2, 12.8] },
    { id: '17', name: '17mm系', rangeText: '(16.6, 17.2]', minExclusive: 16.6, maxInclusive: 17.2, nominal: 17.0, samples: [17.0, 17.2, 16.8] },
    { id: '19', name: '19mm系', rangeText: '(18.6, 19.2]', minExclusive: 18.6, maxInclusive: 19.2, nominal: 19.0, samples: [19.0, 19.2, 18.8] },
  ];
  const AUX_DIAMETER_OPTIONS = [13.0, 13.2, 12.8, 17.0, 17.2, 16.8, 19.0, 19.2, 18.8];
  const MAX_REGULATION_WIDTH = 105.0;
  const MAX_REGULATION_LENGTH = 165.0;
  const DEFAULT_WHEELBASE = 80.0;
  const COLLAPSE_MIN = 1.5;
  const COLLAPSE_MAX = 3.0;
  const COLLAPSE_RAMP_MM = 24.0;
  const STEADY_POSITION = 1.05;
  const TRAJECTORY_POSITIONS = [-1.05, -0.55, -0.22, 0.0, 0.16, 0.34, 0.52, 0.70, 0.88, STEADY_POSITION];

  // Top-down vehicle body coordinates (mm):
  // +x = right side of car, +y = forward (front of car).
  // Origin (0, 0) = midpoint between front and rear wheel axles (front axle at +wheelbase/2, rear axle at -wheelbase/2).
  const DEFAULTS = {
    curvature: 1 / 500, // mm^-1 (5-lane Lane 1, R_c = 500 mm)
    laneWidth: LANE_WIDTH,
    turnDir: 'left',    // 'left' (outer wall on right +x) or 'right' (outer wall on left -x)
    position: 0.6,      // progress along track in units of roller span: <0 straight, 0 entry, >0 in curve
    wheelbase: DEFAULT_WHEELBASE, // tire axle-to-axle wheelbase (mm): front wheel axle +40, rear wheel axle -40
    rollerBase: 130,    // front-to-rear main roller longitudinal span (mm) when frontMainY/rearMainY omitted
    frontMainWidth: 104,// outer-to-outer width of front main rollers (mm)
    rearMainWidth: 104, // outer-to-outer width of rear main rollers (mm)
    frontMainDiameter: 13,
    rearMainDiameter: 19,
    frontCollapse: 0,   // spring-loaded front stay (龙头) lateral collapse travel: 0 (rigid) or [1.5, 3.0] mm
    rearCollapse: 0,    // spring-loaded rear stay (凤尾) lateral collapse travel: 0 (rigid) or [1.5, 3.0] mm
    auxSymmetric: false,
    auxRollers: [
      { id: 'front-aux-l', side: 'left', end: 'front', name: '左前辅助导轮', enabled: true, x: -41.5, y: 71.0, diameter: 19, preset: '19', syncCollapse: true },
      { id: 'front-aux-r', side: 'right', end: 'front', name: '右前辅助导轮', enabled: true, x: 41.5, y: 71.0, diameter: 19, preset: '19', syncCollapse: true },
      { id: 'rear-aux-l', side: 'left', end: 'rear', name: '左后辅助导轮', enabled: false, x: -44.0, y: -72.0, diameter: 13, preset: '13', syncCollapse: true },
      { id: 'rear-aux-r', side: 'right', end: 'rear', name: '右后辅助导轮', enabled: false, x: 44.0, y: -72.0, diameter: 13, preset: '13', syncCollapse: true },
    ],
  };

  const clone = (value) => JSON.parse(JSON.stringify(value));
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const round1 = (v) => Math.round(v * 10) / 10;
  const round2 = (v) => Math.round(v * 100) / 100;
  const floor1 = (v) => Math.floor((v + 1e-7) * 10) / 10;
  const ceil1 = (v) => Math.ceil((v - 1e-7) * 10) / 10;
  const floor2 = (v) => Math.floor((v + 1e-7) * 100) / 100;
  const smooth01 = (t) => {
    const x = clamp(t, 0, 1);
    return x * x * (3 - 2 * x);
  };

  function isLegalStayCollapse(v) {
    const num = Number(v === undefined ? 0 : v);
    if (!Number.isFinite(num)) return false;
    return num >= -1e-6 && num <= COLLAPSE_MAX + 1e-6;
  }

  function snapStayCollapse(v) {
    const num = Number(v || 0);
    if (!Number.isFinite(num) || num <= 0.05) return 0;
    return round1(clamp(num, 0, COLLAPSE_MAX));
  }

  function isLegalRollerDiameter(d) {
    if (!Number.isFinite(d)) return false;
    return LEGAL_DIAMETER_BANDS.some((b) => d > b.minExclusive + 1e-6 && d <= b.maxInclusive + 1e-6);
  }

  function bandForRollerDiameter(d) {
    const num = Number(d);
    if (!Number.isFinite(num)) return LEGAL_DIAMETER_BANDS[0];
    for (const b of LEGAL_DIAMETER_BANDS) {
      if (num > b.minExclusive + 1e-6 && num <= b.maxInclusive + 1e-6) return b;
    }
    let best = LEGAL_DIAMETER_BANDS[0];
    let bestDist = Infinity;
    for (const b of LEGAL_DIAMETER_BANDS) {
      const dist = Math.min(Math.abs(num - b.nominal), Math.abs(num - b.minExclusive), Math.abs(num - b.maxInclusive));
      if (dist < bestDist) { bestDist = dist; best = b; }
    }
    return best;
  }

  function snapLegalRollerDiameter(d) {
    const b = bandForRollerDiameter(d);
    const num = Number(d);
    if (!Number.isFinite(num)) return b.nominal;
    return round2(clamp(num, b.minExclusive + 0.05, b.maxInclusive));
  }

  function resolveMainPositions(cfg) {
    const wheelbase = Number.isFinite(cfg.wheelbase) ? cfg.wheelbase : DEFAULT_WHEELBASE;
    const frontAxleY = wheelbase / 2;
    const rearAxleY = -wheelbase / 2;
    const hasExplicitY = Number.isFinite(cfg.frontMainY) && Number.isFinite(cfg.rearMainY);
    const fallbackHalf = (Number.isFinite(cfg.rollerBase) ? cfg.rollerBase : 130) / 2;
    const frontMainY = hasExplicitY ? cfg.frontMainY : fallbackHalf;
    const rearMainY = hasExplicitY ? cfg.rearMainY : -fallbackHalf;
    const rollerSpan = frontMainY - rearMainY;
    return { wheelbase, frontAxleY, rearAxleY, frontMainY, rearMainY, rollerSpan, hasExplicitY };
  }

  function validate(cfg) {
    const errors = [];
    function inRange(v, lo, hi, label) {
      if (!Number.isFinite(v) || v < lo || v > hi) errors.push(`${label}须在 ${lo}–${hi} mm 之间`);
    }
    const mp = resolveMainPositions(cfg);
    if (mp.hasExplicitY) {
      inRange(mp.rollerSpan, 60, 200, '前后主导轮纵向跨距');
      inRange(mp.frontMainY, 10, 120, '前主导轮纵向 y');
      inRange(mp.rearMainY, -120, -10, '后主导轮纵向 y');
    } else {
      inRange(cfg.rollerBase, 60, 200, '导轮前后距');
    }
    inRange(cfg.frontMainWidth, 50, LANE_WIDTH - 1, '前主导轮总宽');
    inRange(cfg.rearMainWidth, 50, LANE_WIDTH - 1, '后主导轮总宽');
    inRange(cfg.frontMainDiameter, 5, 30, '前主导轮外径');
    inRange(cfg.rearMainDiameter, 5, 30, '后主导轮外径');
    if (cfg.frontCollapse !== undefined) inRange(Number(cfg.frontCollapse), 0, 6, '龙头溃缩空间');
    if (cfg.rearCollapse !== undefined) inRange(Number(cfg.rearCollapse), 0, 6, '凤尾溃缩空间');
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

  // Strict tournament & physical chassis regulation check:
  // 1) All main & enabled aux roller diameters in (12.6, 13.2], (16.6, 17.2], or (18.6, 19.2] mm
  // 2) Static uncollapsed width <= 105 mm, static length <= 165 mm across all installed rollers
  // 3) All front rollers (main + aux) rear edge y - r >= +wheelbase/2 (do not cross behind front wheel axle)
  // 4) All rear rollers (main + aux) front edge y + r <= -wheelbase/2 (do not cross ahead of rear wheel axle)
  // 5) Stay spring collapse travel is either 0 (rigid) or in [1.5, 3.0] mm
  function validateRegulation(cfg) {
    const errors = [];
    const mp = resolveMainPositions(cfg);
    if (!Number.isFinite(mp.wheelbase) || mp.wheelbase < 40 || mp.wheelbase > 120) {
      errors.push('前后轮轴距须在 40–120 mm 之间');
    }
    if (!isLegalStayCollapse(cfg.frontCollapse)) {
      errors.push('龙头溃缩上限须在 [0, 3.0] mm 之间（弹簧常规上限 1.5–3.0 mm，0 为刚性不溃缩）');
    }
    if (!isLegalStayCollapse(cfg.rearCollapse)) {
      errors.push('凤尾溃缩上限须在 [0, 3.0] mm 之间（弹簧常规上限 1.5–3.0 mm，0 为刚性不溃缩）');
    }
    if (!isLegalRollerDiameter(cfg.frontMainDiameter)) {
      errors.push('前主导轮外径须在 (12.6, 13.2]、(16.6, 17.2] 或 (18.6, 19.2] mm 内');
    }
    if (!isLegalRollerDiameter(cfg.rearMainDiameter)) {
      errors.push('后主导轮外径须在 (12.6, 13.2]、(16.6, 17.2] 或 (18.6, 19.2] mm 内');
    }
    for (const a of cfg.auxRollers || []) {
      if (!a.enabled) continue;
      if (!isLegalRollerDiameter(a.diameter)) {
        errors.push(`${a.name}外径须在 (12.6, 13.2]、(16.6, 17.2] 或 (18.6, 19.2] mm 内`);
      }
    }

    const geo = geometry(cfg);
    for (const r of geo.rollers) {
      if (r.end === 'front' && r.y - r.r < mp.frontAxleY - 1e-5) {
        errors.push(`${r.name}后缘 (y=${(r.y - r.r).toFixed(1)}) 越过了前轮中轴 (+${mp.frontAxleY.toFixed(1)}mm)`);
      }
      if (r.end === 'rear' && r.y + r.r > mp.rearAxleY + 1e-5) {
        errors.push(`${r.name}前沿 (y=${(r.y + r.r).toFixed(1)}) 越过了后轮中轴 (${mp.rearAxleY.toFixed(1)}mm)`);
      }
    }

    const maxRight = Math.max(...geo.rollers.map((r) => r.x + r.r));
    const minLeft = Math.min(...geo.rollers.map((r) => r.x - r.r));
    const maxWidth = maxRight - minLeft;
    if (maxWidth > MAX_REGULATION_WIDTH + 1e-5) {
      errors.push(`装好导轮后车宽 ${maxWidth.toFixed(2)}mm 超过 105mm 规限`);
    }

    const maxFront = Math.max(...geo.rollers.map((r) => r.y + r.r));
    const minRear = Math.min(...geo.rollers.map((r) => r.y - r.r));
    const maxLength = maxFront - minRear;
    if (maxLength > MAX_REGULATION_LENGTH + 1e-5) {
      errors.push(`装好导轮后总长 ${maxLength.toFixed(2)}mm 超过 165mm 规限`);
    }

    return errors;
  }

  // Clamp main & auxiliary rollers in-place so total width <= 105.0 mm, total length (including all enabled aux rollers) <= 165.0 mm,
  // legal roller diameters & stay collapse limits hold, and no roller crosses its wheel mid-axle.
  function clampToRegulation(cfg, opts = {}) {
    if (!cfg || typeof cfg !== 'object') return cfg;
    const minWb = Number.isFinite(opts.minWheelbase) ? opts.minWheelbase : 40;
    const maxWb = Number.isFinite(opts.maxWheelbase) ? opts.maxWheelbase : 120;
    cfg.wheelbase = round1(clamp(Number(cfg.wheelbase) || DEFAULT_WHEELBASE, minWb, maxWb));
    const fAxle = cfg.wheelbase / 2;
    const rAxle = -cfg.wheelbase / 2;

    cfg.frontMainDiameter = snapLegalRollerDiameter(cfg.frontMainDiameter);
    cfg.rearMainDiameter = snapLegalRollerDiameter(cfg.rearMainDiameter);
    cfg.frontMainWidth = round1(clamp(Number(cfg.frontMainWidth) || 104, 70, MAX_REGULATION_WIDTH));
    cfg.rearMainWidth = round1(clamp(Number(cfg.rearMainWidth) || 104, 70, MAX_REGULATION_WIDTH));
    cfg.frontCollapse = snapStayCollapse(cfg.frontCollapse);
    cfg.rearCollapse = snapStayCollapse(cfg.rearCollapse);

    const rf = cfg.frontMainDiameter / 2;
    const rr = cfg.rearMainDiameter / 2;
    const mp = resolveMainPositions(cfg);
    const fyMin = ceil1(fAxle + rf);
    const ryMax = floor1(rAxle - rr);
    let fy = Math.max(fyMin, round1(mp.frontMainY));
    let ry = Math.min(ryMax, round1(mp.rearMainY));

    if ((fy + rf) - (ry - rr) > MAX_REGULATION_LENGTH) {
      const excess = (fy + rf) - (ry - rr) - MAX_REGULATION_LENGTH;
      const trimF = Math.min(fy - fyMin, excess / 2);
      fy = Math.max(fyMin, floor1(fy - trimF));
      if ((fy + rf) - (ry - rr) > MAX_REGULATION_LENGTH) {
        ry = Math.min(ryMax, ceil1(fy + rf - MAX_REGULATION_LENGTH + rr));
      }
      if ((fy + rf) - (ry - rr) > MAX_REGULATION_LENGTH) {
        fy = Math.max(fyMin, floor1(ry - rr + MAX_REGULATION_LENGTH - rf));
      }
    }

    const auxList = Array.isArray(cfg.auxRollers) ? cfg.auxRollers : [];
    for (const a of auxList) {
      a.diameter = snapLegalRollerDiameter(a.diameter);
      a.preset = bandForRollerDiameter(a.diameter).id;
      if (!a.enabled) continue;
      const r = a.diameter / 2;
      const maxAbsX = floor2(MAX_REGULATION_WIDTH / 2 - r);
      if (cfg.auxSymmetric) {
        const sign = a.side === 'left' ? -1 : 1;
        const absX = round2(clamp(Math.abs(Number(a.x) || 43), 5, maxAbsX));
        a.x = sign * absX;
      } else {
        a.x = round2(clamp(Number(a.x) || 0, -maxAbsX, maxAbsX));
      }
      if (a.end === 'front') {
        a.y = Math.max(ceil1(fAxle + r), round1(Number.isFinite(Number(a.y)) ? Number(a.y) : fy));
      } else {
        a.y = Math.min(floor1(rAxle - r), round1(Number.isFinite(Number(a.y)) ? Number(a.y) : ry));
      }
    }

    const frontAux = auxList.filter((a) => a.enabled && a.end === 'front');
    const rearAux = auxList.filter((a) => a.enabled && a.end === 'rear');
    const getMaxFront = () => Math.max(fy + rf, ...frontAux.map((a) => a.y + a.diameter / 2));
    const getMinRear = () => Math.min(ry - rr, ...rearAux.map((a) => a.y - a.diameter / 2));
    const clampFrontAuxTo = (minRearVal) => {
      for (const a of frontAux) {
        const ra = a.diameter / 2;
        const yLo = ceil1(fAxle + ra);
        const yHi = floor1(minRearVal + MAX_REGULATION_LENGTH - ra);
        a.y = Math.max(yLo, Math.min(a.y, yHi));
      }
    };
    const clampRearAuxTo = (maxFrontVal) => {
      for (const a of rearAux) {
        const ra = a.diameter / 2;
        const yHi = floor1(rAxle - ra);
        const yLo = ceil1(maxFrontVal - MAX_REGULATION_LENGTH + ra);
        a.y = Math.min(yHi, Math.max(a.y, yLo));
      }
    };

    if (getMaxFront() - getMinRear() > MAX_REGULATION_LENGTH + 1e-7) {
      if (opts.priorityEnd === 'front') {
        clampFrontAuxTo(getMinRear());
        if (getMaxFront() - getMinRear() > MAX_REGULATION_LENGTH + 1e-7) clampRearAuxTo(getMaxFront());
      } else if (opts.priorityEnd === 'rear') {
        clampRearAuxTo(getMaxFront());
        if (getMaxFront() - getMinRear() > MAX_REGULATION_LENGTH + 1e-7) clampFrontAuxTo(getMinRear());
      } else {
        if (frontAux.length && rearAux.length) {
          const halfExcess = (getMaxFront() - getMinRear() - MAX_REGULATION_LENGTH) / 2;
          for (const a of frontAux) {
            const ra = a.diameter / 2;
            a.y = Math.max(ceil1(fAxle + ra), floor1(a.y - halfExcess));
          }
        }
        clampRearAuxTo(getMaxFront());
        if (getMaxFront() - getMinRear() > MAX_REGULATION_LENGTH + 1e-7) clampFrontAuxTo(getMinRear());
      }

      if (getMaxFront() - getMinRear() > MAX_REGULATION_LENGTH + 1e-7) {
        if (opts.priorityEnd === 'rear') {
          fy = Math.max(fyMin, floor1(getMinRear() + MAX_REGULATION_LENGTH - rf));
          if (getMaxFront() - getMinRear() > MAX_REGULATION_LENGTH + 1e-7) {
            ry = Math.min(ryMax, ceil1(getMaxFront() - MAX_REGULATION_LENGTH + rr));
          }
        } else {
          ry = Math.min(ryMax, ceil1(getMaxFront() - MAX_REGULATION_LENGTH + rr));
          if (getMaxFront() - getMinRear() > MAX_REGULATION_LENGTH + 1e-7) {
            fy = Math.max(fyMin, floor1(getMinRear() + MAX_REGULATION_LENGTH - rf));
          }
        }
      }
    }

    cfg.frontMainY = fy;
    cfg.rearMainY = ry;
    cfg.rollerBase = round1(fy - ry);
    return cfg;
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
  function centerlineAt(s, t) {
    if (!Number.isFinite(t.R) || s <= 0) {
      return { x: 0, y: s, heading: 0, tx: 0, ty: 1, outX: t.dir, outY: 0 };
    }
    const alpha = s / t.R;
    const heading = t.dir * alpha;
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

  // Zero-allocation scalar signed distances for hot solver inner loops
  function outerWallDistanceScalar(wx, wy, t) {
    if (!Number.isFinite(t.R) || wy <= 0) {
      return t.halfW - t.dir * wx;
    }
    return t.rOuter - Math.hypot(wx - t.cx, wy - t.cy);
  }

  function innerWallDistanceScalar(wx, wy, t) {
    if (!Number.isFinite(t.R) || wy <= 0) {
      return t.halfW + t.dir * wx;
    }
    return Math.hypot(wx - t.cx, wy - t.cy) - t.rInner;
  }

  // Exact signed distance from world point (wx, wy) to the outer wall and inner wall
  // (positive when strictly inside the lane, negative when penetrating past the wall).
  // Also returns closest wall point and inward unit normal.
  function wallDistances(wx, wy, t) {
    if (!Number.isFinite(t.R) || wy <= 0) {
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
    const mp = resolveMainPositions(cfg);
    const { wheelbase, frontAxleY, rearAxleY, frontMainY, rearMainY, rollerSpan } = mp;
    const halfL = rollerSpan / 2;
    const rf = cfg.frontMainDiameter / 2;
    const rr = cfg.rearMainDiameter / 2;
    const xf = Math.max(0, cfg.frontMainWidth / 2 - rf);
    const xr = Math.max(0, cfg.rearMainWidth / 2 - rr);
    const frontCollapse = Math.max(0, Number(cfg.frontCollapse) || 0);
    const rearCollapse = Math.max(0, Number(cfg.rearCollapse) || 0);
    const rollers = [
      { id: 'front-main-l', name: '左前主导轮', kind: 'main', end: 'front', side: 'left', x: -xf, y: frontMainY, r: rf, diameter: cfg.frontMainDiameter, syncCollapse: true },
      { id: 'front-main-r', name: '右前主导轮', kind: 'main', end: 'front', side: 'right', x: xf, y: frontMainY, r: rf, diameter: cfg.frontMainDiameter, syncCollapse: true },
      { id: 'rear-main-l', name: '左后主导轮', kind: 'main', end: 'rear', side: 'left', x: -xr, y: rearMainY, r: rr, diameter: cfg.rearMainDiameter, syncCollapse: true },
      { id: 'rear-main-r', name: '右后主导轮', kind: 'main', end: 'rear', side: 'right', x: xr, y: rearMainY, r: rr, diameter: cfg.rearMainDiameter, syncCollapse: true },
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
        syncCollapse: a.syncCollapse !== false,
      });
    }
    const arms = [
      { id: 'spine', a: { x: 0, y: rearMainY }, b: { x: 0, y: frontMainY } },
      { id: 'front-bar', end: 'front', stayBar: true, a: { x: -xf, y: frontMainY }, b: { x: xf, y: frontMainY } },
      { id: 'rear-bar', end: 'rear', stayBar: true, a: { x: -xr, y: rearMainY }, b: { x: xr, y: rearMainY } },
    ];
    for (const a of cfg.auxRollers || []) {
      if (!a.enabled) continue;
      const sync = a.syncCollapse !== false;
      const anchorY = sync
        ? (a.end === 'front' ? frontMainY : rearMainY)
        : (a.end === 'front' ? Math.min(frontMainY, Math.max(frontAxleY + 4, a.y)) : Math.max(rearMainY, Math.min(rearAxleY - 4, a.y)));
      const anchorX = sync
        ? clamp(a.x, a.end === 'front' ? -xf : -xr, a.end === 'front' ? xf : xr)
        : clamp(a.x * 0.4, -18, 18);
      arms.push({ id: `${a.id}-arm`, end: a.end, syncCollapse: sync, a: { x: anchorX, y: anchorY }, b: { x: a.x, y: a.y }, aux: true });
    }
    return { rollers, arms, halfL, rollerSpan, wheelbase, frontAxleY, rearAxleY, frontMainY, rearMainY, xf, xr, frontCollapse, rearCollapse };
  }

  function transform(p, pose) {
    const c = Math.cos(pose.heading), s = Math.sin(pose.heading);
    return { x: pose.x + c * p.x - s * p.y, y: pose.y + s * p.x + c * p.y };
  }

  function solve(cfg) {
    const errors = validate(cfg);
    if (errors.length) return { errors };
    const t = track(cfg);
    const geo = geometry(cfg);
    const s = cfg.position * geo.rollerSpan;
    const cl = centerlineAt(s, t);
    const rollerList = geo.rollers;
    const nRollers = rollerList.length;
    const isStraight = !Number.isFinite(t.R);

    // Spring-loaded stay on-demand collapse bounds (actual deflection ∈ [0, collapseCap]):
    // - Straight (κ=0) or before stay enters curve (s + mainY <= 0): 0 mm (no collapse).
    // - Front stay entry: bounded by exact geometric inward bend of curved outer wall rOuter*(1 - cos(sFront/R)),
    //   so the stay only compresses as pushed by the wall (never pre-collapsing ahead of the wall!).
    // - Rear stay in curve: compresses from 0 up to rearCollapse cap as rear enters curve, stopping early
    //   in recoverStayDeflection() whenever a non-collapsing aux roller contacts the outer wall first.
    let frontAllow = 0;
    let rearAllow = 0;
    if (!isStraight) {
      if (geo.frontCollapse > 0) {
        const wyF = cl.y + geo.frontMainY;
        if (wyF > 0) {
          const ReF = t.rOuter - cfg.frontMainDiameter * 0.5;
          const wallBendF = wyF >= ReF ? ReF : (ReF - Math.sqrt(ReF * ReF - wyF * wyF));
          frontAllow = Math.min(geo.frontCollapse, wallBendF);
        }
      }
      if (geo.rearCollapse > 0) {
        const sRear = s + geo.rearMainY;
        if (sRear > 0) {
          rearAllow = geo.rearCollapse * smooth01(sRear / COLLAPSE_RAMP_MM);
        }
      }
    }

    // Pre-allocate effective collapsed body X and rotated world buffers for hot loop
    const effXBuf = new Float64Array(nRollers);
    for (let k = 0; k < nRollers; k++) {
      const r = rollerList[k];
      const allow = (r.kind === 'main' || r.syncCollapse !== false)
        ? (r.end === 'front' ? frontAllow : rearAllow)
        : 0;
      effXBuf[k] = r.x - t.dir * allow;
    }
    const rxBuf = new Float64Array(nRollers);
    const ryBuf = new Float64Array(nRollers);

    function maxOutwardUScalar(psi) {
      const heading = cl.heading + psi;
      const c = Math.cos(heading), sn = Math.sin(heading);
      for (let k = 0; k < nRollers; k++) {
        const r = rollerList[k];
        const lx = effXBuf[k];
        rxBuf[k] = cl.x + c * lx - sn * r.y;
        ryBuf[k] = cl.y + sn * lx + c * r.y;
      }

      let uBest;
      if (isStraight) {
        // Exact closed-form solution on straight track (cl.outX = t.dir, cl.outY = 0)
        let uMin = Infinity;
        for (let k = 0; k < nRollers; k++) {
          const uR = t.halfW - rollerList[k].r - t.dir * rxBuf[k];
          if (uR < uMin) uMin = uR;
        }
        uBest = uMin;
      } else {
        // Fast exact ray-circle root when all rollers lie in circular arc half-plane (wy > 0)
        let allArc = true;
        let uArcMin = Infinity;
        for (let k = 0; k < nRollers; k++) {
          const dx = rxBuf[k] - t.cx;
          const dy = ryBuf[k] - t.cy;
          const Re = t.rOuter - rollerList[k].r;
          const B = dx * cl.outX + dy * cl.outY;
          const disc = B * B - (dx * dx + dy * dy - Re * Re);
          if (disc <= 0) { allArc = false; break; }
          const uR = -B + Math.sqrt(disc);
          if (uR < uArcMin) uArcMin = uR;
        }
        if (allArc) {
          for (let k = 0; k < nRollers; k++) {
            if (ryBuf[k] + uArcMin * cl.outY <= 0) { allArc = false; break; }
          }
        }
        if (allArc) {
          uBest = uArcMin;
        } else {
          // Exact bisection fallback near straight-to-curve entry (s ~ 0)
          const minOuterGap = (u) => {
            let minG = Infinity;
            for (let k = 0; k < nRollers; k++) {
              const wx = rxBuf[k] + u * cl.outX;
              const wy = ryBuf[k] + u * cl.outY;
              const g = outerWallDistanceScalar(wx, wy, t) - rollerList[k].r;
              if (g < minG) minG = g;
            }
            return minG;
          };
          let lo = -t.W, hi = t.W;
          while (minOuterGap(lo) < 0 && lo > -t.W * 4) lo -= t.W;
          while (minOuterGap(hi) > 0 && hi < t.W * 4) hi += t.W;
          for (let i = 0; i < 40; i++) {
            const mid = (lo + hi) * 0.5;
            if (minOuterGap(mid) >= 0) lo = mid;
            else hi = mid;
          }
          uBest = lo;
        }
      }

      let minInner = Infinity;
      for (let k = 0; k < nRollers; k++) {
        const wx = rxBuf[k] + uBest * cl.outX;
        const wy = ryBuf[k] + uBest * cl.outY;
        const g = innerWallDistanceScalar(wx, wy, t) - rollerList[k].r;
        if (g < minInner) minInner = g;
      }
      return minInner < -0.001 ? uBest + minInner * 1000 : uBest;
    }

    function maxOutwardUDetail(psi) {
      const heading = cl.heading + psi;
      const c = Math.cos(heading), sn = Math.sin(heading);
      for (let k = 0; k < nRollers; k++) {
        const r = rollerList[k];
        const lx = effXBuf[k];
        rxBuf[k] = cl.x + c * lx - sn * r.y;
        ryBuf[k] = cl.y + sn * lx + c * r.y;
      }
      let lo = -t.W, hi = t.W;
      const minOuterGap = (u) => {
        let minG = Infinity;
        for (let k = 0; k < nRollers; k++) {
          const wx = rxBuf[k] + u * cl.outX;
          const wy = ryBuf[k] + u * cl.outY;
          const g = outerWallDistanceScalar(wx, wy, t) - rollerList[k].r;
          if (g < minG) minG = g;
        }
        return minG;
      };
      while (minOuterGap(lo) < 0 && lo > -t.W * 4) lo -= t.W;
      while (minOuterGap(hi) > 0 && hi < t.W * 4) hi += t.W;
      for (let i = 0; i < 42; i++) {
        const mid = (lo + hi) * 0.5;
        if (minOuterGap(mid) >= 0) lo = mid;
        else hi = mid;
      }
      return lo;
    }

    const count = 200, minPsi = -24 * D2R, maxPsi = 24 * D2R, step = (maxPsi - minPsi) / count;
    let bestIdx = Math.floor(count / 2), bestScore = -Infinity;
    for (let i = 0; i <= count; i++) {
      const sc = maxOutwardUScalar(minPsi + i * step);
      if (sc > bestScore) { bestScore = sc; bestIdx = i; }
    }
    let lo = minPsi + Math.max(0, bestIdx - 2) * step;
    let hi = minPsi + Math.min(count, bestIdx + 2) * step;
    const ratio = (Math.sqrt(5) - 1) / 2;
    let a = hi - ratio * (hi - lo);
    let b = lo + ratio * (hi - lo);
    let fa = maxOutwardUScalar(a);
    let fb = maxOutwardUScalar(b);
    for (let i = 0; i < 36; i++) {
      if (fa > fb) {
        hi = b;
        b = a;
        fb = fa;
        a = hi - ratio * (hi - lo);
        fa = maxOutwardUScalar(a);
      } else {
        lo = a;
        a = b;
        fa = fb;
        b = lo + ratio * (hi - lo);
        fb = maxOutwardUScalar(b);
      }
    }
    let psi = (lo + hi) / 2;
    if (Math.abs(psi) < 1e-8) psi = 0;
    const uFinal = maxOutwardUDetail(psi);
    const pose = {
      x: cl.x + uFinal * cl.outX,
      y: cl.y + uFinal * cl.outY,
      heading: cl.heading + psi,
      yaw: psi,
      lateralOffset: uFinal,
      station: s,
    };

    // Recover exact spring stay deflections: if a non-collapsing rigid aux roller stops the chassis early,
    // the spring pushes the stay outward until a stay roller also touches the outer wall (or reaches 0 deflection).
    function recoverStayDeflection(end, maxAllow) {
      if (maxAllow <= 1e-6) return 0;
      const stayRollers = rollerList.filter((r) => r.end === end && (r.kind === 'main' || r.syncCollapse !== false));
      if (!stayRollers.length) return 0;
      const cH = Math.cos(pose.heading), sH = Math.sin(pose.heading);
      const minGapAt = (defl) => {
        let mg = Infinity;
        for (let i = 0; i < stayRollers.length; i++) {
          const r = stayRollers[i];
          const lx = r.x - t.dir * defl;
          const wx = pose.x + cH * lx - sH * r.y;
          const wy = pose.y + sH * lx + cH * r.y;
          const g = outerWallDistanceScalar(wx, wy, t) - r.r;
          if (g < mg) mg = g;
        }
        return mg;
      };
      if (minGapAt(maxAllow) <= 1e-4) return maxAllow;
      if (minGapAt(0) >= 0) return 0;
      let dLo = 0, dHi = maxAllow;
      for (let it = 0; it < 20; it++) {
        const mid = (dLo + dHi) * 0.5;
        if (minGapAt(mid) <= 0) dLo = mid;
        else dHi = mid;
      }
      return dHi;
    }

    const frontCollapseActual = recoverStayDeflection('front', frontAllow);
    const rearCollapseActual = recoverStayDeflection('rear', rearAllow);

    const tol = 0.01;
    const rollers = geo.rollers.map((r) => {
      const collapseActual = (r.kind === 'main' || r.syncCollapse !== false)
        ? (r.end === 'front' ? frontCollapseActual : rearCollapseActual)
        : 0;
      const shiftedX = r.x - t.dir * collapseActual;
      const w = transform({ x: shiftedX, y: r.y }, pose);
      const wd = wallDistances(w.x, w.y, t);
      const outerGapRaw = wd.outer.distance - r.r;
      const innerGapRaw = wd.inner.distance - r.r;
      const touchingOuter = outerGapRaw <= tol;
      const touchingInner = innerGapRaw <= tol;
      return {
        ...r,
        xUncollapsed: r.x,
        x: shiftedX,
        collapseActual: round2(collapseActual),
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

    const arms = geo.arms.map((arm) => {
      let shift = 0;
      if (arm.stayBar) {
        shift = arm.end === 'front' ? frontCollapseActual : rearCollapseActual;
      } else if (arm.aux && arm.syncCollapse !== false) {
        shift = arm.end === 'front' ? frontCollapseActual : rearCollapseActual;
      }
      const aShifted = shift ? { x: arm.a.x - t.dir * shift, y: arm.a.y } : arm.a;
      const bShifted = shift ? { x: arm.b.x - t.dir * shift, y: arm.b.y } : arm.b;
      return {
        ...arm,
        a: aShifted,
        b: bShifted,
        wa: transform(aShifted, pose),
        wb: transform(bShifted, pose),
      };
    });

    const outerContacts = rollers.filter((r) => r.touchingOuter);
    const innerContacts = rollers.filter((r) => r.touchingInner);
    const minInnerGap = Math.min(...rollers.map((r) => r.innerGapRaw));
    const jammed = minInnerGap < -0.05;
    // Regulation box dimensions are measured at uncollapsed static rest (geo.rollers)
    const maxRight = Math.max(...geo.rollers.map((r) => r.x + r.r));
    const minLeft = Math.min(...geo.rollers.map((r) => r.x - r.r));
    const maxWidth = maxRight - minLeft;
    const maxFront = Math.max(...geo.rollers.map((r) => r.y + r.r));
    const minRear = Math.min(...geo.rollers.map((r) => r.y - r.r));
    const maxLength = maxFront - minRear;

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
      maxLength,
      frontCollapseActual: round2(frontCollapseActual),
      rearCollapseActual: round2(rearCollapseActual),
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

  function auxLongitudinalBounds(target, cfg) {
    const mp = resolveMainPositions(cfg);
    const r = target ? target.diameter / 2 : 9.5;
    const end = target && target.end === 'rear' ? 'rear' : 'front';
    const otherEndRollers = geometry(cfg).rollers.filter((rl) => rl.end !== end);
    if (end === 'front') {
      const yMin = ceil1(mp.frontAxleY + r);
      const minRearTip = otherEndRollers.length
        ? Math.min(...otherEndRollers.map((rl) => rl.y - rl.r))
        : mp.rearMainY - (Number(cfg.rearMainDiameter) || 19) / 2;
      const yMax = Math.max(yMin, Math.min(120, floor1(minRearTip + MAX_REGULATION_LENGTH - r)));
      return { yMin, yMax };
    }
    const yMax = floor1(mp.rearAxleY - r);
    const maxFrontTip = otherEndRollers.length
      ? Math.max(...otherEndRollers.map((rl) => rl.y + rl.r))
      : mp.frontMainY + (Number(cfg.frontMainDiameter) || 13) / 2;
    const yMin = Math.min(yMax, Math.max(-120, ceil1(maxFrontTip - MAX_REGULATION_LENGTH + r)));
    return { yMin, yMax };
  }

  function snapDragValue(rollerId, local, cfg) {
    const snaps = [];
    const target = (cfg.auxRollers || []).find((a) => a.id === rollerId);
    const r = target ? target.diameter / 2 : 9.5;
    const sign = target && target.side === 'left' ? -1 : 1;
    let x = clamp(local.x, -80, 80);
    let y = clamp(local.y, -120, 120);

    if (cfg.auxSymmetric) {
      if (sign > 0 && x < 5) x = 5;
      if (sign < 0 && x > -5) x = -5;
    }

    const x104 = sign * (52 - r);
    const x105 = sign * (52.5 - r);
    const mp = resolveMainPositions(cfg);
    const mainY = target && target.end === 'rear' ? mp.rearMainY : mp.frontMainY;
    const { yMin, yMax } = auxLongitudinalBounds(target, cfg);

    if (Math.abs(x - x104) <= 0.7) { x = round1(x104); snaps.push('总宽 104mm'); }
    else if (Math.abs(x - x105) <= 0.7) { x = round1(x105); snaps.push('105mm 规限'); }
    else { x = round1(x); }

    const isFront = !target || target.end !== 'rear';
    if (isFront && y >= yMax - 0.5) {
      y = yMax;
      snaps.push('165mm 车长上限');
    } else if (!isFront && y <= yMin + 0.5) {
      y = yMin;
      snaps.push('165mm 车长上限');
    } else if (Math.abs(y - mainY) <= 0.8 && mainY >= yMin && mainY <= yMax) {
      y = round1(mainY);
      snaps.push('与主导轮齐平');
    } else {
      y = clamp(round1(y), yMin, yMax);
    }

    return { x, y, snaps };
  }

  function nudgeAux(rollerId, dx, dy, cfg) {
    const target = (cfg.auxRollers || []).find((a) => a.id === rollerId && a.enabled);
    if (!target) return null;
    const { yMin, yMax } = auxLongitudinalBounds(target, cfg);
    let x = round2(clamp(target.x + dx, -80, 80));
    const y = round2(clamp(target.y + dy, yMin, yMax));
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
    const mpA = resolveMainPositions(a);
    const mpB = resolveMainPositions(b);
    if (ne(mpA.wheelbase, mpB.wheelbase)) diffs.push(`车轮轴距 ${n(mpA.wheelbase)} → ${n(mpB.wheelbase)} mm`);
    if (ne(mpA.rollerSpan, mpB.rollerSpan)) {
      diffs.push(`导轮前后距 ${n(mpA.rollerSpan)} → ${n(mpB.rollerSpan)} mm`);
    } else {
      if (ne(mpA.frontMainY, mpB.frontMainY)) diffs.push(`前主纵向 y+${n(mpA.frontMainY)} → +${n(mpB.frontMainY)} mm`);
      if (ne(mpA.rearMainY, mpB.rearMainY)) diffs.push(`后主纵向 y${n(mpA.rearMainY)} → ${n(mpB.rearMainY)} mm`);
    }
    if (ne(a.frontMainWidth, b.frontMainWidth)) diffs.push(`前主宽 ${n(a.frontMainWidth)} → ${n(b.frontMainWidth)} mm`);
    if (ne(a.rearMainWidth, b.rearMainWidth)) diffs.push(`后主宽 ${n(a.rearMainWidth)} → ${n(b.rearMainWidth)} mm`);
    if (ne(a.frontMainDiameter, b.frontMainDiameter)) diffs.push(`前主导轮 Ø${n(a.frontMainDiameter)} → Ø${n(b.frontMainDiameter)}`);
    if (ne(a.rearMainDiameter, b.rearMainDiameter)) diffs.push(`后主导轮 Ø${n(a.rearMainDiameter)} → Ø${n(b.rearMainDiameter)}`);
    if (ne(Number(a.frontCollapse) || 0, Number(b.frontCollapse) || 0)) {
      diffs.push(`龙头滑板缩进 ${n(a.frontCollapse || 0)} → ${n(b.frontCollapse || 0)} mm`);
    }
    if (ne(Number(a.rearCollapse) || 0, Number(b.rearCollapse) || 0)) {
      diffs.push(`凤尾滑板缩进 ${n(a.rearCollapse || 0)} → ${n(b.rearCollapse || 0)} mm`);
    }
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
      if ((ra.syncCollapse !== false) !== (rb.syncCollapse !== false)) {
        parts.push((rb.syncCollapse !== false) ? '不缩进→同步缩进' : '同步缩进→不缩进');
      }
      if (parts.length) diffs.push(`${ra.name} ${parts.join(' · ')}`);
    }
    return diffs;
  }

  // =========================================================================
  // Multi-Lane Auxiliary Roller Evaluation & Automatic Optimizer
  // =========================================================================

  function buildAuxRollersArray(baseCfg, spec, symmetric) {
    const mp = resolveMainPositions(baseCfg);
    const turnDir = baseCfg.turnDir === 'right' ? 'right' : 'left';
    const outerSide = turnDir === 'right' ? 'left' : 'right';
    const frontOn = Boolean(spec.front && spec.front.enabled);
    const rearOn = Boolean(spec.rear && spec.rear.enabled);
    const fAbsX = frontOn ? Math.abs(spec.front.x) : 41.5;
    const fY = frontOn ? spec.front.y : round1(mp.frontMainY + 12);
    const fD = frontOn ? spec.front.diameter : 13;
    const fSync = frontOn ? spec.front.syncCollapse !== false : true;
    const rAbsX = rearOn ? Math.abs(spec.rear.x) : 42.5;
    const rY = rearOn ? spec.rear.y : round1(mp.rearMainY - 12);
    const rD = rearOn ? spec.rear.diameter : 13;
    const rSync = rearOn ? spec.rear.syncCollapse !== false : true;

    return [
      {
        id: 'front-aux-l',
        side: 'left',
        end: 'front',
        name: '左前辅助导轮',
        enabled: frontOn && (symmetric || outerSide === 'left'),
        x: -round2(fAbsX),
        y: round1(fY),
        diameter: round2(fD),
        preset: bandForRollerDiameter(fD).id,
        syncCollapse: fSync,
      },
      {
        id: 'front-aux-r',
        side: 'right',
        end: 'front',
        name: '右前辅助导轮',
        enabled: frontOn && (symmetric || outerSide === 'right'),
        x: round2(fAbsX),
        y: round1(fY),
        diameter: round2(fD),
        preset: bandForRollerDiameter(fD).id,
        syncCollapse: fSync,
      },
      {
        id: 'rear-aux-l',
        side: 'left',
        end: 'rear',
        name: '左后辅助导轮',
        enabled: rearOn && (symmetric || outerSide === 'left'),
        x: -round2(rAbsX),
        y: round1(rY),
        diameter: round2(rD),
        preset: bandForRollerDiameter(rD).id,
        syncCollapse: rSync,
      },
      {
        id: 'rear-aux-r',
        side: 'right',
        end: 'rear',
        name: '右后辅助导轮',
        enabled: rearOn && (symmetric || outerSide === 'right'),
        x: round2(rAbsX),
        y: round1(rY),
        diameter: round2(rD),
        preset: bandForRollerDiameter(rD).id,
        syncCollapse: rSync,
      },
    ];
  }

  // Exact full-trajectory evaluation (直道阶段 + 过弯初期 + 弯中稳态) across Lanes 1..5 and Straight
  function evaluateAllLanes(cfg, mainTrajectory, evalOpts = {}) {
    const fastTarget = Boolean(evalOpts && evalOpts.fastTarget);
    const tol = 0.01;
    const geo = geometry(cfg);
    const auxSpecList = geo.rollers.filter((r) => r.kind === 'aux');

    // 1. Evaluate Straight (κ = 0) — identical to straight approach before entering any lane (0 collapse)
    const sFlat = solve({ ...cfg, curvature: 0, position: 0 });
    if (sFlat.errors && sFlat.errors.length) {
      return { valid: false, errors: sFlat.errors, laneResults: [], straightResult: null };
    }
    const flatAux = sFlat.rollers.filter((r) => r.kind === 'aux');
    const flatOuterAux = flatAux.filter((r) => r.touchingOuter);
    const flatInnerAny = sFlat.rollers.filter((r) => r.touchingInner);
    const flatMinAuxGap = flatAux.length ? Math.min(...flatAux.map((r) => r.outerGap)) : Infinity;
    const straightResult = {
      id: 'flat',
      lane: 0,
      name: '直道',
      radius: Infinity,
      auxTouching: flatOuterAux.length > 0 || flatAux.some((r) => r.touchingInner),
      straightStageTouching: flatOuterAux.length > 0,
      entryTouching: false,
      steadyTouching: flatOuterAux.length > 0,
      anyAuxTouching: flatOuterAux.length > 0 || flatAux.some((r) => r.touchingInner),
      touchingAuxIds: flatOuterAux.map((r) => r.id),
      touchingAuxNames: flatOuterAux.map((r) => r.name),
      touchingOuterNames: sFlat.outerContacts.map((r) => r.name),
      minAuxOuterGap: flatMinAuxGap,
      takeoverDepth: 0,
      minInnerGap: sFlat.minInnerGap,
      innerTouching: flatInnerAny.length > 0,
      jammed: sFlat.jammed,
      yawDeg: sFlat.pose.yaw / D2R,
    };

    const laneResults = [];
    for (const preset of CURVE_PRESETS) {
      if (preset.lane === 0) continue;
      const curvature = 1 / preset.radius;
      const preFrames = mainTrajectory && mainTrajectory[preset.id];

      // Fast exact non-contact check using precomputed 4-main-only poses across all 10 trajectory frames:
      // When every auxiliary roller (at its sync-shifted or non-shifted body x) has gap > tol at a 4-main-only equilibrium pose,
      // that pose and stay deflection ARE the exact solve() equilibrium!
      let fastAllClear = Boolean(preFrames && preFrames.length === TRAJECTORY_POSITIONS.length && !straightResult.auxTouching);
      let fastMinAuxOuterGap = flatMinAuxGap;
      let fastMinInnerGap = sFlat.minInnerGap;

      if (fastAllClear) {
        for (let fi = 0; fi < preFrames.length; fi++) {
          const ms = preFrames[fi];
          if (ms.minInnerGap < fastMinInnerGap) fastMinInnerGap = ms.minInnerGap;
          for (let ai = 0; ai < auxSpecList.length; ai++) {
            const ar = auxSpecList[ai];
            const shift = ar.syncCollapse !== false
              ? (ar.end === 'front' ? (ms.frontCollapseActual || 0) : (ms.rearCollapseActual || 0))
              : 0;
            const w = transform({ x: ar.x - ms.track.dir * shift, y: ar.y }, ms.pose);
            const gOut = outerWallDistanceScalar(w.x, w.y, ms.track) - ar.r;
            const gIn = innerWallDistanceScalar(w.x, w.y, ms.track) - ar.r;
            if (gOut <= tol || gIn <= tol) {
              fastAllClear = false;
              break;
            }
            if (gOut < fastMinAuxOuterGap) fastMinAuxOuterGap = gOut;
            if (gIn < fastMinInnerGap) fastMinInnerGap = gIn;
          }
          if (!fastAllClear) break;
        }
      }

      if (fastAllClear) {
        const msSteady = preFrames[preFrames.length - 1];
        laneResults.push({
          id: preset.id,
          lane: preset.lane,
          name: preset.name,
          radius: preset.radius,
          auxTouching: false,
          straightStageTouching: false,
          entryTouching: false,
          steadyTouching: false,
          anyAuxTouching: false,
          touchingAuxIds: [],
          touchingAuxNames: [],
          touchingOuterNames: msSteady.outerContacts.map((r) => r.name),
          minAuxOuterGap: Math.max(0, fastMinAuxOuterGap),
          takeoverDepth: 0,
          minInnerGap: Math.max(0, fastMinInnerGap),
          innerTouching: false,
          jammed: false,
          yawDeg: msSteady.pose.yaw / D2R,
        });
        continue;
      }

      // Full multi-frame trajectory solve across Straight (-1.05) -> Entry (-0.55..+0.88) -> Steady (+1.05)
      let straightStageTouching = straightResult.auxTouching;
      let entryTouching = false;
      let steadyTouching = false;
      let minAuxOuterGap = flatMinAuxGap;
      let minInnerGap = sFlat.minInnerGap;
      let innerTouching = straightResult.innerTouching;
      let jammed = straightResult.jammed;
      let steadyState = null;

      const positionsToRun = fastTarget
        ? [STEADY_POSITION]
        : TRAJECTORY_POSITIONS;

      for (let pi = 0; pi < positionsToRun.length; pi++) {
        const pos = positionsToRun[pi];
        const s = solve({ ...cfg, curvature, position: pos });
        if (s.errors && s.errors.length) {
          return { valid: false, errors: s.errors, laneResults: [], straightResult };
        }
        const auxR = s.rollers.filter((r) => r.kind === 'aux');
        const hitOut = auxR.some((r) => r.touchingOuter);
        const hitIn = s.rollers.some((r) => r.touchingInner);
        if (auxR.length) {
          const g = Math.min(...auxR.map((r) => r.outerGap));
          if (g < minAuxOuterGap) minAuxOuterGap = g;
        }
        if (s.minInnerGap < minInnerGap) minInnerGap = s.minInnerGap;
        if (hitIn) innerTouching = true;
        if (s.jammed) jammed = true;

        if (pos <= -0.95) {
          if (hitOut) straightStageTouching = true;
        } else if (pos < STEADY_POSITION - 0.05) {
          if (hitOut) entryTouching = true;
        } else {
          if (hitOut) steadyTouching = true;
          steadyState = s;
        }
      }

      const steadyAuxOut = steadyState ? steadyState.rollers.filter((r) => r.kind === 'aux' && r.touchingOuter) : [];
      let takeoverDepth = 0;
      const msSteady = preFrames ? preFrames[preFrames.length - 1] : null;
      if (msSteady && auxSpecList.length) {
        let minMainPoseGap = Infinity;
        for (const r of auxSpecList) {
          const shift = r.syncCollapse !== false
            ? (r.end === 'front' ? (msSteady.frontCollapseActual || 0) : (msSteady.rearCollapseActual || 0))
            : 0;
          const w = transform({ x: r.x - msSteady.track.dir * shift, y: r.y }, msSteady.pose);
          const g = outerWallDistanceScalar(w.x, w.y, msSteady.track) - r.r;
          if (g < minMainPoseGap) minMainPoseGap = g;
        }
        takeoverDepth = Math.max(0, -minMainPoseGap);
      } else if (steadyTouching) {
        takeoverDepth = 0.05;
      }

      const anyAuxTouching = straightStageTouching || entryTouching || steadyTouching;
      laneResults.push({
        id: preset.id,
        lane: preset.lane,
        name: preset.name,
        radius: preset.radius,
        // auxTouching reflects clean corner engagement (steadyTouching without rubbing straight) for target display,
        // while anyAuxTouching / straightStageTouching / entryTouching expose full-trajectory contact truth!
        auxTouching: steadyTouching && !straightStageTouching,
        straightStageTouching,
        entryTouching,
        steadyTouching,
        anyAuxTouching,
        touchingAuxIds: steadyAuxOut.map((r) => r.id),
        touchingAuxNames: steadyAuxOut.map((r) => r.name),
        touchingOuterNames: steadyState ? steadyState.outerContacts.map((r) => r.name) : [],
        minAuxOuterGap: Math.max(0, minAuxOuterGap),
        takeoverDepth,
        minInnerGap: Math.max(0, minInnerGap),
        innerTouching,
        jammed,
        yawDeg: steadyState ? steadyState.pose.yaw / D2R : 0,
      });
    }
    return { valid: true, errors: [], laneResults, straightResult };
  }

  // Exact critical uncollapsed |x| on outer side at which auxiliary roller (y, r) just touches outer wall
  // when the car sits at the 4-main-only equilibrium pose `ms` (handles straight wy<=0, arc wy>0, and stay syncShift).
  function criticalOuterAbsX(y, r, ms, syncShift = 0) {
    const pose = ms.pose;
    const t = ms.track;
    const c = Math.cos(pose.heading), sn = Math.sin(pose.heading);
    const outSign = t.dir; // +1 for left turn (right side +x is outer), -1 for right turn (left side -x is outer)
    const denom = t.dir * c * outSign;
    let xStraight = Infinity;
    if (Math.abs(denom) > 1e-9) {
      xStraight = (t.halfW - r - t.dir * (pose.x - sn * y)) / denom;
    }
    if (!Number.isFinite(t.R)) {
      return Number.isFinite(xStraight) ? xStraight + syncShift : Infinity;
    }

    // If at xStraight the roller center lies in straight half-plane (wy <= 0), straight wall governs!
    const wyAtStraight = pose.y + sn * (outSign * xStraight) + c * y;
    if (Number.isFinite(xStraight) && wyAtStraight <= 0) {
      return xStraight + syncShift;
    }

    // Circular arc half-plane (wy > 0)
    const dx = pose.x - t.cx - sn * y;
    const dy = pose.y - t.cy + c * y;
    const ux = outSign * c;
    const uy = outSign * sn;
    const Re = t.rOuter - r;
    const B = dx * ux + dy * uy;
    const disc = B * B - (dx * dx + dy * dy - Re * Re);
    if (disc <= 0) return Infinity;
    return -B + Math.sqrt(disc) + syncShift;
  }

  function formatAuxRollerSummary(end, spec, baseCfg, symmetric) {
    if (!spec || !spec.enabled) {
      return {
        end,
        enabled: false,
        syncCollapse: true,
        syncText: '—',
        title: end === 'front' ? '前辅助导轮' : '后辅助导轮',
        statusText: '不安装',
        diameter: 0,
        diameterText: '—',
        absX: 0,
        y: 0,
        outerWidth: 0,
        mainOffset: 0,
        axleClearance: 0,
        offsetLabel: '无需安装',
        widthLabel: '—',
        coordLabel: '—',
      };
    }
    const mp = resolveMainPositions(baseCfg);
    const absX = round2(Math.abs(spec.x));
    const y = round1(spec.y);
    const d = round2(spec.diameter);
    const dText = Number.isInteger(d) ? d.toFixed(1) : String(d);
    const outerWidth = round2((absX + d / 2) * 2);
    const mainRefY = end === 'front' ? mp.frontMainY : mp.rearMainY;
    const dy = round1(end === 'front' ? (y - mainRefY) : (mainRefY - y));
    const axleClearance = round1(end === 'front' ? (y - d / 2 - mp.frontAxleY) : (mp.rearAxleY - (y + d / 2)));
    const dirWord = end === 'front'
      ? (dy >= 0 ? `比前主轮靠前 ${dy.toFixed(1)} mm` : `比前主轮靠后 ${Math.abs(dy).toFixed(1)} mm`)
      : (dy >= 0 ? `比后主轮靠后 ${dy.toFixed(1)} mm` : `比后主轮靠前 ${Math.abs(dy).toFixed(1)} mm`);
    const sideWord = symmetric ? '左右对称' : (baseCfg.turnDir === 'right' ? '仅左侧' : '仅右侧');
    const syncCollapse = spec.syncCollapse !== false;
    const fCol = Number(baseCfg.frontCollapse) || 0;
    const rCol = Number(baseCfg.rearCollapse) || 0;
    const anyCollapse = fCol > 0 || rCol > 0;
    const endCol = end === 'front' ? fCol : rCol;
    const syncText = !anyCollapse
      ? '刚性支架'
      : (!syncCollapse ? '独立支架不缩进' : (endCol > 0 ? (end === 'front' ? '随龙头滑板缩进' : '随凤尾滑板缩进') : '刚性不缩进'));
    const xStr = Math.abs(absX - round1(absX)) < 1e-6 ? absX.toFixed(1) : absX.toFixed(2);
    const wStr = Math.abs(outerWidth - round1(outerWidth)) < 1e-6 ? outerWidth.toFixed(1) : outerWidth.toFixed(2);
    const halfWStr = Math.abs(outerWidth / 2 - round1(outerWidth / 2)) < 1e-6 ? (outerWidth / 2).toFixed(1) : (outerWidth / 2).toFixed(2);

    return {
      end,
      enabled: true,
      syncCollapse,
      syncText,
      title: end === 'front' ? '前辅助导轮' : '后辅助导轮',
      statusText: anyCollapse ? `安装 · Ø${dText} · ${syncText}` : `安装 · Ø${dText} mm（${sideWord}）`,
      diameter: d,
      diameterText: dText,
      absX,
      y,
      outerWidth,
      mainOffset: dy,
      axleClearance,
      offsetLabel: dirWord,
      widthLabel: symmetric ? `卡尺外沿总宽 ${wStr} mm` : `单侧外沿 ${halfWStr} mm`,
      coordLabel: `x = ${symmetric ? '±' : (baseCfg.turnDir === 'right' ? '-' : '+')}${xStr} · y = ${y >= 0 ? '+' : ''}${y.toFixed(1)} mm`,
    };
  }

  function formatMainRollerSummary(cfg, userBaseCfg) {
    const mp = resolveMainPositions(cfg);
    const uMp = resolveMainPositions(userBaseCfg || cfg);
    const fCol = round1(Number(cfg.frontCollapse) || 0);
    const rCol = round1(Number((cfg && cfg.rearCollapse) || 0));
    const uFCol = round1(Number((userBaseCfg && userBaseCfg.frontCollapse) || 0));
    const uRCol = round1(Number((userBaseCfg && userBaseCfg.rearCollapse) || 0));
    const changed =
      Math.abs(mp.frontMainY - uMp.frontMainY) > 0.05 ||
      Math.abs(mp.rearMainY - uMp.rearMainY) > 0.05 ||
      Math.abs(cfg.frontMainWidth - userBaseCfg.frontMainWidth) > 0.05 ||
      Math.abs(cfg.rearMainWidth - userBaseCfg.rearMainWidth) > 0.05 ||
      Math.abs(cfg.frontMainDiameter - userBaseCfg.frontMainDiameter) > 0.02 ||
      Math.abs(cfg.rearMainDiameter - userBaseCfg.rearMainDiameter) > 0.02;
    const collapseChanged = Math.abs(fCol - uFCol) > 0.05 || Math.abs(rCol - uRCol) > 0.05;
    const hasCollapse = fCol > 0 || rCol > 0;
    const fDText = Number.isInteger(cfg.frontMainDiameter) ? cfg.frontMainDiameter.toFixed(1) : String(round2(cfg.frontMainDiameter));
    const rDText = Number.isInteger(cfg.rearMainDiameter) ? cfg.rearMainDiameter.toFixed(1) : String(round2(cfg.rearMainDiameter));
    const fColStr = fCol > 0 ? `滑板 ≤${fCol.toFixed(1)}mm` : '刚性 0mm';
    const rColStr = rCol > 0 ? `滑板 ≤${rCol.toFixed(1)}mm` : '刚性 0mm';
    return {
      changed,
      collapseChanged,
      hasCollapse,
      frontCollapse: fCol,
      rearCollapse: rCol,
      collapseText: hasCollapse ? `龙头${fColStr} · 凤尾${rColStr}（弯中按需缩进）` : '龙头刚性 0mm · 凤尾刚性 0mm',
      wheelbase: round1(mp.wheelbase),
      frontMainY: round1(mp.frontMainY),
      rearMainY: round1(mp.rearMainY),
      rollerSpan: round1(mp.rollerSpan),
      frontMainWidth: round1(cfg.frontMainWidth),
      rearMainWidth: round1(cfg.rearMainWidth),
      frontMainDiameter: round2(cfg.frontMainDiameter),
      rearMainDiameter: round2(cfg.rearMainDiameter),
      frontText: `Ø${fDText} · 宽 ${round1(cfg.frontMainWidth).toFixed(1)} · y=+${round1(mp.frontMainY).toFixed(1)}`,
      rearText: `Ø${rDText} · 宽 ${round1(cfg.rearMainWidth).toFixed(1)} · y=${round1(mp.rearMainY).toFixed(1)}`,
    };
  }

  function buildFeasibleAlternatives(targetLanes, passLanes, allowCollapse = true) {
    const sortedT = [...new Set(targetLanes)].sort((a, b) => a - b);
    const sortedP = [...new Set(passLanes)].sort((a, b) => a - b);
    if (!sortedT.length || !sortedP.length) return [];
    const minP = sortedP[0];
    const maxP = sortedP[sortedP.length - 1];
    const maxT = sortedT[sortedT.length - 1];

    if (!allowCollapse) {
      if (maxT < minP) return [];
      const innerTargets = [];
      for (let l = 1; l < minP; l++) innerTargets.push(l);
      const fullPrefix = [];
      for (let l = 1; l <= maxT; l++) fullPrefix.push(l);
      return [
        {
          id: 'keep-pass',
          targetLanes: innerTargets,
          label: innerTargets.length === 0
            ? '改为全道不触壁（不装辅轮）'
            : innerTargets.length === 1
              ? `改为仅 ${innerTargets[0]} 道触壁`
              : `改为仅 1～${innerTargets[innerTargets.length - 1]} 道触壁`,
        },
        {
          id: 'cover-target',
          targetLanes: fullPrefix,
          label: maxT === 5 ? '改为 1～5 道弯中全触（直道不擦）' : `改为 1～${maxT} 道触壁`,
        },
      ];
    }

    const options = [];
    // If passLanes is disconnected (e.g. target=[2,3,4], pass=[1,5]), offer inner prefix [1..maxP-1] & outer suffix [minP+1..5]
    if (maxP - minP + 1 !== sortedP.length) {
      const innerPrefix = [];
      for (let l = 1; l < maxP; l++) innerPrefix.push(l);
      const outerSuffix = [];
      for (let l = minP + 1; l <= 5; l++) outerSuffix.push(l);
      options.push({
        id: 'keep-pass',
        targetLanes: innerPrefix,
        label: innerPrefix.length === 1 ? `改为仅 ${innerPrefix[0]} 道触壁` : `改为 1～${innerPrefix[innerPrefix.length - 1]} 道触壁`,
      });
      options.push({
        id: 'outer-suffix',
        targetLanes: outerSuffix,
        label: outerSuffix.length === 1 ? `改为仅 ${outerSuffix[0]} 道触壁` : `改为 ${outerSuffix[0]}～5 道触壁`,
      });
      return options;
    }

    // Connected pass interval that hit 165mm length limit (e.g. target=[1,2,3,5], pass=[4])
    const innerTargets = [];
    for (let l = 1; l < minP; l++) innerTargets.push(l);
    options.push({
      id: 'keep-pass',
      targetLanes: innerTargets,
      label: innerTargets.length === 0
        ? '改为全道不触壁（不装辅轮）'
        : innerTargets.length === 1
          ? `改为仅 ${innerTargets[0]} 道触壁`
          : `改为仅 1～${innerTargets[innerTargets.length - 1]} 道触壁`,
    });

    if (minP >= 3 && maxP < 5) {
      const splitAlt = [];
      for (let l = 1; l <= Math.min(2, minP - 1); l++) splitAlt.push(l);
      for (let l = maxP + 1; l <= 5; l++) splitAlt.push(l);
      options.push({
        id: 'split-feasible',
        targetLanes: splitAlt,
        label: `改为 ${splitAlt.join('、')} 道触壁`,
      });
    } else {
      const fullPrefix = [];
      for (let l = 1; l <= maxT; l++) fullPrefix.push(l);
      options.push({
        id: 'cover-target',
        targetLanes: fullPrefix,
        label: maxT === 5 ? '改为 1～5 道弯中全触（直道不擦）' : `改为 1～${maxT} 道触壁`,
      });
    }
    return options;
  }

  function buildJobsForMainBase(baseIndex, baseCfg, targetSet, passSet, mainTrajectory) {
    const mp = resolveMainPositions(baseCfg);
    const { frontAxleY, rearAxleY, frontMainY, rearMainY } = mp;
    const rf = baseCfg.frontMainDiameter / 2;
    const rr = baseCfg.rearMainDiameter / 2;
    const xf = Math.max(0, baseCfg.frontMainWidth / 2 - rf);
    const xr = Math.max(0, baseCfg.rearMainWidth / 2 - rr);
    const fCol = Math.max(0, Number(baseCfg.frontCollapse) || 0);
    const rCol = Math.max(0, Number(baseCfg.rearCollapse) || 0);
    const anyStayCollapse = fCol > 0 || rCol > 0;
    const hardMaxHalfEdge = MAX_REGULATION_WIDTH / 2;

    const jobs = [];
    if (baseIndex === 0) {
      jobs.push({ baseIndex, topology: 'none', spec: { front: null, rear: null } });
    }

    if (targetSet.size === 0) {
      return jobs;
    }

    const passArr = [...passSet].sort((a, b) => a - b);
    const passIds = passArr.map((l) => `lane-${l}`);

    // Disconnected pass set (e.g. pass=[1,5], target=[2,3,4]) has no solution even with collapsing stays
    if (passArr.length >= 2 && passArr[passArr.length - 1] - passArr[0] + 1 !== passArr.length) {
      return jobs;
    }

    const minP = passArr.length ? passArr[0] : 6;
    const maxP = passArr.length ? passArr[passArr.length - 1] : 6;
    const innerTargetIds = [...targetSet].filter((l) => l < minP).map((l) => `lane-${l}`);
    const outerTargetIds = [...targetSet].filter((l) => l > maxP).map((l) => `lane-${l}`);

    // Without stay collapse, outerTargets (> minP) cannot be reached without touching tighter pass lanes
    if (outerTargetIds.length > 0 && !anyStayCollapse) {
      return jobs;
    }

    // Generate candidates for a specific end ('front'|'rear'), spanZone ('outer'|'inner'), and syncCollapse boolean
    function generateZoneCandidates(end, spanZone, syncCollapse, subTargets, subPasses) {
      const list = [];
      if (!subTargets.length) return list;
      const mainX = end === 'front' ? xf : xr;
      const mainY = end === 'front' ? frontMainY : rearMainY;
      const oppMainTip = end === 'front' ? (rearMainY - rr) : (frontMainY + rf);

      for (const diameter of AUX_DIAMETER_OPTIONS) {
        const r = diameter / 2;
        const xMax = hardMaxHalfEdge - r;
        const xMin = 8.0;
        if (xMax <= xMin) continue;

        let yMinLegal;
        let yMaxLegal;
        if (spanZone === 'outer') {
          yMinLegal = end === 'front'
            ? Math.max(frontAxleY + r, frontMainY + 4.0)
            : Math.max(oppMainTip - MAX_REGULATION_LENGTH + r, -118);
          yMaxLegal = end === 'front'
            ? Math.min(oppMainTip + MAX_REGULATION_LENGTH - r, 118)
            : Math.min(rearAxleY - r, rearMainY - 4.0);
        } else {
          // 'inner': between wheel mid-axle and main roller (inside main-roller chord!)
          yMinLegal = end === 'front'
            ? frontAxleY + r
            : Math.max(rearMainY + 5.0, oppMainTip - MAX_REGULATION_LENGTH + r);
          yMaxLegal = end === 'front'
            ? Math.min(frontMainY - 5.0, oppMainTip + MAX_REGULATION_LENGTH - r)
            : rearAxleY - r;
        }
        if (yMaxLegal < yMinLegal - 1e-6) continue;

        const yValues = [];
        for (let y = Math.ceil(yMinLegal * 2) / 2; y <= yMaxLegal + 1e-6; y += 1.0) {
          yValues.push(round1(y));
        }
        for (const edgeRaw of [yMinLegal, yMaxLegal]) {
          const yEdge = edgeRaw === yMaxLegal ? Math.floor(edgeRaw * 10) / 10 : Math.ceil(edgeRaw * 10) / 10;
          if (yEdge >= yMinLegal - 1e-6 && yEdge <= yMaxLegal + 1e-6 && !yValues.includes(round1(yEdge))) {
            yValues.push(round1(yEdge));
          }
        }

        const perDiam = [];
        for (const y of yValues) {
          if (end === 'front' && y - r < frontAxleY - 1e-6) continue;
          if (end === 'rear' && y + r > rearAxleY + 1e-6) continue;
          const maxFTip = Math.max(frontMainY + rf, end === 'front' ? y + r : -Infinity);
          const minRTip = Math.min(rearMainY - rr, end === 'rear' ? y - r : Infinity);
          if (maxFTip - minRTip > MAX_REGULATION_LENGTH + 1e-6) continue;

          const xFlatCrit = criticalOuterAbsX(y, r, mainTrajectory.flat[0], 0);
          let xHi = Math.min(xMax, xFlatCrit - 0.045);

          for (const pid of subPasses) {
            const frames = mainTrajectory[pid];
            for (let fi = 0; fi < frames.length; fi++) {
              const fms = frames[fi];
              const sh = syncCollapse ? (end === 'front' ? (fms.frontCollapseActual || 0) : (fms.rearCollapseActual || 0)) : 0;
              const xc = criticalOuterAbsX(y, r, fms, sh);
              if (xc - 0.03 < xHi) xHi = xc - 0.03;
            }
          }

          let xLo = xMin;
          for (const tid of subTargets) {
            const frames = mainTrajectory[tid];
            const msSteady = frames[frames.length - 1];
            const sh = syncCollapse ? (end === 'front' ? (msSteady.frontCollapseActual || 0) : (msSteady.rearCollapseActual || 0)) : 0;
            const xc = criticalOuterAbsX(y, r, msSteady, sh);
            if (xc + 0.02 > xLo) xLo = xc + 0.02;
          }

          if (xHi < xLo) continue;

          const xSamples = new Set();
          if (subPasses.length) {
            const mid = clamp((xLo + xHi) * 0.5, xMin, xMax);
            xSamples.add(round2(mid));
            const r1 = round1(mid);
            if (r1 >= xLo && r1 <= xHi) xSamples.add(r1);
          } else {
            const mid = clamp((xLo + Math.min(xHi, xLo + 0.8)) * 0.5, xMin, xMax);
            xSamples.add(round1(mid));
            xSamples.add(round1(clamp(xLo + 0.2, xMin, xHi)));
          }

          for (const absX of xSamples) {
            if (absX < xMin || (absX + r) * 2 > MAX_REGULATION_WIDTH + 1e-6) continue;
            // Same-stay mechanical interference check when mounted on same bracket
            const mainCompareX = syncCollapse ? mainX : mainX - (end === 'front' ? fCol : rCol);
            if (Math.hypot(absX - mainX, y - mainY) < 5.2 || Math.hypot(absX - mainCompareX, y - mainY) < 5.0) continue;
            const estMargin = Math.min(absX - (xLo - 0.02), (xHi + 0.03) - absX);
            const dualReady = Math.abs(y) + r <= 82.5 ? 1 : 0;
            perDiam.push({
              enabled: true,
              x: absX,
              y: round1(y),
              diameter,
              syncCollapse,
              _estMargin: estMargin,
              _singleKey: estMargin + (Number.isInteger(diameter) ? 0.008 : 0),
              _dualKey: dualReady * 100 + estMargin + (Number.isInteger(diameter) ? 0.008 : 0),
            });
          }
        }

        const chosen = new Set();
        perDiam.slice().sort((a, b) => b._singleKey - a._singleKey).slice(0, 2).forEach((c) => chosen.add(c));
        perDiam.slice().sort((a, b) => b._dualKey - a._dualKey).slice(0, 1).forEach((c) => chosen.add(c));
        for (const c of chosen) {
          list.push({ enabled: true, x: c.x, y: c.y, diameter: c.diameter, syncCollapse: c.syncCollapse, _estMargin: c._estMargin });
        }
      }
      return list.sort((a, b) => b._estMargin - a._estMargin);
    }

    // 1) Pure inner prefix (e.g. [1], [1,2], [1,2,3], [1..5])
    if (outerTargetIds.length === 0) {
      const fSyncModes = fCol > 0 ? [true, false] : [true];
      const rSyncModes = rCol > 0 ? [true, false] : [true];
      const frontOuter = [];
      const rearOuter = [];
      for (const sc of fSyncModes) frontOuter.push(...generateZoneCandidates('front', 'outer', sc, innerTargetIds, passIds));
      for (const sc of rSyncModes) rearOuter.push(...generateZoneCandidates('rear', 'outer', sc, innerTargetIds, passIds));

      for (const f of frontOuter) jobs.push({ baseIndex, topology: 'front', spec: { front: f, rear: null } });
      for (const r of rearOuter) jobs.push({ baseIndex, topology: 'rear', spec: { front: null, rear: r } });

      const topF = frontOuter.slice().sort((a, b) => Math.abs(a.y) - Math.abs(b.y)).slice(0, 5);
      const topR = rearOuter.slice().sort((a, b) => Math.abs(a.y) - Math.abs(b.y)).slice(0, 5);
      for (const f of topF) {
        for (const r of topR) {
          if (Math.abs(f.y - r.y) < (f.diameter + r.diameter) / 2 + 2) continue;
          const maxFront = Math.max(frontMainY + rf, f.y + f.diameter / 2);
          const minRear = Math.min(rearMainY - rr, r.y - r.diameter / 2);
          if (maxFront - minRear > MAX_REGULATION_LENGTH + 1e-6) continue;
          jobs.push({ baseIndex, topology: 'both', spec: { front: f, rear: r } });
        }
      }
      return jobs;
    }

    // 2) Pure outer suffix (e.g. [5], [4,5], [3,4,5], [2,3,4,5]) — achieved by non-collapsing inner-span aux!
    if (innerTargetIds.length === 0) {
      const rearInner = generateZoneCandidates('rear', 'inner', false, outerTargetIds, passIds);
      const frontInner = generateZoneCandidates('front', 'inner', false, outerTargetIds, passIds);
      for (const r of rearInner) jobs.push({ baseIndex, topology: 'rear', spec: { front: null, rear: r } });
      for (const f of frontInner) jobs.push({ baseIndex, topology: 'front', spec: { front: f, rear: null } });

      const topF = frontInner.slice(0, 4);
      const topR = rearInner.slice(0, 4);
      for (const f of topF) {
        for (const r of topR) {
          const maxFront = Math.max(frontMainY + rf, f.y + f.diameter / 2);
          const minRear = Math.min(rearMainY - rr, r.y - r.diameter / 2);
          if (maxFront - minRear > MAX_REGULATION_LENGTH + 1e-6) continue;
          jobs.push({ baseIndex, topology: 'both', spec: { front: f, rear: r } });
        }
      }
      return jobs;
    }

    // 3) Split inner + outer targets (e.g. [1, 5], [1, 4, 5], [1, 3, 4, 5], [1, 2, 5], [1, 2, 4, 5]):
    // Pair A: Front outer-span aux (sync=true or false) covers innerTargetIds + Rear inner-span aux (sync=false) covers outerTargetIds!
    const fSyncModes = fCol > 0 ? [true, false] : [true];
    const frontOuter = [];
    for (const sc of fSyncModes) frontOuter.push(...generateZoneCandidates('front', 'outer', sc, innerTargetIds, passIds));
    frontOuter.sort((a, b) => b._estMargin - a._estMargin);
    const rearInner = generateZoneCandidates('rear', 'inner', false, outerTargetIds, passIds);

    for (const f of frontOuter.slice(0, 6)) {
      for (const r of rearInner.slice(0, 5)) {
        const maxFront = Math.max(frontMainY + rf, f.y + f.diameter / 2);
        const minRear = Math.min(rearMainY - rr, r.y - r.diameter / 2);
        if (maxFront - minRear > MAX_REGULATION_LENGTH + 1e-6) continue;
        jobs.push({ baseIndex, topology: 'both', spec: { front: f, rear: r } });
      }
    }

    // Pair B: Front inner-span aux (sync=false) covers outerTargetIds + Rear outer-span aux (sync=true or false) covers innerTargetIds!
    const rSyncModes = rCol > 0 ? [true, false] : [true];
    const frontInner = generateZoneCandidates('front', 'inner', false, outerTargetIds, passIds);
    const rearOuter = [];
    for (const sc of rSyncModes) rearOuter.push(...generateZoneCandidates('rear', 'outer', sc, innerTargetIds, passIds));
    rearOuter.sort((a, b) => b._estMargin - a._estMargin);

    for (const f of frontInner.slice(0, 4)) {
      for (const r of rearOuter.slice(0, 4)) {
        const maxFront = Math.max(frontMainY + rf, f.y + f.diameter / 2);
        const minRear = Math.min(rearMainY - rr, r.y - r.diameter / 2);
        if (maxFront - minRear > MAX_REGULATION_LENGTH + 1e-6) continue;
        jobs.push({ baseIndex, topology: 'both', spec: { front: f, rear: r } });
      }
    }

    return jobs;
  }

  function scoreEvaluatedJob(job, baseEntry, userBaseCfg, targetSet, passSet, symmetric, tuneMain = false) {
    const baseCfg = baseEntry.cfg;
    const mainTrajectory = baseEntry.mainTrajectory;
    const auxRollers = buildAuxRollersArray(baseCfg, job.spec, symmetric);
    const candCfg = {
      ...baseCfg,
      auxSymmetric: symmetric,
      auxRollers,
    };

    const regErrors = validateRegulation(candCfg);
    if (regErrors.length > 0) return null;

    const ev = evaluateAllLanes(candCfg, mainTrajectory, { fastTarget: true });
    if (!ev.valid) return null;

    const pairCount = (job.spec.front ? 1 : 0) + (job.spec.rear ? 1 : 0);

    const straightClean = !ev.straightResult || (!ev.straightResult.anyAuxTouching && (pairCount === 0 || ev.straightResult.minAuxOuterGap >= 0.03));
    if (pairCount > 0 && !straightClean) return null;

    let hitTargets = 0;
    let hitPasses = 0;
    let minTargetTakeover = Infinity;
    let minPassGap = Infinity;
    let minInnerGapAll = ev.straightResult ? ev.straightResult.minInnerGap : Infinity;
    let anyInnerTouch = Boolean(ev.straightResult && ev.straightResult.innerTouching);
    let anyJammed = Boolean(ev.straightResult && ev.straightResult.jammed);

    for (const lr of ev.laneResults) {
      if (lr.minInnerGap < minInnerGapAll) minInnerGapAll = lr.minInnerGap;
      if (lr.innerTouching) anyInnerTouch = true;
      if (lr.jammed) anyJammed = true;

      if (targetSet.has(lr.lane)) {
        if (!lr.straightStageTouching && lr.steadyTouching && lr.takeoverDepth >= 0.012) {
          hitTargets += 1;
          if (lr.takeoverDepth < minTargetTakeover) minTargetTakeover = lr.takeoverDepth;
        }
      }
      if (passSet.has(lr.lane)) {
        if (!lr.anyAuxTouching && lr.minAuxOuterGap >= 0.025) {
          hitPasses += 1;
          if (lr.minAuxOuterGap < minPassGap) minPassGap = lr.minAuxOuterGap;
        }
      }
    }

    if (anyJammed || anyInnerTouch || minInnerGapAll < 0.25) return null;

    const allTargetsMet = hitTargets === targetSet.size;
    const allPassesMet = hitPasses === passSet.size;
    const compliant = allTargetsMet && allPassesMet && straightClean;

    const geo = geometry(candCfg);
    const maxRight = Math.max(...geo.rollers.map((r) => r.x + r.r));
    const minLeft = Math.min(...geo.rollers.map((r) => r.x - r.r));
    const maxWidth = round1(maxRight - minLeft);
    const maxFront = Math.max(...geo.rollers.map((r) => r.y + r.r));
    const minRear = Math.min(...geo.rollers.map((r) => r.y - r.r));
    const maxLength = round1(maxFront - minRear);

    const balancedMargin = targetSet.size === 0
      ? 5.0
      : Math.min(
        targetSet.size ? minTargetTakeover : 2.0,
        passSet.size ? minPassGap : (ev.straightResult ? ev.straightResult.minAuxOuterGap : 2.0)
      );
    const effectiveMargin = Math.min(balancedMargin, 0.28);

    let nominalBonus = 0;
    if (job.spec.front && Number.isInteger(job.spec.front.diameter)) nominalBonus += 0.6;
    if (job.spec.rear && Number.isInteger(job.spec.rear.diameter)) nominalBonus += 0.6;
    if (job.spec.front && Math.abs(job.spec.front.x - round1(job.spec.front.x)) < 1e-6) nominalBonus += 0.15;
    if (job.spec.rear && Math.abs(job.spec.rear.x - round1(job.spec.rear.x)) < 1e-6) nominalBonus += 0.15;

    const mainSummary = formatMainRollerSummary(candCfg, userBaseCfg);
    const keepMainBonus = !mainSummary.changed ? (tuneMain ? 15 : 120) : 0;
    const userHasSpring = (Number(userBaseCfg.frontCollapse) || 0) > 0 || (Number(userBaseCfg.rearCollapse) || 0) > 0;
    const keepCollapseBonus = !mainSummary.collapseChanged ? (userHasSpring ? 260 : 45) : 0;
    // Slight preference for front sync=true + rear sync=false on split inner/outer setups (natural sliding stay + rigid tail sub-bracket)
    const syncStyleBonus = (job.spec.front && job.spec.front.syncCollapse !== false ? 8 : 0) +
      (job.spec.rear && job.spec.rear.syncCollapse === false && mainSummary.hasCollapse ? 6 : 0);

    const occamBonus = pairCount === 0 ? 40 : (pairCount === 1 ? (effectiveMargin >= 0.07 ? 14 : 4) : 0);
    const frontTieBonus = job.topology === 'front' ? 1.8 : (job.topology === 'rear' ? 0.3 : 0);

    const score =
      (compliant ? 100000 : (hitTargets + hitPasses) * 2000) +
      8000 +
      occamBonus * 100 +
      effectiveMargin * 4600 +
      Math.min(balancedMargin, 0.9) * 500 +
      keepMainBonus +
      keepCollapseBonus +
      syncStyleBonus +
      (straightClean ? 180 : 0) +
      nominalBonus * 60 +
      frontTieBonus * 80 -
      pairCount * 12;

    return {
      baseIndex: job.baseIndex,
      topology: job.topology,
      pairCount,
      compliant,
      regulationLegal: true,
      widthLegal: true,
      lengthLegal: true,
      maxWidth,
      maxLength,
      balancedMargin: Number.isFinite(balancedMargin) ? round2(balancedMargin) : 0,
      minTargetTakeover: Number.isFinite(minTargetTakeover) ? round2(minTargetTakeover) : 0,
      minPassGap: Number.isFinite(minPassGap) ? round2(minPassGap) : 0,
      straightClean,
      score,
      cfg: candCfg,
      spec: job.spec,
      laneResults: ev.laneResults,
      straightResult: ev.straightResult,
      mainSummary,
      frontSummary: formatAuxRollerSummary('front', job.spec.front, baseCfg, symmetric),
      rearSummary: formatAuxRollerSummary('rear', job.spec.rear, baseCfg, symmetric),
    };
  }

  function finalizeAuxSuggestions(evaluated, userBaseCfg, targetLanes, passLanes, symmetric, jobsCount, baseEntries, allowCollapse = true, tuneMain = false) {
    const targetSet = new Set(targetLanes);
    const passSet = new Set(passLanes);
    const roughCompliant = evaluated.filter((e) => e.compliant).sort((a, b) => b.score - a.score);

    const verifyFull = (cand) => {
      const mt = baseEntries[cand.baseIndex].mainTrajectory;
      const fullEv = evaluateAllLanes(cand.cfg, mt, { fastTarget: false });
      if (!fullEv.valid) return false;
      if (cand.pairCount > 0 && fullEv.straightResult && fullEv.straightResult.anyAuxTouching) return false;
      for (const lr of fullEv.laneResults) {
        if (lr.jammed || lr.innerTouching || lr.minInnerGap < 0.25) return false;
        if (targetSet.has(lr.lane) && (lr.straightStageTouching || !lr.steadyTouching)) return false;
        if (passSet.has(lr.lane) && lr.anyAuxTouching) return false;
      }
      cand.laneResults = fullEv.laneResults;
      cand.straightResult = fullEv.straightResult;
      return true;
    };

    const picked = [];
    const usedKey = new Set();
    for (const item of roughCompliant) {
      if (picked.length >= 3) break;
      const styleKey = `${item.topology}:${item.frontSummary.syncCollapse}:${item.rearSummary.syncCollapse}`;
      if (!usedKey.has(styleKey)) {
        if (verifyFull(item)) {
          usedKey.add(styleKey);
          picked.push(item);
        }
      }
    }
    for (const item of roughCompliant) {
      if (picked.length >= 3) break;
      if (picked.includes(item)) continue;
      const dup = picked.some((p) =>
        p.topology === item.topology &&
        p.frontSummary.syncCollapse === item.frontSummary.syncCollapse &&
        p.rearSummary.syncCollapse === item.rearSummary.syncCollapse &&
        Math.abs(p.frontSummary.diameter - item.frontSummary.diameter) < 0.5 &&
        Math.abs(p.rearSummary.diameter - item.rearSummary.diameter) < 0.5 &&
        Math.abs(p.frontSummary.y - item.frontSummary.y) < 3 &&
        Math.abs(p.rearSummary.y - item.rearSummary.y) < 3 &&
        p.mainSummary.changed === item.mainSummary.changed
      );
      if (!dup && verifyFull(item)) picked.push(item);
    }

    const buildPlanTitle = (item) => {
      const suffix = item.mainSummary.changed
        ? '（联动调主轮）'
        : (item.mainSummary.collapseChanged && item.mainSummary.hasCollapse ? '（含弹簧滑板）' : '');
      if (item.pairCount === 0) return '不装辅助导轮（零附加阻力）';
      if (item.topology === 'front') return `仅装前辅 · Ø${item.frontSummary.diameterText}mm${suffix}`;
      if (item.topology === 'rear') return `仅装后辅 · Ø${item.rearSummary.diameterText}mm${suffix}`;
      return `前后双辅 · 前Ø${item.frontSummary.diameterText}/后Ø${item.rearSummary.diameterText}${suffix}`;
    };

    const buildPlanTag = (item, idx) => {
      if (item.pairCount === 0) return '极简最优';
      if (idx === 0) {
        if (item.mainSummary.hasCollapse && (item.frontSummary.enabled && !item.frontSummary.syncCollapse || item.rearSummary.enabled && !item.rearSummary.syncCollapse)) {
          return '推荐 · 滑板分道';
        }
        if (item.mainSummary.changed) return '推荐 · 主辅协同';
        return item.pairCount === 1 ? '推荐 · 最简达标' : '推荐 · 双端协同';
      }
      if (item.topology === 'front') return '前导控弯';
      if (item.topology === 'rear') return item.rearSummary.syncCollapse ? '尾辅稳姿' : '尾辅独立支架';
      return !item.rearSummary.syncCollapse ? '前探+尾固' : '双端护壁';
    };

    if (picked.length > 0) {
      const top3 = picked.map((item, idx) => ({
        rank: idx + 1,
        title: buildPlanTitle(item),
        tag: buildPlanTag(item, idx),
        topology: item.topology,
        pairCount: item.pairCount,
        regulationLegal: true,
        maxWidth: item.maxWidth,
        maxLength: item.maxLength,
        balancedMargin: item.balancedMargin,
        minTargetTakeover: item.minTargetTakeover,
        minPassGap: item.minPassGap,
        straightClean: item.straightClean,
        cfg: item.cfg,
        main: item.mainSummary,
        front: item.frontSummary,
        rear: item.rearSummary,
        laneResults: item.laneResults,
        straightResult: item.straightResult,
      }));

      return {
        feasible: true,
        infeasibleReason: '',
        alternatives: [],
        symmetric,
        targetLanes: [...targetSet].sort((a, b) => a - b),
        passLanes: [...passSet].sort((a, b) => a - b),
        top3,
        searchStats: {
          candidatesEvaluated: jobsCount,
          compliantFound: roughCompliant.length,
        },
      };
    }

    const zeroItem = evaluated.find((e) => e.pairCount === 0) || evaluated.sort((a, b) => b.score - a.score)[0];
    const sortedT = [...targetSet].sort((a, b) => a - b);
    const sortedP = [...passSet].sort((a, b) => a - b);
    const alternatives = buildFeasibleAlternatives(sortedT, sortedP, allowCollapse);

    let reason = '在车宽 ≤105mm、车长 ≤165mm、不越过车轮中轴及弹簧滑板 1.5~3.0mm 行程下，当前固定主轮位留给副导轮的安装空间不足，建议开启「联动调主轮」重试。';
    if (!allowCollapse && sortedT.length && sortedP.length && sortedT[sortedT.length - 1] > sortedP[0]) {
      const minP = sortedP[0];
      const conflictingTargets = sortedT.filter((tLane) => tLane > minP);
      const conflictStr = conflictingTargets.map((l) => `${l}道`).join('、');
      const tighterPassStr = sortedP.filter((pLane) => pLane < conflictingTargets[conflictingTargets.length - 1]).map((l) => `${l}道`).join('、');
      reason = `纯刚性支架无法兼顾：不装弹簧滑板时，要让更缓的 ${conflictStr} 触壁，弯更急的 ${tighterPassStr} 一定会先蹭到。开启 1.5~3.0mm 龙头/凤尾弹簧滑板 + 尾辅独立支架即可解开。`;
    } else if (sortedP.length >= 2 && sortedP[sortedP.length - 1] - sortedP[0] + 1 !== sortedP.length) {
      const passStr = sortedP.map((l) => `${l}道`).join('、');
      const targStr = sortedT.map((l) => `${l}道`).join('、');
      reason = `弯道几何无法同时满足：没法只让中间道（${targStr}）触壁而让更急和更缓的两头道次（${passStr}）都不碰。建议点下方一键切到最接近的可行方案。`;
    } else if (sortedT.length && sortedP.length && !tuneMain) {
      reason = '当前固定主导轮位置下安装容差不足（受入弯偏角与 165mm 总长限制），请开启左上角「联动调主轮」或点击下方邻近方案。';
    } else if (sortedT.length && sortedP.length) {
      reason = '受 165mm 车长上限与凤尾滑板回摆角度限制，3 道与 4 道弯度太接近，无法在 5 道触壁的同时让 4 道入弯完全不蹭。';
    }

    const fallbackPlan = zeroItem ? [{
      rank: 1,
      title: '不装辅助导轮（基线参考）',
      tag: '无可行解·保底',
      topology: zeroItem.topology,
      pairCount: zeroItem.pairCount,
      regulationLegal: true,
      maxWidth: zeroItem.maxWidth,
      maxLength: zeroItem.maxLength,
      balancedMargin: 0,
      minTargetTakeover: 0,
      minPassGap: zeroItem.minPassGap,
      straightClean: zeroItem.straightClean,
      cfg: zeroItem.cfg,
      main: zeroItem.mainSummary,
      front: zeroItem.frontSummary,
      rear: zeroItem.rearSummary,
      laneResults: zeroItem.laneResults,
      straightResult: zeroItem.straightResult,
    }] : [];

    return {
      feasible: false,
      infeasibleReason: reason,
      alternatives,
      symmetric,
      targetLanes: sortedT,
      passLanes: sortedP,
      top3: fallbackPlan,
      searchStats: {
        candidatesEvaluated: jobsCount,
        compliantFound: 0,
      },
    };
  }

  function buildMainTrajectoryForBase(cleanBase) {
    const mainTrajectory = {};
    const sFlat = solve({ ...cleanBase, curvature: 0, position: 0 });
    if (sFlat.errors?.length || sFlat.jammed) return null;
    mainTrajectory.flat = [sFlat];

    for (const preset of CURVE_PRESETS) {
      if (preset.lane === 0) continue;
      const curvature = 1 / preset.radius;
      const frames = [];
      for (let i = 0; i < TRAJECTORY_POSITIONS.length; i++) {
        const ms = solve({ ...cleanBase, curvature, position: TRAJECTORY_POSITIONS[i] });
        if (ms.errors?.length || ms.jammed) return null;
        frames.push(ms);
      }
      mainTrajectory[preset.id] = frames;
    }
    return mainTrajectory;
  }

  function prepareOptimizerContext(baseCfg, targetLanes, passLanes, opts = {}) {
    const cleanTargets = [...new Set((targetLanes || []).map(Number).filter((n) => n >= 1 && n <= 5))];
    const targetSet = new Set(cleanTargets);
    const cleanPasses = [...new Set((passLanes || []).map(Number).filter((n) => n >= 1 && n <= 5 && !targetSet.has(n)))];
    const passSet = new Set(cleanPasses);
    const symmetric = opts.symmetric !== undefined ? Boolean(opts.symmetric) : true;
    const allowCollapse = opts.allowCollapse !== undefined ? Boolean(opts.allowCollapse) : true;
    const hasOuterTargets = passSet.size > 0 && cleanTargets.some((t) => t > Math.min(...passSet));
    const tuneMain = opts.tuneMain !== undefined ? Boolean(opts.tuneMain) : (allowCollapse && hasOuterTargets);

    const rawMerged = {
      ...clone(DEFAULTS),
      ...clone(baseCfg || {}),
      auxSymmetric: symmetric,
    };
    const mp0 = resolveMainPositions(rawMerged);
    const userBase = {
      ...rawMerged,
      wheelbase: mp0.wheelbase,
      frontMainY: mp0.frontMainY,
      rearMainY: mp0.rearMainY,
      rollerBase: mp0.rollerSpan,
      frontMainWidth: Math.min(MAX_REGULATION_WIDTH, rawMerged.frontMainWidth),
      rearMainWidth: Math.min(MAX_REGULATION_WIDTH, rawMerged.rearMainWidth),
      frontMainDiameter: snapLegalRollerDiameter(rawMerged.frontMainDiameter),
      rearMainDiameter: snapLegalRollerDiameter(rawMerged.rearMainDiameter),
      frontCollapse: allowCollapse ? snapStayCollapse(rawMerged.frontCollapse) : 0,
      rearCollapse: allowCollapse ? snapStayCollapse(rawMerged.rearCollapse) : 0,
    };
    userBase.auxRollers = buildAuxRollersArray(userBase, { front: null, rear: null }, symmetric);

    const userRegErrors = validateRegulation(userBase);
    if (userRegErrors.length && !tuneMain) {
      return { errors: userRegErrors };
    }

    const candidateBases = [];
    const seenBaseSig = new Set();
    const pushBase = (b) => {
      b.auxRollers = buildAuxRollersArray(b, { front: null, rear: null }, symmetric);
      if (validateRegulation(b).length !== 0) return;
      const sig = `${b.frontMainDiameter}|${b.frontMainY}|${b.frontMainWidth}|${b.rearMainDiameter}|${b.rearMainY}|${b.rearMainWidth}|${b.frontCollapse}|${b.rearCollapse}`;
      if (seenBaseSig.has(sig)) return;
      seenBaseSig.add(sig);
      candidateBases.push(b);
    };

    if (userRegErrors.length === 0) {
      pushBase(userBase);
    }

    const passSorted = [...passSet].sort((a, b) => a - b);
    const disconnectedPasses = passSorted.length >= 2 && (passSorted[passSorted.length - 1] - passSorted[0] + 1 !== passSorted.length);
    const structurallyFeasible = !disconnectedPasses && (!hasOuterTargets || allowCollapse);

    // If spring collapse is allowed and outer/split targets are requested (e.g. [1, 5], [4, 5], [5]),
    // explore [1.5, 3.0] mm collapse upper-limit caps on the user's own main rollers first!
    if (structurallyFeasible && allowCollapse && hasOuterTargets) {
      for (const [fc, rc] of [[2.0, 2.0], [2.5, 1.8], [3.0, 3.0]]) {
        pushBase({ ...clone(userBase), frontCollapse: fc, rearCollapse: rc });
      }
    }

    if ((structurallyFeasible && tuneMain) || candidateBases.length === 0) {
      const fAxle = mp0.wheelbase / 2;
      const rAxle = -mp0.wheelbase / 2;
      const fColRef = allowCollapse ? (userBase.frontCollapse > 0 ? userBase.frontCollapse : 0) : 0;
      const rColRef = allowCollapse ? (userBase.rearCollapse > 0 ? userBase.rearCollapse : 0) : 0;
      const templates = [
        // 1. Front 13mm close to front wheel axle (+max lever arm for 17/19mm front aux!), Rear 19mm
        { fd: 13.0, fy: round1(fAxle + 7.5), fw: 104.8, rd: 19.0, ry: round1(Math.min(rAxle - 10.5, -66.0)), rw: 104.8, fc: fColRef, rc: rColRef },
        // 2. Front 13mm, Rear 13mm close to rear wheel axle (+max lever arm for 17/19mm rear aux!)
        { fd: 13.0, fy: round1(Math.max(fAxle + 7.5, 66.0)), fw: 104.8, rd: 13.0, ry: round1(rAxle - 7.5), rw: 104.8, fc: fColRef, rc: rColRef },
        // 3. Compact dual 13mm mains near both wheel axles (+max lever arm at both ends!)
        { fd: 13.0, fy: round1(fAxle + 7.5), fw: 104.8, rd: 13.0, ry: round1(rAxle - 7.5), rw: 104.8, fc: fColRef, rc: rColRef },
      ];
      if (allowCollapse && hasOuterTargets) {
        // Spring-collapse + compact 13mm front / rear-shifted 13mm rear templates for inner+outer split & suffix targets:
        // Front aux ahead of front main + non-collapsing rear aux ahead of rear main (between -40 rear axle and rear main!)
        const ryRearSpan = round1(Math.min(rAxle - 28.0, -74.5));
        const ryMidSpan = round1(Math.min(rAxle - 24.0, -68.0));
        templates.push(
          { fd: 13.0, fy: round1(fAxle + 7.5), fw: 104.8, rd: 13.0, ry: ryRearSpan, rw: 104.8, fc: 2.8, rc: 1.5 },
          { fd: 13.0, fy: round1(fAxle + 7.5), fw: 104.8, rd: 13.0, ry: ryRearSpan, rw: 104.8, fc: 1.5, rc: 2.0 },
          { fd: 13.0, fy: round1(fAxle + 7.5), fw: 104.8, rd: 13.0, ry: ryMidSpan, rw: 104.8, fc: 2.6, rc: 1.5 },
          { fd: 13.0, fy: round1(fAxle + 7.5), fw: 104.8, rd: 13.0, ry: ryRearSpan, rw: 104.8, fc: 3.0, rc: 3.0 }
        );
      }
      for (const tpl of templates) {
        if (tpl.fy - tpl.ry < 60) continue;
        pushBase({
          ...clone(userBase),
          frontMainDiameter: tpl.fd,
          frontMainY: tpl.fy,
          frontMainWidth: tpl.fw,
          rearMainDiameter: tpl.rd,
          rearMainY: tpl.ry,
          rearMainWidth: tpl.rw,
          rollerBase: round1(tpl.fy - tpl.ry),
          frontCollapse: tpl.fc,
          rearCollapse: tpl.rc,
        });
      }
    }

    const baseEntries = [];
    for (const cb of candidateBases) {
      const mt = buildMainTrajectoryForBase(cb);
      if (mt) baseEntries.push({ cfg: cb, mainTrajectory: mt });
    }
    if (!baseEntries.length) {
      return { errors: ['当前 4 颗主导轮在弯道中已卡道或超出车体规限，请检查宽度与前后位置。'] };
    }

    const jobs = [];
    for (let bi = 0; bi < baseEntries.length; bi++) {
      const subJobs = buildJobsForMainBase(bi, baseEntries[bi].cfg, targetSet, passSet, baseEntries[bi].mainTrajectory);
      for (const j of subJobs) jobs.push(j);
    }

    return {
      errors: null,
      userBase,
      baseEntries,
      targetSet,
      passSet,
      cleanTargets,
      cleanPasses,
      symmetric,
      allowCollapse,
      tuneMain,
      jobs,
    };
  }

  function suggestAuxRollerSetup(baseCfg, targetLanes = [1, 2], passLanes = [3, 4, 5], opts = {}) {
    const ctx = prepareOptimizerContext(baseCfg, targetLanes, passLanes, opts);
    if (ctx.errors) {
      return { feasible: false, infeasibleReason: ctx.errors[0], alternatives: [], top3: [], errors: ctx.errors };
    }
    const evaluated = [];
    for (let i = 0; i < ctx.jobs.length; i++) {
      const job = ctx.jobs[i];
      const res = scoreEvaluatedJob(job, ctx.baseEntries[job.baseIndex], ctx.userBase, ctx.targetSet, ctx.passSet, ctx.symmetric, ctx.tuneMain);
      if (res) evaluated.push(res);
    }
    return finalizeAuxSuggestions(evaluated, ctx.userBase, ctx.cleanTargets, ctx.cleanPasses, ctx.symmetric, ctx.jobs.length, ctx.baseEntries, ctx.allowCollapse, ctx.tuneMain);
  }

  function suggestAuxRollerSetupAsync(baseCfg, targetLanes = [1, 2], passLanes = [3, 4, 5], opts = {}) {
    const sliceMs = Math.max(4, Number(opts.sliceMs) || 16);
    const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;
    const shouldAbort = typeof opts.shouldAbort === 'function' ? opts.shouldAbort : null;

    return new Promise((resolve, reject) => {
      try {
        const ctx = prepareOptimizerContext(baseCfg, targetLanes, passLanes, opts);
        if (ctx.errors) {
          resolve({ feasible: false, infeasibleReason: ctx.errors[0], alternatives: [], top3: [], errors: ctx.errors });
          return;
        }
        const evaluated = [];
        const total = ctx.jobs.length;
        let idx = 0;

        const step = () => {
          try {
            if (shouldAbort && shouldAbort()) {
              resolve(null);
              return;
            }
            const t0 = Date.now();
            while (idx < total && Date.now() - t0 < sliceMs) {
              const job = ctx.jobs[idx];
              const res = scoreEvaluatedJob(job, ctx.baseEntries[job.baseIndex], ctx.userBase, ctx.targetSet, ctx.passSet, ctx.symmetric, ctx.tuneMain);
              if (res) evaluated.push(res);
              idx += 1;
            }
            if (onProgress) {
              onProgress(Math.min(99, Math.max(5, Math.round((idx / Math.max(1, total)) * 100))));
            }
            if (idx < total) {
              setTimeout(step, 0);
            } else {
              resolve(finalizeAuxSuggestions(evaluated, ctx.userBase, ctx.cleanTargets, ctx.cleanPasses, ctx.symmetric, total, ctx.baseEntries, ctx.allowCollapse, ctx.tuneMain));
            }
          } catch (err) {
            reject(err);
          }
        };
        step();
      } catch (err) {
        reject(err);
      }
    });
  }

  root.CornerSim = {
    LANE_WIDTH,
    LANE_PITCH,
    CURVE_PRESETS,
    LEGAL_DIAMETER_BANDS,
    AUX_DIAMETER_OPTIONS,
    MAX_REGULATION_WIDTH,
    MAX_REGULATION_LENGTH,
    DEFAULT_WHEELBASE,
    COLLAPSE_MIN,
    COLLAPSE_MAX,
    STEADY_POSITION,
    TRAJECTORY_POSITIONS,
    DEFAULTS,
    clone,
    clamp,
    isLegalRollerDiameter,
    bandForRollerDiameter,
    snapLegalRollerDiameter,
    isLegalStayCollapse,
    snapStayCollapse,
    resolveMainPositions,
    validate,
    validateRegulation,
    clampToRegulation,
    auxLongitudinalBounds,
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
    buildAuxRollersArray,
    formatAuxRollerSummary,
    formatMainRollerSummary,
    evaluateAllLanes,
    suggestAuxRollerSetup,
    suggestAuxRollerSetupAsync,
  };
  if (typeof module === 'object' && module.exports) module.exports = root.CornerSim;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : {}));
