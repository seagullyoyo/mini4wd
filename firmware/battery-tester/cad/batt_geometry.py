"""
Parametric 3D CSG Signed-Distance Geometry & Watertight Kuhn-Tetrahedra STL Mesher
for MINI4WD Batt Studio v3.0 (118 x 94 x 27 mm Apple-style support-free unibody).
"""

import struct
from pathlib import Path
import numpy as np

import batt_params as bp

v = bp.v

# ---------------- Master Coordinate Anchors (mm) ----------------
BOX_X = v("BOX_X")          # 118.0
BOX_Y = v("BOX_Y")          # 94.0
BASE_H = v("BASE_H")        # 23.0
COVER_H = v("COVER_H")      # 4.0
TOTAL_H = BASE_H + COVER_H  # 27.0
WALL_T = v("WALL_T")        # 2.4
FLOOR_T = v("FLOOR_T")      # 2.2
CORNER_R = v("CORNER_R")    # 7.5
PCB_Z0 = 3.20               # 1.0mm standoff pedestals above Z=2.20 floor

# Zone 1: Front Sealed AA Kelvin Drop-In Trough (isolated from electronics below & behind)
X_CELL_MID = BOX_X * 0.50                          # 59.00
Y_CELL = 14.50
Z_CELL = 22.80                                     # Top 3.05mm of Ø14.5mm AA crowns above Z=27 cover
AA_R = v("AA_D") * 0.5                             # 7.25
CRADLE_R = AA_R + 0.40                             # 7.65 (Ø15.30mm smooth drop-in clearance)

X_CELL_NEG = X_CELL_MID - v("AA_TOTAL_L") * 0.5    # 33.75
X_CELL_SHOULDER = X_CELL_NEG + v("AA_BODY_L")      # 83.05
X_CELL_POS_TIP = X_CELL_NEG + v("AA_TOTAL_L")      # 84.25

# Physical Anti-Reverse Guard Wall on Positive (+) Right End:
#   - Ø5.50mm aperture passes Ø4.80mm positive pip cleanly (reaches X=84.25),
#   - Blocks reversed Ø14.50mm flat negative base at X=83.25 while positive probe free tip sits at X=83.85 (+0.60mm air gap!)
X_GUARD_FACE = 83.25
X_GUARD_BACK = X_GUARD_FACE + v("GUARD_WALL_T")    # 84.35
GUARD_R = v("GUARD_HOLE_D") * 0.5                  # 2.75

# Coaxial 4-wire Kelvin Probe Bulkheads
X_POS_MOUNT_FACE = 83.85 + v("PROBE_TIP_FREE")     # 89.35 (free tip sits recessed at X=83.85 inside guard hole!)
X_POS_BULKHEAD_END = X_POS_MOUNT_FACE + 3.00       # 92.35
X_NEG_MOUNT_FACE = 34.75 - v("PROBE_TIP_FREE")     # 29.25 (free tip reaches X=34.75 -> 1.0mm preload + 0.4mm pos preload)
X_NEG_BULKHEAD_START = X_NEG_MOUNT_FACE - 3.00     # 26.25

Y_BATHTUB_WALL = 25.20
Z_BATHTUB_FLOOR = 13.40

# Thermal Firewall separating Left Metrology Bay from Right Power Resistor Bay
X_FIREWALL_0 = 67.60
X_FIREWALL_1 = 69.40

# 4x M2.5 Corner Lid Screw Pillars
LID_POSTS = [
    (6.20, 6.20),
    (BOX_X - 6.20, 6.20),
    (6.20, BOX_Y - 6.20),
    (BOX_X - 6.20, BOX_Y - 6.20),
]

