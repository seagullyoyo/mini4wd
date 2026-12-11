#!/usr/bin/env python3
"""
Zero-Dependency Bambu Lab FDM Design-for-Additive-Manufacturing (DfAM) STL Verification Gate.

Runs on pure Python 3 standard library (/usr/bin/python3 — zero pip/uv packages required!),
so it works offline inside any sandboxed workspace across macOS, Linux, and Windows.

Subcommands:
  1. audit      — Inspects a single .stl or directory of .stl files for:
                    * Watertight 2-manifold half-edge closure & single-shell count (shells == 1)
                    * Exact build-plate placement (z_min == 0.0) & tip-over aspect stability
                    * Mid-air floating islands via monotonic +Z reachability flood-fill from Z=0
                    * Z=0 shallow flat pocket bridge traps (drooping 2nd..6th-layer ceilings over PEI)
                    * Unsupported steep overhangs & wide flat bridges (> max_overhang_deg & > max_bridge_mm)
  2. clearance  — Pairwise 3D collision volume check across positioned assembly STL meshes
                  (pure-stdlib ray-cast parity inside AABB intersection).

Writes structured JSON output to --output and prints concise status lines to stdout.
Exits with code 1 if any FAIL blocker is detected.
"""

from __future__ import annotations

import argparse
from collections import defaultdict, deque
import heapq
import json
import math
from pathlib import Path
import random
import struct
import sys
from typing import Any


