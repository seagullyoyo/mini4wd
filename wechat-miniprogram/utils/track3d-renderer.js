(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.Mini4wdTrack3DRenderer = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const CAMERA_PRESETS = {
    iso: { yaw: -0.66, pitch: 0.62, distance: 1.04, panX: 0, panZ: 0 },
    low: { yaw: -0.42, pitch: 0.26, distance: 0.9, panX: 0, panZ: 0 },
    top: { yaw: 0, pitch: 1.44, distance: 1.08, panX: 0, panZ: 0 },
  };

  const LAYER_BIAS = {
    pier: 0.045,
    skirt: 0.022,
    lane: 0,
    marker: -0.004,
    divider: -0.012,
    wall: -0.018,
  };

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function createCamera(presetKey = "iso") {
    const base = CAMERA_PRESETS[presetKey] || CAMERA_PRESETS.iso;
    return { ...base };
  }

  function clampCamera(camera) {
    const cam = camera || {};
    return {
      yaw: Number.isFinite(Number(cam.yaw)) ? Number(cam.yaw) : CAMERA_PRESETS.iso.yaw,
      pitch: clamp(Number.isFinite(Number(cam.pitch)) ? Number(cam.pitch) : CAMERA_PRESETS.iso.pitch, 0.18, 1.48),
      distance: clamp(Number.isFinite(Number(cam.distance)) ? Number(cam.distance) : CAMERA_PRESETS.iso.distance, 0.42, 2.8),
      panX: clamp(Number.isFinite(Number(cam.panX)) ? Number(cam.panX) : 0, -8, 8),
      panZ: clamp(Number.isFinite(Number(cam.panZ)) ? Number(cam.panZ) : 0, -8, 8),
    };
  }

  function shadeHexColor(hex, factor) {
    const clean = String(hex || "").replace("#", "");
    if (clean.length !== 6) return "#6b828c";
    const r = clamp(Math.round(parseInt(clean.slice(0, 2), 16) * factor), 0, 255);
    const g = clamp(Math.round(parseInt(clean.slice(2, 4), 16) * factor), 0, 255);
    const b = clamp(Math.round(parseInt(clean.slice(4, 6), 16) * factor), 0, 255);
    return "rgb(" + r + "," + g + "," + b + ")";
  }

  function normVec(v, fallback) {
    const len = Math.hypot(v.x, v.y, v.z);
    return len > 1e-7 ? { x: v.x / len, y: v.y / len, z: v.z / len } : fallback;
  }

  function crossVec(a, b) {
    return {
      x: a.y * b.z - a.z * b.y,
      y: a.z * b.x - a.x * b.z,
      z: a.x * b.y - a.y * b.x,
    };
  }

  function createProjector(width, height, bounds, camera) {
    const cam = clampCamera(camera);
    const targetY = (bounds && bounds.maxY ? bounds.maxY : 1) * 0.20;
    const radius = bounds && bounds.radius ? bounds.radius : 6;
    const orbitR = radius * 2.08 * cam.distance;
    const cosP = Math.cos(cam.pitch);
    const sinP = Math.sin(cam.pitch);
    const eye = {
      x: cam.panX + orbitR * cosP * Math.sin(cam.yaw),
      y: targetY + orbitR * sinP,
      z: cam.panZ + orbitR * cosP * Math.cos(cam.yaw),
    };
    const target = { x: cam.panX, y: targetY, z: cam.panZ };
    const forward = normVec({ x: target.x - eye.x, y: target.y - eye.y, z: target.z - eye.z }, { x: 0, y: 0, z: -1 });
    const right = normVec(crossVec(forward, { x: 0, y: 1, z: 0 }), { x: 1, y: 0, z: 0 });
    const up = normVec(crossVec(right, forward), { x: 0, y: 1, z: 0 });
    const fovScale = Math.min(width, height) * 0.94;
    const cx = width * 0.5;
    const cy = height * 0.54;

    function project(pt) {
      const dx = pt.x - eye.x;
      const dy = pt.y - eye.y;
      const dz = pt.z - eye.z;
      const vx = dx * right.x + dy * right.y + dz * right.z;
      const vy = dx * up.x + dy * up.y + dz * up.z;
      const vz = dx * forward.x + dy * forward.y + dz * forward.z;
      if (!Number.isFinite(vz) || vz <= 0.22) return null;
      const sx = cx + (vx / vz) * fovScale;
      const sy = cy - (vy / vz) * fovScale;
      if (!Number.isFinite(sx) || !Number.isFinite(sy)) return null;
      return { x: sx, y: sy, z: vz };
    }

    return { cam, eye, forward, right, up, fovScale, project };
  }

  function fillRoundedRect(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w * 0.5, h * 0.5);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.lineTo(x + w - rr, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
    ctx.lineTo(x + w, y + h - rr);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
    ctx.lineTo(x + rr, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
    ctx.lineTo(x, y + rr);
    ctx.quadraticCurveTo(x, y, x + rr, y);
    ctx.closePath();
  }

  function drawArenaFloor(ctx, width, height, proj, bounds) {
    if (typeof ctx.createRadialGradient === "function") {
      const grad = ctx.createRadialGradient(width * 0.5, height * 0.42, 10, width * 0.5, height * 0.5, Math.max(width, height) * 0.78);
      grad.addColorStop(0, "#122128");
      grad.addColorStop(1, "#070c10");
      ctx.fillStyle = grad;
    } else {
      ctx.fillStyle = "#0b1318";
    }
    ctx.fillRect(0, 0, width, height);

    const gridHalf = Math.ceil((bounds && bounds.radius ? bounds.radius : 6) * 1.15);
    const step = 1.0; // 1.0 world unit = 1 standard 550mm straight!
    ctx.strokeStyle = "rgba(115, 217, 208, 0.08)";
    ctx.lineWidth = 1;
    for (let g = -gridHalf; g <= gridHalf; g += step) {
      const a1 = proj.project({ x: g, y: 0, z: -gridHalf });
      const a2 = proj.project({ x: g, y: 0, z: gridHalf });
      if (a1 && a2) {
        ctx.beginPath();
        ctx.moveTo(a1.x, a1.y);
        ctx.lineTo(a2.x, a2.y);
        ctx.stroke();
      }
      const b1 = proj.project({ x: -gridHalf, y: 0, z: g });
      const b2 = proj.project({ x: gridHalf, y: 0, z: g });
      if (b1 && b2) {
        ctx.beginPath();
        ctx.moveTo(b1.x, b1.y);
        ctx.lineTo(b2.x, b2.y);
        ctx.stroke();
      }
    }
  }

  function renderTrack3D(ctx, width, height, mesh, camera, options = {}) {
    if (!ctx || !width || !height) return { drawnPrimitives: 0, callouts: 0 };
    const showLabels = options.showLabels !== false;
    const showPiers = options.showPiers !== false;
    const bounds = (mesh && mesh.bounds) || { minX: -5, maxX: 5, minY: 0, maxY: 1, minZ: -3, maxZ: 3, radius: 6 };
    const proj = createProjector(width, height, bounds, camera);

    drawArenaFloor(ctx, width, height, proj, bounds);

    if (!mesh || !Array.isArray(mesh.quads) || !mesh.quads.length) {
      return { drawnPrimitives: 0, callouts: 0 };
    }

    // 1. Ground shadow polygons
    if (Array.isArray(mesh.shadows) && mesh.shadows.length) {
      ctx.fillStyle = "rgba(2, 6, 8, 0.34)";
      for (const shadow of mesh.shadows) {
        const pts = shadow.map((pt) => proj.project(pt));
        if (pts.some((p) => !p)) continue;
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        ctx.lineTo(pts[1].x, pts[1].y);
        ctx.lineTo(pts[2].x, pts[2].y);
        ctx.lineTo(pts[3].x, pts[3].y);
        ctx.closePath();
        ctx.fill();
      }
    }

    // 2. Depth-sorted primitives (piers + track quads + piece joint seams)
    const drawList = [];
    const lightDir = normVec({ x: 0.42, y: 0.84, z: 0.34 }, { x: 0, y: 1, z: 0 });

    if (showPiers && Array.isArray(mesh.piers)) {
      for (const pier of mesh.piers) {
        for (const pair of [[pier.topA, pier.botA], [pier.topB, pier.botB]]) {
          if (!pair[0] || !pair[1]) continue;
          const pTop = proj.project(pair[0]);
          const pBot = proj.project(pair[1]);
          if (!pTop || !pBot) continue;
          const z = (pTop.z + pBot.z) * 0.5 + LAYER_BIAS.pier;
          const pxWidth = clamp((pier.radius / Math.max(0.5, z)) * proj.fovScale * 1.35, 2, 9);
          drawList.push({
            kind: "pier",
            depth: z,
            pTop,
            pBot,
            pxWidth,
          });
        }
      }
    }

    for (const q of mesh.quads) {
      const p0 = proj.project(q.vertices[0]);
      const p1 = proj.project(q.vertices[1]);
      const p2 = proj.project(q.vertices[2]);
      const p3 = proj.project(q.vertices[3]);
      if (!p0 || !p1 || !p2 || !p3) continue;

      const nl = q.normal.x * lightDir.x + q.normal.y * lightDir.y + q.normal.z * lightDir.z;
      const diffuse = q.twoSided ? Math.abs(nl) : Math.max(0, nl);
      let brightness = q.layer === "wall" || q.layer === "divider"
        ? 0.62 + diffuse * 0.42
        : 0.58 + diffuse * 0.45;
      if (q.selected) brightness = Math.min(1.28, brightness + 0.22);

      const depth = (p0.z + p1.z + p2.z + p3.z) * 0.25 + (LAYER_BIAS[q.layer] || 0) - (q.selected ? 0.002 : 0);
      drawList.push({
        kind: "quad",
        depth,
        pts: [p0, p1, p2, p3],
        fillStyle: shadeHexColor(q.color, brightness),
        strokeStyle: q.selected ? "#c2f279" : (q.strokeColor || ""),
        layer: q.layer,
        selected: q.selected,
      });
    }

    if (Array.isArray(mesh.seams)) {
      for (const seam of mesh.seams) {
        const pa = proj.project(seam.a);
        const pb = proj.project(seam.b);
        if (!pa || !pb) continue;
        drawList.push({
          kind: "seam",
          depth: (pa.z + pb.z) * 0.5 - 0.009,
          pa,
          pb,
          isDigital: seam.isDigital,
          selected: seam.selected,
        });
      }
    }

    drawList.sort((a, b) => b.depth - a.depth);

    for (const item of drawList) {
      if (item.kind === "pier") {
        ctx.strokeStyle = "#48636d";
        ctx.lineWidth = item.pxWidth;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(item.pTop.x, item.pTop.y);
        ctx.lineTo(item.pBot.x, item.pBot.y);
        ctx.stroke();
        ctx.fillStyle = "#8aa5b0";
        ctx.beginPath();
        ctx.arc(item.pBot.x, item.pBot.y, item.pxWidth * 0.58, 0, Math.PI * 2);
        ctx.fill();
      } else if (item.kind === "seam") {
        ctx.strokeStyle = item.selected ? "#c2f279" : (item.isDigital ? "rgba(251, 191, 36, 0.85)" : "rgba(12, 20, 25, 0.65)");
        ctx.lineWidth = item.selected || item.isDigital ? 1.6 : 1.0;
        ctx.beginPath();
        ctx.moveTo(item.pa.x, item.pa.y);
        ctx.lineTo(item.pb.x, item.pb.y);
        ctx.stroke();
      } else {
        const pts = item.pts;
        ctx.fillStyle = item.fillStyle;
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        ctx.lineTo(pts[1].x, pts[1].y);
        ctx.lineTo(pts[2].x, pts[2].y);
        ctx.lineTo(pts[3].x, pts[3].y);
        ctx.closePath();
        ctx.fill();
        if (item.layer === "wall" && item.strokeStyle) {
          ctx.strokeStyle = item.strokeStyle;
          ctx.lineWidth = item.selected ? 1.3 : 0.8;
          ctx.stroke();
        }
      }
    }

    // 3. Callouts (prioritize selected piece first so it is always visible)
    let renderedCallouts = 0;
    if (showLabels && Array.isArray(mesh.callouts) && mesh.callouts.length) {
      const ordered = mesh.callouts.slice().sort((a, b) => (b.selected ? 1 : 0) - (a.selected ? 1 : 0));
      const placed = [];
      ctx.font = "600 11px sans-serif";
      for (const callout of ordered) {
        const pAnchor = proj.project(callout.anchor);
        const pHead = proj.project(callout.head);
        if (!pAnchor || !pHead) continue;
        if (pHead.x < 16 || pHead.x > width - 16 || pHead.y < 16 || pHead.y > height - 24) continue;
        if (!callout.selected) {
          const tooClose = placed.some((p) => Math.abs(p.x - pHead.x) < 52 && Math.abs(p.y - pHead.y) < 22);
          if (tooClose) continue;
        }
        placed.push({ x: pHead.x, y: pHead.y });
        renderedCallouts += 1;

        const badgeColor = callout.badgeColor || "#73d9d0";
        ctx.strokeStyle = badgeColor;
        ctx.lineWidth = callout.selected ? 1.8 : 1.2;
        ctx.beginPath();
        ctx.moveTo(pAnchor.x, pAnchor.y);
        ctx.lineTo(pHead.x, pHead.y);
        ctx.stroke();

        ctx.fillStyle = badgeColor;
        ctx.beginPath();
        ctx.arc(pAnchor.x, pAnchor.y, callout.selected ? 3.8 : 2.8, 0, Math.PI * 2);
        ctx.fill();

        const text = String(callout.label || "").slice(0, 12);
        const textWidth = ctx.measureText ? ctx.measureText(text).width : text.length * 9;
        const pillW = Math.max(28, textWidth + 12);
        const pillH = 20;
        const pillX = clamp(pHead.x - pillW * 0.5, 6, width - pillW - 6);
        const pillY = clamp(pHead.y - pillH, 6, height - pillH - 6);

        ctx.fillStyle = callout.selected ? "rgba(24, 38, 20, 0.95)" : "rgba(10, 18, 22, 0.88)";
        fillRoundedRect(ctx, pillX, pillY, pillW, pillH, 10);
        ctx.fill();
        ctx.strokeStyle = badgeColor;
        ctx.lineWidth = callout.selected ? 1.5 : 1;
        ctx.stroke();

        ctx.fillStyle = callout.selected ? "#e8f9b9" : "#e8f2ed";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(text, pillX + pillW * 0.5, pillY + pillH * 0.5 + 0.5);
      }
    }

    // 4. 5-Lane color legend & camera angle HUD
    const laneColors = mesh.laneColors || [];
    if (laneColors.length === 5) {
      let lx = 10;
      const ly = height - 20;
      ctx.font = "500 10px sans-serif";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      for (let i = 0; i < 5; i += 1) {
        ctx.fillStyle = laneColors[i].color;
        fillRoundedRect(ctx, lx, ly - 5, 10, 10, 2);
        ctx.fill();
        ctx.fillStyle = "#a5b8b6";
        ctx.fillText(String(i + 1), lx + 13, ly + 0.5);
        lx += 27;
      }
    }

    ctx.font = "500 10px monospace";
    ctx.textAlign = "right";
    ctx.textBaseline = "top";
    ctx.fillStyle = "rgba(182, 206, 204, 0.75)";
    const pitchDeg = Math.round((proj.cam.pitch * 180) / Math.PI);
    const zoomFactor = (1 / proj.cam.distance).toFixed(1);
    ctx.fillText("俯仰 " + pitchDeg + "° · " + zoomFactor + "×", width - 10, 10);

    return { drawnPrimitives: drawList.length, callouts: renderedCallouts };
  }

  /**
   * Renders a crisp engineering schematic diagram of any 5-lane track piece & fraction!
   * - Curves / Banked Curves / Digital Curve / Planar Wave: Left = Top-down 5-lane sector, Right = Banking cross-section
   * - Vertical Obstacles / Saddles / AB-BA / Straights: Full-width side-elevation cross-section profile
   */
  function renderPieceSchematic(ctx, width, height, piece, Core) {
    if (!ctx || !width || !height || !piece || !Core) return;
    const meta = Core.pieceMeta(piece.pieceType);
    const frac = Core.parseFraction(piece.fraction);
    const laneColors = Core.DEFAULT_LANE_COLORS;

    ctx.fillStyle = "#0b1419";
    ctx.fillRect(0, 0, width, height);

    // Subtle technical grid
    ctx.strokeStyle = "rgba(115, 217, 208, 0.06)";
    ctx.lineWidth = 1;
    for (let x = 16; x < width; x += 20) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, height); ctx.stroke();
    }
    for (let y = 14; y < height; y += 20) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(width, y); ctx.stroke();
    }

    if (meta.isCurve || piece.pieceType === "wave_2d") {
      const splitX = Math.round(width * 0.56);
      ctx.strokeStyle = "rgba(198, 221, 221, 0.14)";
      ctx.beginPath();
      ctx.moveTo(splitX, 8);
      ctx.lineTo(splitX, height - 8);
      ctx.stroke();

      // LEFT PANEL: Top-Down 5-Lane Geometry
      ctx.font = "500 10px sans-serif";
      ctx.fillStyle = "#8aa5a7";
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillText("俯视五轨结构", 10, 8);

      if (piece.pieceType === "wave_2d") {
        const x0 = 18;
        const x1 = splitX - 18;
        const cy = height * 0.56;
        const cycles = 2;
        for (let pass = 0; pass < 2; pass += 1) {
          const isGhost = pass === 0 && frac < 0.99;
          if (pass === 0 && frac >= 0.99) continue;
          const maxU = isGhost ? 1.0 : frac;
          for (let lane = 0; lane < 5; lane += 1) {
            const laneOff = (lane - 2) * 5.2;
            ctx.strokeStyle = isGhost ? "rgba(138, 165, 167, 0.2)" : laneColors[lane];
            ctx.lineWidth = 3.8;
            ctx.beginPath();
            const steps = 28;
            for (let s = 0; s <= steps; s += 1) {
              const u = (s / steps) * maxU;
              const px = x0 + (x1 - x0) * u;
              const py = cy + laneOff + Math.sin(u * Math.PI * 2 * cycles) * 14 * Math.sin(Math.PI * u);
              if (s === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
            }
            ctx.stroke();
          }
        }
      } else {
        // Curve / Bank / Digital Curve (1 = 180°, 1/2 = 90°, 1/4 = 45°)
        const cx = splitX * 0.5;
        const cy = height * 0.78;
        const dirSign = piece.dir === "left" ? -1 : 1;
        const startAng = dirSign > 0 ? Math.PI : 0;
        const fullSweep = Math.PI * dirSign;
        const activeSweep = fullSweep * frac;

        const drawArcSet = (sweep, alpha) => {
          for (let lane = 0; lane < 5; lane += 1) {
            const r = 22 + lane * 6.2;
            ctx.strokeStyle = alpha < 1 ? "rgba(140, 168, 172, 0.16)" : laneColors[lane];
            ctx.lineWidth = 4.5;
            ctx.beginPath();
            if (piece.pieceType === "digital_curve") {
              const facets = Math.max(2, Math.round(8 * (Math.abs(sweep) / Math.PI)));
              for (let f = 0; f <= facets; f += 1) {
                const a = startAng + (sweep * f) / facets;
                // Offset startAng into upper semicircle (-PI..0)
                const screenA = dirSign > 0 ? (-Math.PI + (Math.abs(sweep) * f) / facets) : (0 - (Math.abs(sweep) * f) / facets);
                const px = cx + Math.cos(screenA) * r;
                const py = cy + Math.sin(screenA) * r;
                if (f === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
              }
            } else {
              const steps = 24;
              for (let s = 0; s <= steps; s += 1) {
                const screenA = dirSign > 0
                  ? (-Math.PI + (Math.abs(sweep) * s) / steps)
                  : (0 - (Math.abs(sweep) * s) / steps);
                const px = cx + Math.cos(screenA) * r;
                const py = cy + Math.sin(screenA) * r;
                if (s === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
              }
            }
            ctx.stroke();
          }
        };

        if (frac < 0.99) drawArcSet(fullSweep, 0.2);
        drawArcSet(activeSweep, 1);

        const degText = Math.round(180 * frac) + "° " + (piece.dir === "left" ? "左弯" : "右弯");
        ctx.fillStyle = meta.badgeColor;
        ctx.font = "600 11px monospace";
        ctx.textAlign = "center";
        ctx.fillText(degText, cx, height - 15);
      }

      // RIGHT PANEL: Cross-Section Tilt Gauge
      const rcx = splitX + (width - splitX) * 0.5;
      const baseLineY = height * 0.78;
      ctx.font = "500 10px sans-serif";
      ctx.fillStyle = "#8aa5a7";
      ctx.textAlign = "left";
      ctx.fillText("横截面倾角", splitX + 10, 8);

      ctx.strokeStyle = "rgba(198, 221, 221, 0.28)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(splitX + 14, baseLineY);
      ctx.lineTo(width - 14, baseLineY);
      ctx.stroke();

      const bankRad = ((meta.bankDeg || 0) * Math.PI) / 180;
      const barLen = Math.min(68, (width - splitX) - 30);
      const xStart = rcx - (barLen * Math.cos(bankRad)) * 0.5;
      const yStart = baseLineY;
      const dx = Math.cos(bankRad) * (barLen / 5);
      const dy = -Math.sin(bankRad) * (barLen / 5);

      for (let lane = 0; lane < 5; lane += 1) {
        ctx.strokeStyle = laneColors[lane];
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(xStart + dx * lane, yStart + dy * lane);
        ctx.lineTo(xStart + dx * (lane + 1), yStart + dy * (lane + 1));
        ctx.stroke();
      }

      ctx.fillStyle = meta.badgeColor;
      ctx.font = "600 11px monospace";
      ctx.textAlign = "center";
      ctx.fillText(meta.bankDeg > 0 ? ("内倾 " + meta.bankDeg + "° · 高" + meta.peakHeightMm + "mm") : "水平 0°", rcx, height - 15);
      return;
    }

    // FULL-WIDTH PANEL: Side-Elevation Longitudinal Profile
    ctx.font = "500 10px sans-serif";
    ctx.fillStyle = "#8aa5a7";
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText("侧面纵剖图 · 行驶方向 →", 10, 8);

    const padL = 20;
    const padR = 20;
    const baseY = height * 0.76;
    const usableW = width - padL - padR;
    const scaleY = (height * 0.48) / Math.max(90, meta.peakHeightMm || 60);

    // Datum line
    ctx.strokeStyle = "rgba(198, 221, 221, 0.24)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padL - 6, baseY);
    ctx.lineTo(width - padR + 6, baseY);
    ctx.stroke();

    const startBaseMm = (piece.pieceType === "saddle_down_9" || piece.pieceType === "saddle_down_11")
      ? Math.abs(meta.netDeltaMm)
      : 0;

    const evalY = (u, fFactor) => {
      const p = Core.samplePieceLocalProfile(piece.pieceType, u, fFactor, startBaseMm, false, false);
      const mm = startBaseMm + p.addHeightMm;
      return baseY - mm * scaleY;
    };

    // Ghosted 1/1 silhouette if fractional
    if (frac < 0.99) {
      ctx.strokeStyle = "rgba(145, 175, 178, 0.28)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let s = 0; s <= 40; s += 1) {
        const u = s / 40;
        const px = padL + usableW * u;
        const py = evalY(u, 1.0);
        if (s === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }

    // Active shaded profile body
    const activeW = usableW * frac;
    ctx.fillStyle = "rgba(115, 217, 208, 0.15)";
    ctx.beginPath();
    ctx.moveTo(padL, baseY);
    for (let s = 0; s <= 40; s += 1) {
      const u = s / 40;
      const px = padL + activeW * u;
      const py = evalY(u, frac);
      ctx.lineTo(px, py);
    }
    ctx.lineTo(padL + activeW, baseY);
    ctx.closePath();
    ctx.fill();

    // Active profile top rail
    ctx.strokeStyle = meta.badgeColor || "#73d9d0";
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let s = 0; s <= 40; s += 1) {
      const u = s / 40;
      const px = padL + activeW * u;
      const py = evalY(u, frac);
      if (s === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.stroke();

    // Spec badge bottom-right
    const actualLenMm = Math.round(meta.baseLengthMm * frac);
    const heightTag = meta.peakHeightMm > 0
      ? (meta.netDeltaMm !== 0
          ? ((meta.netDeltaMm > 0 ? "抬升 +" : "下降 ") + Math.round(meta.netDeltaMm * frac) + "mm")
          : ("峰高 " + meta.peakHeightMm + "mm"))
      : "水平 0mm";
    ctx.font = "600 11px monospace";
    ctx.fillStyle = "#d7ebe4";
    ctx.textAlign = "right";
    ctx.fillText("长 " + actualLenMm + "mm · " + heightTag, width - 10, 10);
  }

  return {
    CAMERA_PRESETS,
    clampCamera,
    createCamera,
    createProjector,
    renderPieceSchematic,
    renderTrack3D,
    shadeHexColor,
  };
});