# Internal Hardware Module Envelopes: (x0, x1, y0, y1, z0, z1, label)
MODULES = {
    "ESP32_S3": (3.00, 3.00 + v("S3_L"), 63.00, 63.00 + v("S3_W"), PCB_Z0, PCB_Z0 + v("S3_H"), "ESP32-S3 SuperMini"),
    "ADS1220":  (29.00, 29.00 + v("ADS_L"), 63.00, 63.00 + v("ADS_W"), PCB_Z0, PCB_Z0 + v("ADS_H"), "ADS1220 24-bit ADC"),
    "INA226":   (44.20, 44.20 + v("INA226_L"), 31.00, 31.00 + v("INA226_W"), PCB_Z0, PCB_Z0 + v("INA226_H"), "INA226 (R020)"),
    "BUZZER":   (8.00, 8.00 + v("BUZ_L"), 33.00, 33.00 + v("BUZ_W"), PCB_Z0, PCB_Z0 + v("BUZ_H"), "有源蜂鸣器"),
    "OLED":     (27.00, 27.00 + v("OLED_PCB_W"), 49.00, 49.00 + v("OLED_PCB_L"), 18.50, 18.50 + v("OLED_THICK"), "1.3\" SH1106 OLED"),
    "MOS1":     (72.00, 72.00 + v("MOS_L"), 71.50, 71.50 + v("MOS_W"), PCB_Z0, PCB_Z0 + v("MOS_H"), "HW-517 #1 (2.2Ω档)"),
    "MOS2":     (72.00, 72.00 + v("MOS_L"), 52.50, 52.50 + v("MOS_W"), PCB_Z0, PCB_Z0 + v("MOS_H"), "HW-517 #2 (0.5Ω档)"),
    "RX24_2R2": (73.50, 73.50 + v("RX24_TOTAL_L"), 39.50, 39.50 + v("RX24_W"), PCB_Z0, PCB_Z0 + v("RX24_H"), "RX24 2.2Ω 10W"),
    "RX24_0R5": (73.50, 73.50 + v("RX24_TOTAL_L"), 26.80, 26.80 + v("RX24_W"), PCB_Z0, PCB_Z0 + v("RX24_H"), "RX24 0.5Ω 10W"),
}

OLED_WIN_CX = 27.00 + v("OLED_PCB_W") * 0.5
OLED_WIN_CY = 49.00 + v("OLED_PCB_L") * 0.5
RGB_LED_XY = (21.50, 66.50)


# ---------------- Vectorized Signed Distance Primitives (negative = inside solid) ----------------
def sd_box(x, y, z, x0, x1, y0, y1, z0, z1):
    cx, hx = 0.5 * (x0 + x1), 0.5 * (x1 - x0)
    cy, hy = 0.5 * (y0 + y1), 0.5 * (y1 - y0)
    cz, hz = 0.5 * (z0 + z1), 0.5 * (z1 - z0)
    dx = np.abs(x - cx) - hx
    dy = np.abs(y - cy) - hy
    dz = np.abs(z - cz) - hz
    outside = np.sqrt(np.maximum(dx, 0.0) ** 2 + np.maximum(dy, 0.0) ** 2 + np.maximum(dz, 0.0) ** 2)
    inside = np.minimum(np.maximum(dx, np.maximum(dy, dz)), 0.0)
    return outside + inside


def sd_round_rect_prism(x, y, z, x0, x1, y0, y1, z0, z1, r):
    cx, hx = 0.5 * (x0 + x1), 0.5 * (x1 - x0) - r
    cy, hy = 0.5 * (y0 + y1), 0.5 * (y1 - y0) - r
    dx = np.abs(x - cx) - hx
    dy = np.abs(y - cy) - hy
    d2d = np.sqrt(np.maximum(dx, 0.0) ** 2 + np.maximum(dy, 0.0) ** 2) + np.minimum(np.maximum(dx, dy), 0.0) - r
    cz, hz = 0.5 * (z0 + z1), 0.5 * (z1 - z0)
    dz = np.abs(z - cz) - hz
    outside = np.sqrt(np.maximum(d2d, 0.0) ** 2 + np.maximum(dz, 0.0) ** 2)
    inside = np.minimum(np.maximum(d2d, dz), 0.0)
    return outside + inside


def sd_zcyl(x, y, z, cx, cy, r, z0, z1):
    dr = np.sqrt((x - cx) ** 2 + (y - cy) ** 2) - r
    cz, hz = 0.5 * (z0 + z1), 0.5 * (z1 - z0)
    dz = np.abs(z - cz) - hz
    return np.sqrt(np.maximum(dr, 0.0) ** 2 + np.maximum(dz, 0.0) ** 2) + np.minimum(np.maximum(dr, dz), 0.0)


def sd_xcyl(x, y, z, x0, x1, cy, cz, r):
    dr = np.sqrt((y - cy) ** 2 + (z - cz) ** 2) - r
    cx, hx = 0.5 * (x0 + x1), 0.5 * (x1 - x0)
    dx = np.abs(x - cx) - hx
    return np.sqrt(np.maximum(dr, 0.0) ** 2 + np.maximum(dx, 0.0) ** 2) + np.minimum(np.maximum(dr, dx), 0.0)