class PureMesh:
    """Fast pure-stdlib indexed triangle mesh with half-edge topology & geometry metrics."""

    def __init__(self, vertices: list[tuple[float, float, float]], faces: list[tuple[int, int, int]]) -> None:
        self.vertices = vertices
        self.faces = faces
        n_f = len(faces)
        self.normals: list[tuple[float, float, float]] = [(0.0, 0.0, 1.0)] * n_f
        self.areas: list[float] = [0.0] * n_f
        self.centroids: list[tuple[float, float, float]] = [(0.0, 0.0, 0.0)] * n_f
        self.volume_mm3: float = 0.0

        vol6 = 0.0
        verts = vertices
        for idx, (i0, i1, i2) in enumerate(faces):
            x0, y0, z0 = verts[i0]
            x1, y1, z1 = verts[i1]
            x2, y2, z2 = verts[i2]

            ux, uy, uz = x1 - x0, y1 - y0, z1 - z0
            vx, vy, vz = x2 - x0, y2 - y0, z2 - z0
            nx = uy * vz - uz * vy
            ny = uz * vx - ux * vz
            nz = ux * vy - uy * vx
            nlen = math.sqrt(nx * nx + ny * ny + nz * nz)
            if nlen > 1e-12:
                self.normals[idx] = (nx / nlen, ny / nlen, nz / nlen)
                self.areas[idx] = 0.5 * nlen
            self.centroids[idx] = ((x0 + x1 + x2) / 3.0, (y0 + y1 + y2) / 3.0, (z0 + z1 + z2) / 3.0)
            vol6 += x0 * (y1 * z2 - z1 * y2) - y0 * (x1 * z2 - z1 * x2) + z0 * (x1 * y2 - y1 * x2)

        self.volume_mm3 = abs(vol6) / 6.0

    @classmethod
    def from_stl(cls, path: Path) -> "PureMesh":
        raw = path.read_bytes()
        raw_tris: list[tuple[tuple[float, float, float], tuple[float, float, float], tuple[float, float, float]]] = []

        is_binary = False
        if len(raw) >= 84:
            (n_tris,) = struct.unpack_from("<I", raw, 80)
            if 84 + n_tris * 50 == len(raw):
                is_binary = True
                for rec in struct.iter_unpack("<12fH", memoryview(raw)[84:]):
                    v0 = (rec[3], rec[4], rec[5])
                    v1 = (rec[6], rec[7], rec[8])
                    v2 = (rec[9], rec[10], rec[11])
                    raw_tris.append((v0, v1, v2))

        if not is_binary:
            txt = raw.decode("utf-8", errors="ignore")
            cur: list[tuple[float, float, float]] = []
            for line in txt.splitlines():
                s = line.strip()
                if s.startswith("vertex "):
                    parts = s.split()
                    if len(parts) >= 4:
                        cur.append((float(parts[1]), float(parts[2]), float(parts[3])))
                        if len(cur) == 3:
                            raw_tris.append((cur[0], cur[1], cur[2]))
                            cur = []

        vert_map: dict[tuple[int, int, int], int] = {}
        vertices: list[tuple[float, float, float]] = []
        faces: list[tuple[int, int, int]] = []

        def vid(pt: tuple[float, float, float]) -> int:
            key = (round(pt[0] * 10000), round(pt[1] * 10000), round(pt[2] * 10000))
            got = vert_map.get(key)
            if got is None:
                got = len(vertices)
                vert_map[key] = got
                vertices.append(pt)
            return got

        for p0, p1, p2 in raw_tris:
            a, b, c = vid(p0), vid(p1), vid(p2)
            if a != b and b != c and a != c:
                faces.append((a, b, c))

        return cls(vertices, faces)

    def bounds(self) -> tuple[tuple[float, float, float], tuple[float, float, float]]:
        if not self.vertices:
            return (0.0, 0.0, 0.0), (0.0, 0.0, 0.0)
        xs = [v[0] for v in self.vertices]
        ys = [v[1] for v in self.vertices]
        zs = [v[2] for v in self.vertices]
        return (min(xs), min(ys), min(zs)), (max(xs), max(ys), max(zs))

    def topology_and_adjacency(self) -> tuple[bool, int, list[list[int]], list[list[int]]]:
        """Return (is_watertight, shell_count, vertex_adj, face_adj)."""
        n_v = len(self.vertices)
        n_f = len(self.faces)
        v_adj_sets: list[set[int]] = [set() for _ in range(n_v)]
        half_edges: dict[tuple[int, int], int] = defaultdict(int)
        undirected_to_faces: dict[tuple[int, int], list[int]] = defaultdict(list)

        for fi, (a, b, c) in enumerate(self.faces):
            for u, w in ((a, b), (b, c), (c, a)):
                half_edges[(u, w)] += 1
                v_adj_sets[u].add(w)
                v_adj_sets[w].add(u)
                ek = (u, w) if u < w else (w, u)
                undirected_to_faces[ek].append(fi)

        watertight = n_f > 0 and all(
            cnt == half_edges.get((w, u), 0) for (u, w), cnt in half_edges.items()
        )

        f_adj: list[list[int]] = [[] for _ in range(n_f)]
        for shared in undirected_to_faces.values():
            if len(shared) >= 2:
                for i in range(len(shared)):
                    for j in range(i + 1, len(shared)):
                        f1, f2 = shared[i], shared[j]
                        f_adj[f1].append(f2)
                        f_adj[f2].append(f1)

        seen = [False] * n_f
        shells = 0
        for f0 in range(n_f):
            if seen[f0]:
                continue
            shells += 1
            q = deque([f0])
            seen[f0] = True
            while q:
                cur = q.popleft()
                for nb in f_adj[cur]:
                    if not seen[nb]:
                        seen[nb] = True
                        q.append(nb)

        v_adj = [list(s) for s in v_adj_sets]
        return watertight, shells, v_adj, f_adj

    def contains_point(self, px: float, py: float, pz: float) -> bool:
        """ +Z ray-triangle intersection parity test (perturbed ray avoids edge degeneracies)."""
        qx = px + 1.37e-5
        qy = py + 2.91e-5
        hits = 0
        verts = self.vertices
        for i0, i1, i2 in self.faces:
            x0, y0, z0 = verts[i0]
            x1, y1, z1 = verts[i1]
            x2, y2, z2 = verts[i2]
            if max(z0, z1, z2) < pz:
                continue
            if min(x0, x1, x2) > qx or max(x0, x1, x2) < qx or min(y0, y1, y2) > qy or max(y0, y1, y2) < qy:
                continue
            denom = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2)
            if abs(denom) < 1e-12:
                continue
            w0 = ((y1 - y2) * (qx - x2) + (x2 - x1) * (qy - y2)) / denom
            if w0 < 0.0:
                continue
            w1 = ((y2 - y0) * (qx - x2) + (x0 - x2) * (qy - y2)) / denom
            if w1 < 0.0 or w0 + w1 > 1.0:
                continue
            w2 = 1.0 - w0 - w1
            z_hit = w0 * z0 + w1 * z1 + w2 * z2
            if z_hit > pz:
                hits += 1
        return (hits & 1) == 1