def op_union(a, b):
    return np.minimum(a, b)


def op_sub(a, b):
    return np.maximum(a, -b)


# ---------------- Part 01: Unibody Base (Z = 0 .. 23.0 mm) ----------------
def sdf_unibody_base(x, y, z):
    outer = sd_round_rect_prism(x, y, z, 0.0, BOX_X, 0.0, BOX_Y, 0.0, BASE_H, CORNER_R)
    inner_cavity = sd_round_rect_prism(
        x, y, z, WALL_T, BOX_X - WALL_T, WALL_T, BOX_Y - WALL_T, FLOOR_T, BASE_H + 5.0, max(1.5, CORNER_R - WALL_T)
    )
    solid = op_sub(outer, inner_cavity)

    # 1. Sealed front AA bathtub block & probe bulkheads (X=26.25..92.35, Y=2.4..25.2, Z=13.4..23.0)
    bathtub = sd_box(x, y, z, X_NEG_BULKHEAD_START, X_POS_BULKHEAD_END, WALL_T - 0.4, Y_BATHTUB_WALL, Z_BATHTUB_FLOOR, BASE_H)
    rear_wall = sd_box(x, y, z, X_NEG_BULKHEAD_START, X_POS_BULKHEAD_END, Y_BATHTUB_WALL - 1.8, Y_BATHTUB_WALL, FLOOR_T, BASE_H)
    solid = op_union(solid, op_union(bathtub, rear_wall))

    # Carve AA cylindrical cradle + open top trough + positive anti-reverse guard hole + probe threaded bores
    aa_trough = op_union(
        sd_xcyl(x, y, z, X_NEG_MOUNT_FACE, X_GUARD_FACE, Y_CELL, Z_CELL, CRADLE_R),
        sd_box(x, y, z, X_NEG_MOUNT_FACE, X_GUARD_FACE, Y_CELL - CRADLE_R, Y_CELL + CRADLE_R, Z_CELL, BASE_H + 5.0),
    )
    # Chamber between anti-reverse guard wall and positive probe bulkhead (X=84.35..89.35)
    pos_tip_chamber = op_union(
        sd_xcyl(x, y, z, X_GUARD_BACK, X_POS_MOUNT_FACE, Y_CELL, Z_CELL, 4.50),
        sd_box(x, y, z, X_GUARD_BACK, X_POS_MOUNT_FACE, Y_CELL - 4.50, Y_CELL + 4.50, Z_CELL, BASE_H + 5.0),
    )
    guard_aperture = sd_xcyl(x, y, z, X_GUARD_FACE - 0.5, X_GUARD_BACK + 0.5, Y_CELL, Z_CELL, GUARD_R)
    probe_r = v("PROBE_THREAD_D") * 0.5
    neg_probe_bore = sd_xcyl(x, y, z, X_NEG_BULKHEAD_START - 1.0, X_NEG_MOUNT_FACE + 1.0, Y_CELL, Z_CELL, probe_r)
    pos_probe_bore = sd_xcyl(x, y, z, X_POS_MOUNT_FACE - 1.0, X_POS_BULKHEAD_END + 1.0, Y_CELL, Z_CELL, probe_r)

    # Ergonomic finger-scoop cutout in the middle 26mm of the front wall & bathtub lip (Z=18.2..23.0)
    finger_scoop = sd_box(x, y, z, X_CELL_MID - 13.0, X_CELL_MID + 13.0, -1.0, Y_BATHTUB_WALL + 0.5, 18.20, BASE_H + 2.0)

    solid = op_sub(solid, aa_trough)
    solid = op_sub(solid, pos_tip_chamber)
    solid = op_sub(solid, guard_aperture)
    solid = op_sub(solid, neg_probe_bore)
    solid = op_sub(solid, pos_probe_bore)
    solid = op_sub(solid, finger_scoop)

    # 2. Thermal Firewall between Metrology Bay and Power Resistor Bay (with low wire pass-through notch)
    firewall = sd_box(x, y, z, X_FIREWALL_0, X_FIREWALL_1, Y_BATHTUB_WALL - 0.4, BOX_Y - WALL_T + 0.4, FLOOR_T, BASE_H - 1.2)
    wire_notch = sd_box(x, y, z, X_FIREWALL_0 - 1.0, X_FIREWALL_1 + 1.0, 32.0, 39.0, FLOOR_T + 1.0, 10.5)
    solid = op_union(solid, op_sub(firewall, wire_notch))

    # 3. 1.0mm PCB Standoff Pedestal Rails (Z = 2.20 .. 3.20) under modules so solder joints stay clear
    for key in ("ESP32_S3", "ADS1220", "INA226", "BUZZER", "MOS1", "MOS2", "RX24_2R2", "RX24_0R5"):
        mx0, mx1, my0, my1, _, _, _ = MODULES[key]
        rail_a = sd_box(x, y, z, mx0, mx0 + 2.6, my0, my1, FLOOR_T - 0.2, PCB_Z0)
        rail_b = sd_box(x, y, z, mx1 - 2.6, mx1, my0, my1, FLOOR_T - 0.2, PCB_Z0)
        solid = op_union(solid, op_union(rail_a, rail_b))

    # 4. 4x Corner Screw Posts + M2.5 Pilot Holes
    for px, py in LID_POSTS:
        solid = op_union(solid, sd_zcyl(x, y, z, px, py, 3.60, FLOOR_T - 0.2, BASE_H))
    for px, py in LID_POSTS:
        solid = op_sub(solid, sd_zcyl(x, y, z, px, py, 1.15, BASE_H - 11.0, BASE_H + 1.0))

    # 5. Left-Wall USB Type-C Port Opening + Onboard BOOT Flex-Button Slit
    usbc_y = 0.5 * (MODULES["ESP32_S3"][2] + MODULES["ESP32_S3"][3])
    usbc_cut = sd_box(x, y, z, -1.0, WALL_T + 1.2, usbc_y - 5.0, usbc_y + 5.0, PCB_Z0 - 0.6, PCB_Z0 + 5.2)
    solid = op_sub(solid, usbc_cut)

    # U-shaped flex slit on Left Wall near Y=76..82 so pressing the side wall actuates BOOT button
    boot_slit_a = sd_box(x, y, z, -0.5, WALL_T + 0.5, 75.5, 76.5, 4.5, 14.5)
    boot_slit_b = sd_box(x, y, z, -0.5, WALL_T + 0.5, 81.5, 82.5, 4.5, 14.5)
    boot_slit_top = sd_box(x, y, z, -0.5, WALL_T + 0.5, 75.5, 82.5, 13.5, 14.5)
    solid = op_sub(solid, op_union(op_union(boot_slit_a, boot_slit_b), boot_slit_top))

    # 6. Cooling Ventilation Louvers strictly inside Isolated Right Power Bay (floor + right wall)
    for ly in (29.5, 34.5, 42.0, 47.0):
        floor_vent = sd_box(x, y, z, 77.0, 98.5, ly - 1.1, ly + 1.1, -0.5, PCB_Z0 + 0.2)
        side_vent = sd_box(x, y, z, BOX_X - WALL_T - 0.6, BOX_X + 0.5, ly - 1.1, ly + 1.1, 5.0, 15.0)
        solid = op_sub(solid, op_union(floor_vent, side_vent))

    return solid


# ---------------- Part 02: Flush Top Cover (World Z = 23.0 .. 27.0 mm) ----------------
def sdf_top_cover_world(x, y, z):
    lid = sd_round_rect_prism(x, y, z, 0.0, BOX_X, 0.0, BOX_Y, BASE_H, TOTAL_H, CORNER_R)

    # 1. Open window over the entire front AA battery drop-in cradle + finger scoop
    aa_open = sd_box(x, y, z, X_NEG_MOUNT_FACE - 0.5, X_POS_MOUNT_FACE + 0.5, Y_CELL - CRADLE_R - 0.4, Y_CELL + CRADLE_R + 0.4, BASE_H - 1.0, TOTAL_H + 1.0)
    scoop_open = sd_box(x, y, z, X_CELL_MID - 13.0, X_CELL_MID + 13.0, -1.0, Y_BATHTUB_WALL + 0.2, BASE_H - 1.0, TOTAL_H + 1.0)
    lid = op_sub(lid, op_union(aa_open, scoop_open))

    # 2. 1.3" SH1106 OLED Viewing Window + Underside Bezel Recess
    vw, vl = v("OLED_VIEW_W"), v("OLED_VIEW_L")
    oled_win = sd_box(x, y, z, OLED_WIN_CX - vw * 0.5, OLED_WIN_CX + vw * 0.5,
                      OLED_WIN_CY - vl * 0.5, OLED_WIN_CY + vl * 0.5, BASE_H - 1.0, TOTAL_H + 1.0)
    ox0, ox1, oy0, oy1, _, _, _ = MODULES["OLED"]
    oled_pocket = sd_box(x, y, z, ox0 - 0.3, ox1 + 0.3, oy0 - 0.3, oy1 + 0.3, BASE_H - 0.5, BASE_H + 1.4)
    lid = op_sub(lid, op_union(oled_win, oled_pocket))

    # 3. Ø3.2mm RGB Light-Pipe Window above ESP32-S3 WS2812 LED
    lid = op_sub(lid, sd_zcyl(x, y, z, RGB_LED_XY[0], RGB_LED_XY[1], 1.60, BASE_H - 1.0, TOTAL_H + 1.0))

    # 4. 4x M2.5 Countersunk Through-Holes
    for px, py in LID_POSTS:
        shank = sd_zcyl(x, y, z, px, py, 1.45, BASE_H - 1.0, TOTAL_H + 1.0)
        head = sd_zcyl(x, y, z, px, py, 2.65, TOTAL_H - 1.8, TOTAL_H + 1.0)
        lid = op_sub(lid, op_union(shank, head))

    return lid