def _min_oriented_bbox_width_2d(pts_xy: list[tuple[float, float]]) -> tuple[float, float]:
    """Return (min_width, max_length) across 18 XY rotation angles (0..85 deg)."""
    if not pts_xy:
        return 0.0, 0.0
    min_w = float("inf")
    max_l = 0.0
    for step in range(18):
        th = math.radians(step * 5.0)
        c, s = math.cos(th), math.sin(th)
        u_min = v_min = float("inf")
        u_max = v_max = float("-inf")
        for x, y in pts_xy:
            u = x * c + y * s
            v = -x * s + y * c
            if u < u_min:
                u_min = u
            if u > u_max:
                u_max = u
            if v < v_min:
                v_min = v
            if v > v_max:
                v_max = v
        du, dv = u_max - u_min, v_max - v_min
        w, l = (du, dv) if du <= dv else (dv, du)
        if w < min_w:
            min_w = w
            max_l = l
    return round(min_w, 3), round(max_l, 3)


def _detect_floating_islands(
    mesh: PureMesh,
    v_adj: list[list[int]],
    z_min: float,
    layer_tol: float = 0.24,
) -> list[dict[str, Any]]:
    """
    Exact Morse-theory mid-air island detector:
    Finds every connected co-level Z-minimum plateau P at z_p > z_min + layer_tol (where all
    adjacent vertices outside P have strictly higher Z), then tests whether (probe_x, probe_y, z_p - 0.12)
    lies in empty air (!mesh.contains_point). Concave pocket/cup floors have solid plastic underneath
    (contains_point == True) and are ignored; true mid-air islands/stalactites/un-rotated hooks have
    empty air underneath (contains_point == False) and are flagged!
    """
    vertices = mesh.vertices
    n_v = len(vertices)
    if n_v == 0:
        return []

    # Map vertices to co-level Z buckets (0.02 mm resolution)
    zq = [round(v[2] * 50) for v in vertices]

    # Pre-index horizontal triangles & edges for accurate interior probe points on 2D/1D plateaus
    vert_to_faces: list[list[int]] = [[] for _ in range(n_v)]
    for fi, (a, b, c) in enumerate(mesh.faces):
        vert_to_faces[a].append(fi)
        vert_to_faces[b].append(fi)
        vert_to_faces[c].append(fi)

    visited = [False] * n_v
    islands: list[dict[str, Any]] = []

    for s in range(n_v):
        if visited[s]:
            continue
        q_level = zq[s]
        comp: list[int] = []
        q = deque([s])
        visited[s] = True
        is_local_min = True

        while q:
            cur = q.popleft()
            comp.append(cur)
            for nb in v_adj[cur]:
                if zq[nb] == q_level:
                    if not visited[nb]:
                        visited[nb] = True
                        q.append(nb)
                elif zq[nb] < q_level:
                    is_local_min = False

        if not is_local_min:
            continue

        z_p = sum(vertices[i][2] for i in comp) / len(comp)
        if z_p <= z_min + layer_tol:
            continue

        comp_set = set(comp)
        # Choose an interior probe point (x, y) on the plateau:
        #   1) Prefer centroid of largest horizontal triangle lying in comp_set;
        #   2) Else midpoint of an edge lying in comp_set;
        #   3) Else single vertex coordinate (0D tip/cone).
        best_tri_area = -1.0
        probe_xy: tuple[float, float] | None = None
        for v in comp:
            for fi in vert_to_faces[v]:
                a, b, c = mesh.faces[fi]
                if a in comp_set and b in comp_set and c in comp_set:
                    if mesh.areas[fi] > best_tri_area:
                        best_tri_area = mesh.areas[fi]
                        probe_xy = (mesh.centroids[fi][0], mesh.centroids[fi][1])
        if probe_xy is None:
            for v in comp:
                for nb in v_adj[v]:
                    if nb in comp_set and nb != v:
                        probe_xy = (0.5 * (vertices[v][0] + vertices[nb][0]), 0.5 * (vertices[v][1] + vertices[nb][1]))
                        break
                if probe_xy is not None:
                    break
        if probe_xy is None:
            probe_xy = (vertices[comp[0]][0], vertices[comp[0]][1])

        # Solid below -> upward-opening pocket/cup floor (safe!). Air below -> mid-air floating island!
        if mesh.contains_point(probe_xy[0], probe_xy[1], z_p - 0.12):
            continue

        xs = [vertices[i][0] for i in comp]
        ys = [vertices[i][1] for i in comp]
        span_xy = (max(xs) - min(xs), max(ys) - min(ys))
        islands.append({
            "plateau_vertices": len(comp),
            "start_z_mm": round(z_p - z_min, 3),
            "probe_xyz_mm": [round(probe_xy[0], 2), round(probe_xy[1], 2), round(z_p, 2)],
            "plateau_span_xy_mm": [round(span_xy[0], 2), round(span_xy[1], 2)],
        })
    return islands