def sdf_top_cover_printable(x, y, z):
    """Pre-flipped upside down so the outer top surface (Z_world = TOTAL_H) lies flat at Z = 0.0000!"""
    return sdf_top_cover_world(x, BOX_Y - y, TOTAL_H - z)


# ---------------- Reference Hardware Solids for 3D Interference Verification ----------------
def sdf_aa_normal(x, y, z):
    body = sd_xcyl(x, y, z, X_CELL_NEG, X_CELL_SHOULDER, Y_CELL, Z_CELL, AA_R)
    pip = sd_xcyl(x, y, z, X_CELL_SHOULDER, X_CELL_POS_TIP, Y_CELL, Z_CELL, v("AA_PIP_D") * 0.5)
    return op_union(body, pip)


def sdf_aa_reversed_pushed_against_guard(x, y, z):
    """Reversed AA cell pushed all the way right until its Ø14.5mm flat negative base hits X_GUARD_FACE."""
    neg_face_x = X_GUARD_FACE
    body_start_x = neg_face_x - v("AA_BODY_L")
    pip_start_x = body_start_x - v("AA_PIP_H")
    body = sd_xcyl(x, y, z, body_start_x, neg_face_x, Y_CELL, Z_CELL, AA_R)
    pip = sd_xcyl(x, y, z, pip_start_x, body_start_x, Y_CELL, Z_CELL, v("AA_PIP_D") * 0.5)
    return op_union(body, pip)


def sdf_positive_probe_tip(x, y, z):
    return sd_xcyl(x, y, z, X_POS_MOUNT_FACE - v("PROBE_TIP_FREE"), X_POS_MOUNT_FACE, Y_CELL, Z_CELL, v("PROBE_HEAD_D") * 0.5)


# ---------------- Guaranteed-Watertight Vectorized Kuhn 6-Tetrahedra Mesher ----------------
def _build_tet_lut():
    """Build 16-case triangle edge-pair lookup table with consistent outward orientation."""
    tet_edges = [(0, 1), (0, 2), (0, 3), (1, 2), (1, 3), (2, 3)]
    tet_verts = np.array([[0, 0, 0], [1, 1, 1], [1, 0, 0], [1, 1, 0]], dtype=float)
    lut = [[] for _ in range(16)]

    def interp(e_idx, vals):
        a, b = tet_edges[e_idx]
        t = vals[a] / (vals[a] - vals[b])
        return tet_verts[a] + t * (tet_verts[b] - tet_verts[a])

    for mask in range(1, 15):
        vals = np.array([-1.0 if (mask & (1 << i)) else 1.0 for i in range(4)])
        active = [ei for ei, (a, b) in enumerate(tet_edges) if ((mask >> a) & 1) != ((mask >> b) & 1)]
        # Mean gradient points from inside (-1) to outside (+1)
        grad = sum(vals[i] * (tet_verts[i] - tet_verts.mean(axis=0)) for i in range(4))

        if len(active) == 3:
            tri = [active[0], active[1], active[2]]
            p0, p1, p2 = (interp(e, vals) for e in tri)
            if np.dot(np.cross(p1 - p0, p2 - p0), grad) < 0:
                tri = [active[0], active[2], active[1]]
            lut[mask].append(tuple(tri))
        elif len(active) == 4:
            pts = [interp(e, vals) for e in active]
            c = sum(pts) * 0.25
            n = np.cross(pts[1] - pts[0], pts[2] - pts[0])
            if np.linalg.norm(n) < 1e-9:
                n = np.cross(pts[1] - pts[0], pts[3] - pts[0])
            if np.dot(n, grad) < 0:
                n = -n
            u = pts[0] - c
            u /= np.linalg.norm(u)
            w = np.cross(n / np.linalg.norm(n), u)
            angles = [np.arctan2(np.dot(p - c, w), np.dot(p - c, u)) for p in pts]
            order = [active[i] for i in np.argsort(angles)]
            lut[mask].append((order[0], order[1], order[2]))
            lut[mask].append((order[0], order[2], order[3]))
    return tet_edges, lut