def _cluster_selected_faces(f_adj: list[list[int]], selected_mask: list[bool]) -> list[list[int]]:
    seen = [False] * len(selected_mask)
    clusters: list[list[int]] = []
    for f0, active in enumerate(selected_mask):
        if not active or seen[f0]:
            continue
        comp: list[int] = []
        q = deque([f0])
        seen[f0] = True
        while q:
            cur = q.popleft()
            comp.append(cur)
            for nb in f_adj[cur]:
                if selected_mask[nb] and not seen[nb]:
                    seen[nb] = True
                    q.append(nb)
        clusters.append(comp)
    return clusters


def audit_single_stl(
    stl_path: Path,
    max_overhang_deg: float,
    max_bridge_mm: float,
    min_bed_area_mm2: float,
) -> dict[str, Any]:
    mesh = PureMesh.from_stl(stl_path)
    (mnx, mny, mnz), (mxx, mxy, mxz) = mesh.bounds()
    dims = (mxx - mnx, mxy - mny, mxz - mnz)
    z_min = mnz

    watertight, shells, v_adj, f_adj = mesh.topology_and_adjacency()
    issues: list[dict[str, Any]] = []
    warnings: list[dict[str, Any]] = []

    if not watertight:
        issues.append({
            "code": "NON_WATERTIGHT",
            "message": "Mesh is not watertight (contains open boundary cracks or unmatched half-edges).",
        })
    if shells != 1:
        issues.append({
            "code": "MULTI_SHELL_OR_VOID",
            "shells": shells,
            "message": f"Expected 1 solid shell, found {shells} (check trapped internal boolean voids or un-separated assembly parts).",
        })

    if abs(z_min) > 0.03:
        issues.append({
            "code": "NOT_ON_BUILD_PLATE_Z0",
            "z_min_mm": round(z_min, 4),
            "message": f"Part min.Z is {z_min:.3f} mm instead of 0.000 mm (apply orient_flat_for_bambu before exporting).",
        })

    bed_area = sum(
        mesh.areas[i]
        for i in range(len(mesh.faces))
        if mesh.centroids[i][2] <= z_min + 0.06 and mesh.normals[i][2] < -0.90
    )
    min_xy = max(min(dims[0], dims[1]), 1e-6)
    aspect_ratio = dims[2] / min_xy

    if bed_area < min_bed_area_mm2:
        issues.append({
            "code": "INSUFFICIENT_BED_ADHESION",
            "bed_area_mm2": round(bed_area, 2),
            "required_mm2": min_bed_area_mm2,
            "message": f"Flat Z=0 bed contact area is only {bed_area:.2f} mm2 (< {min_bed_area_mm2:.1f} mm2).",
        })
    if aspect_ratio > 3.8:
        warnings.append({
            "code": "TALL_SLENDER_ASPECT",
            "height_to_base_ratio": round(aspect_ratio, 2),
            "message": f"Height/base ratio is {aspect_ratio:.2f} (> 3.8); add brim/mouse-ears or lay part flat.",
        })

    islands = _detect_floating_islands(mesh, v_adj, z_min=z_min)
    if islands:
        issues.append({
            "code": "FLOATING_ISLAND_MID_AIR",
            "count": len(islands),
            "islands": islands[:8],
            "message": f"Detected {len(islands)} mid-air floating island(s) starting above Z=0 with zero support below!",
        })

    # Z=0 shallow pocket flat-bridge trap (0.18 .. 1.60 mm above bed)
    low_bridge_mask = [
        (z_min + 0.18 < mesh.centroids[i][2] <= z_min + 1.60) and (mesh.normals[i][2] < -0.94)
        for i in range(len(mesh.faces))
    ]
    for comp in _cluster_selected_faces(f_adj, low_bridge_mask):
        c_area = sum(mesh.areas[f] for f in comp)
        if c_area < 20.0:
            continue
        v_ids = {v for f in comp for v in mesh.faces[f]}
        pts_xy = [(mesh.vertices[v][0], mesh.vertices[v][1]) for v in v_ids]
        min_w, max_l = _min_oriented_bbox_width_2d(pts_xy)
        if min_w > 4.5:
            z_avg = sum(mesh.centroids[f][2] for f in comp) / len(comp) - z_min
            issues.append({
                "code": "Z0_SHALLOW_POCKET_BRIDGE_TRAP",
                "z_above_bed_mm": round(z_avg, 2),
                "area_mm2": round(c_area, 2),
                "bridge_span_mm": min_w,
                "message": (
                    f"Flat downward ceiling {z_avg:.2f} mm above Z=0 spans {min_w:.1f}x{max_l:.1f} mm "
                    "(droops/strings over bare PEI; replace with 45-deg V-groove bullseye ring or conical chamfer)."
                ),
            })

    # Steep overhangs & wide flat bridges above Z=0 (normal_z < -sin(max_overhang_deg))
    nz_limit = -math.sin(math.radians(max_overhang_deg)) - 1e-3
    steep_mask = [
        (mesh.centroids[i][2] > z_min + 0.20) and (mesh.normals[i][2] < nz_limit)
        for i in range(len(mesh.faces))
    ]
    overhang_clusters_info: list[dict[str, Any]] = []
    for comp in _cluster_selected_faces(f_adj, steep_mask):
        c_area = sum(mesh.areas[f] for f in comp)
        if c_area < 6.0:
            continue
        v_ids = {v for f in comp for v in mesh.faces[f]}
        pts_xy = [(mesh.vertices[v][0], mesh.vertices[v][1]) for v in v_ids]
        min_w, max_l = _min_oriented_bbox_width_2d(pts_xy)
        mean_nz = sum(mesh.normals[f][2] for f in comp) / len(comp)
        mean_deg = round(math.degrees(math.asin(min(1.0, max(0.0, -mean_nz)))), 1)
        z_avg = round(sum(mesh.centroids[f][2] for f in comp) / len(comp) - z_min, 2)

        entry = {
            "z_mm": z_avg,
            "angle_from_vertical_deg": mean_deg,
            "area_mm2": round(c_area, 2),
            "narrow_bridge_span_mm": min_w,
            "long_span_mm": max_l,
        }
        overhang_clusters_info.append(entry)

        if min_w > max_bridge_mm:
            issues.append({
                "code": "UNSUPPORTED_WIDE_OVERHANG_OR_BRIDGE",
                **entry,
                "message": (
                    f"Overhang/ceiling at Z={z_avg:.2f} mm ({mean_deg:.1f} deg from vertical) has unsupported span "
                    f"{min_w:.2f} mm > {max_bridge_mm:.1f} mm limit (convert to 45-deg gable/corbel/teardrop or flip part)."
                ),
            })
        elif min_w > max_bridge_mm * 0.70 and mean_deg > 65.0:
            warnings.append({
                "code": "MODERATE_BRIDGE_SPAN",
                **entry,
                "message": f"Horizontal bridge span {min_w:.2f} mm at Z={z_avg:.2f} mm relies on part cooling fan.",
            })

    status = "PASS" if not issues else "FAIL"
    return {
        "file": stl_path.name,
        "path": str(stl_path.resolve()),
        "status": status,
        "dimensions_xyz_mm": [round(dims[0], 2), round(dims[1], 2), round(dims[2], 2)],
        "volume_cm3": round(mesh.volume_mm3 / 1000.0, 3),
        "watertight": watertight,
        "shells": shells,
        "z_min_mm": round(z_min, 4),
        "bed_contact_area_mm2": round(bed_area, 2),
        "height_to_base_ratio": round(aspect_ratio, 2),
        "floating_islands": len(islands),
        "steep_overhang_clusters": overhang_clusters_info,
        "issues": issues,
        "warnings": warnings,
    }