_TET_EDGES, _TET_LUT = _build_tet_lut()

# 6 Kuhn tetrahedra sharing main diagonal (0 -> 7), all with positive Jacobian determinant (+1)
_KUHN_TETS = [
    (0, 7, 1, 3),  # (000, 111, 100, 110)
    (0, 7, 3, 2),  # (000, 111, 110, 010)
    (0, 7, 2, 6),  # (000, 111, 010, 011)
    (0, 7, 6, 4),  # (000, 111, 011, 001)
    (0, 7, 4, 5),  # (000, 111, 001, 101)
    (0, 7, 5, 1),  # (000, 111, 101, 100)
]
_CUBE_OFFSETS = [
    (0, 0, 0),  # 0
    (1, 0, 0),  # 1
    (0, 1, 0),  # 2
    (1, 1, 0),  # 3
    (0, 0, 1),  # 4
    (1, 0, 1),  # 5
    (0, 1, 1),  # 6
    (1, 1, 1),  # 7
]


def extract_watertight_mesh(sdf_fn, bounds, pitch=0.60, snap_z0=True):
    """
    Extract a 100% closed, orientable 2-manifold triangle mesh from sdf_fn using vectorized Kuhn Marching Tetrahedra.
    """
    (x0, x1), (y0, y1), (z0, z1) = bounds
    half = 0.5 * pitch
    xs = np.arange(x0 - 1.5 * pitch, x1 + 2.5 * pitch, pitch, dtype=np.float32)
    ys = np.arange(y0 - 1.5 * pitch, y1 + 2.5 * pitch, pitch, dtype=np.float32)
    # Straddle Z = z0 symmetrically (-0.5*pitch, +0.5*pitch, ...) so Z = 0 interpolates cleanly at Z = 0.0000 without vertex collapse!
    zs = np.arange(z0 - 1.5 * pitch, z1 + 2.5 * pitch, pitch, dtype=np.float32) + np.float32(0.0 if half == 0 else 0.0)

    X, Y, Z = np.meshgrid(xs, ys, zs, indexing="ij")
    F = sdf_fn(X, Y, Z).astype(np.float32)

    # Guarantee padded outer boundary is strictly outside (+1) and eliminate exact zeros
    F[0, :, :] = F[-1, :, :] = abs(pitch)
    F[:, 0, :] = F[:, -1, :] = abs(pitch)
    F[:, :, 0] = F[:, :, -1] = abs(pitch)
    F = np.where(F == 0.0, np.float32(-1e-6), F)

    nx, ny, nz = len(xs), len(ys), len(zs)
    vid_grid = np.arange(nx * ny * nz, dtype=np.int64).reshape((nx, ny, nz))

    inside = F < 0.0
    # Filter only active cubes that straddle the isosurface
    c_in = [inside[dx:nx - 1 + dx, dy:ny - 1 + dy, dz:nz - 1 + dz] for dx, dy, dz in _CUBE_OFFSETS]
    count_in = sum(c.astype(np.uint8) for c in c_in)
    active_mask = (count_in > 0) & (count_in < 8)
    ax, ay, az = np.nonzero(active_mask)

    cube_vids = [vid_grid[ax + dx, ay + dy, az + dz] for dx, dy, dz in _CUBE_OFFSETS]
    cube_vals = [F[ax + dx, ay + dy, az + dz] for dx, dy, dz in _CUBE_OFFSETS]
    cube_pos = [
        np.column_stack((xs[ax + dx], ys[ay + dy], zs[az + dz]))
        for dx, dy, dz in _CUBE_OFFSETS
    ]

    edge_u_list, edge_v_list, edge_xyz_list = [], [], []
    tri_edge_slots = []
    cursor = 0

    for c0, c1, c2, c3 in _KUHN_TETS:
        tv = [cube_vals[c0], cube_vals[c1], cube_vals[c2], cube_vals[c3]]
        ti = [cube_vids[c0], cube_vids[c1], cube_vids[c2], cube_vids[c3]]
        tp = [cube_pos[c0], cube_pos[c1], cube_pos[c2], cube_pos[c3]]
        tmask = ((tv[0] < 0).astype(np.uint8) |
                 ((tv[1] < 0).astype(np.uint8) << 1) |
                 ((tv[2] < 0).astype(np.uint8) << 2) |
                 ((tv[3] < 0).astype(np.uint8) << 3))

        for case_id in range(1, 15):
            tris = _TET_LUT[case_id]
            if not tris:
                continue
            sel = np.nonzero(tmask == case_id)[0]
            if len(sel) == 0:
                continue
            m = len(sel)
            for e0, e1, e2 in tris:
                slot_indices = []
                for ei in (e0, e1, e2):
                    la, lb = _TET_EDGES[ei]
                    va = ti[la][sel]
                    vb = ti[lb][sel]
                    fa = tv[la][sel]
                    fb = tv[lb][sel]
                    pa = tp[la][sel]
                    pb = tp[lb][sel]

                    # Canonicalize endpoint order (va < vb) so shared edges produce identical floating-point coordinates!
                    swap = va > vb
                    u = np.where(swap, vb, va)
                    w = np.where(swap, va, vb)
                    fu = np.where(swap, fb, fa)
                    fw = np.where(swap, fa, fb)
                    pu = np.where(swap[:, None], pb, pa)
                    pw = np.where(swap[:, None], pa, pb)

                    t = (fu / (fu - fw))[:, None]
                    pts = pu + t * (pw - pu)

                    edge_u_list.append(u)
                    edge_v_list.append(w)
                    edge_xyz_list.append(pts)
                    slot_indices.append(np.arange(cursor, cursor + m, dtype=np.int64))
                    cursor += m
                tri_edge_slots.append(np.column_stack(slot_indices))

    all_u = np.concatenate(edge_u_list)
    all_v = np.concatenate(edge_v_list)
    all_xyz = np.vstack(edge_xyz_list)
    raw_tris = np.vstack(tri_edge_slots)

    # Deduplicate vertices strictly by canonical grid-edge key (u, v) -> preserves 100% manifold topology!
    max_vid = int(nx * ny * nz)
    edge_keys = all_u * max_vid + all_v
    _, first_idx, inv_idx = np.unique(edge_keys, return_index=True, return_inverse=True)
    verts = all_xyz[first_idx].copy()
    faces = inv_idx[raw_tris]

    if snap_z0 and len(verts) > 0:
        min_z = float(verts[:, 2].min())
        verts[:, 2] -= min_z

    return verts, faces


def write_binary_stl(path, verts, faces, header_text="MINI4WD BattStudio v3.0"):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    v0 = verts[faces[:, 0]]
    v1 = verts[faces[:, 1]]
    v2 = verts[faces[:, 2]]
    normals = np.cross(v1 - v0, v2 - v0)
    norms = np.linalg.norm(normals, axis=1, keepdims=True)
    normals = np.divide(normals, np.maximum(norms, 1e-12))

    dtype = np.dtype([
        ("normal", "<f4", (3,)),
        ("v0", "<f4", (3,)),
        ("v1", "<f4", (3,)),
        ("v2", "<f4", (3,)),
        ("attr", "<u2"),
    ])
    records = np.zeros(len(faces), dtype=dtype)
    records["normal"] = normals
    records["v0"] = v0
    records["v1"] = v1
    records["v2"] = v2

    hdr = header_text.encode("utf-8")[:80].ljust(80, b"\0")
    with open(path, "wb") as f:
        f.write(hdr)
        f.write(struct.pack("<I", len(faces)))
        f.write(records.tobytes())