def cmd_audit(args: argparse.Namespace) -> int:
    target = Path(args.input)
    if not target.exists():
        print(f"Error: input path not found: {target}", file=sys.stderr)
        return 1

    stl_files = sorted(target.glob("*.stl")) if target.is_dir() else [target]
    if not stl_files:
        print(f"Error: no .stl files found in {target}", file=sys.stderr)
        return 1

    results = [
        audit_single_stl(
            p,
            max_overhang_deg=args.max_overhang_deg,
            max_bridge_mm=args.max_bridge_mm,
            min_bed_area_mm2=args.min_bed_area_mm2,
        )
        for p in stl_files
    ]
    failed = [r for r in results if r["status"] == "FAIL"]

    report = {
        "summary": {
            "total_files": len(results),
            "passed": len(results) - len(failed),
            "failed": len(failed),
            "max_overhang_deg": args.max_overhang_deg,
            "max_bridge_mm": args.max_bridge_mm,
            "overall_status": "PASS" if not failed else "FAIL",
        },
        "parts": results,
    }

    out_path = Path(args.output)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with out_path.open("w", encoding="utf-8") as fh:
        json.dump(report, fh, indent=2, ensure_ascii=False)

    for r in results:
        tag = "[PASS]" if r["status"] == "PASS" else "[FAIL]"
        print(
            f"{tag} {r['file']:<38} dims={r['dimensions_xyz_mm']} "
            f"shells={r['shells']} bed={r['bed_contact_area_mm2']:.0f}mm2 "
            f"islands={r['floating_islands']} issues={len(r['issues'])}"
        )
        for iss in r["issues"]:
            print(f"       -> {iss['code']}: {iss['message']}")

    print(f"Report written to: {out_path.resolve()} ({report['summary']['passed']}/{report['summary']['total_files']} passed)")
    return 0 if not failed else 1


def cmd_clearance(args: argparse.Namespace) -> int:
    paths = [Path(p) for p in args.inputs]
    for p in paths:
        if not p.exists():
            print(f"Error: mesh file not found: {p}", file=sys.stderr)
            return 1

    meshes = [(p.name, PureMesh.from_stl(p)) for p in paths]
    bounds = [m.bounds() for _, m in meshes]
    pairs: list[dict[str, Any]] = []
    collisions = 0
    rng = random.Random(42)

    for i in range(len(meshes)):
        name_a, ma = meshes[i]
        mn_a, mx_a = bounds[i]
        for j in range(i + 1, len(meshes)):
            name_b, mb = meshes[j]
            mn_b, mx_b = bounds[j]
            lo = (max(mn_a[0], mn_b[0]), max(mn_a[1], mn_b[1]), max(mn_a[2], mn_b[2]))
            hi = (min(mx_a[0], mx_b[0]), min(mx_a[1], mx_b[1]), min(mx_a[2], mx_b[2]))
            if hi[0] <= lo[0] or hi[1] <= lo[1] or hi[2] <= lo[2]:
                ov_vol = 0.0
            else:
                box_vol = (hi[0] - lo[0]) * (hi[1] - lo[1]) * (hi[2] - lo[2])
                n_samples = args.samples
                both = 0
                for _ in range(n_samples):
                    px = rng.uniform(lo[0], hi[0])
                    py = rng.uniform(lo[1], hi[1])
                    pz = rng.uniform(lo[2], hi[2])
                    if ma.contains_point(px, py, pz) and mb.contains_point(px, py, pz):
                        both += 1
                ov_vol = box_vol * (both / n_samples)

            ok = ov_vol <= args.max_overlap_mm3
            if not ok:
                collisions += 1
            pairs.append({
                "part_a": name_a,
                "part_b": name_b,
                "overlap_mm3": round(ov_vol, 4),
                "status": "PASS" if ok else "FAIL",
            })
            print(f"{'[PASS]' if ok else '[FAIL]'} {name_a} vs {name_b}: overlap={ov_vol:.4f} mm3")

    report = {
        "summary": {
            "pairs_checked": len(pairs),
            "collisions": collisions,
            "max_overlap_mm3": args.max_overlap_mm3,
            "overall_status": "PASS" if collisions == 0 else "FAIL",
        },
        "pairs": pairs,
    }
    out_path = Path(args.output)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with out_path.open("w", encoding="utf-8") as fh:
        json.dump(report, fh, indent=2, ensure_ascii=False)

    print(f"Clearance report written to: {out_path.resolve()}")
    return 0 if collisions == 0 else 1


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Zero-dependency Bambu Lab FDM DfAM STL layer-physics & clearance verification gate."
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_audit = sub.add_parser("audit", help="Audit STL file or directory for support-free Bambu FDM printability.")
    p_audit.add_argument("--input", required=True, help="Path to a .stl file or directory of .stl files.")
    p_audit.add_argument("--max-overhang-deg", type=float, default=48.0, help="Max self-supporting overhang angle from vertical (deg).")
    p_audit.add_argument("--max-bridge-mm", type=float, default=10.0, help="Max allowable unsupported bridge/overhang narrow span (mm).")
    p_audit.add_argument("--min-bed-area-mm2", type=float, default=15.0, help="Minimum flat Z=0 build-plate contact area (mm^2).")
    p_audit.add_argument("--output", required=True, help="Output JSON report file path.")

    p_clr = sub.add_parser("clearance", help="Check pairwise 3D overlap volumes across positioned STL meshes.")
    p_clr.add_argument("--inputs", nargs="+", required=True, help="Two or more positioned .stl files.")
    p_clr.add_argument("--max-overlap-mm3", type=float, default=0.05, help="Max tolerated overlap volume (mm^3).")
    p_clr.add_argument("--samples", type=int, default=1500, help="Monte-Carlo sample count inside AABB overlap.")
    p_clr.add_argument("--output", required=True, help="Output JSON report file path.")

    return parser


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()
    if args.command == "audit":
        return cmd_audit(args)
    if args.command == "clearance":
        return cmd_clearance(args)
    return 1


if __name__ == "__main__":
    sys.exit(main())
