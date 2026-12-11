"""
R7 Final ("Dyno Studio R7 — Modular Zero-Reprint Edition")
Complete Modular Fault-Isolated DFM/DFA 3D-Printable Geometry (build123d / OpenCascade).

Key Engineering Architecture (100% Caliper-Verified, 0 Remaining Guesses):
  1. Expanded 146.0 x 138.0 x 39.0 mm Base Box (Part 01A — fits Bambu A1 mini 180x180 with 34x42 mm margin):
     - Accommodates the true 70.0 x 80.0 mm ESP32-S3 Green Screw-Terminal Breakout on 4.20 mm pin-relief corner pads
       (clearing 3.00 mm pins by 1.20 mm) with dedicated 7.00 mm LEFT and 6.20 mm RIGHT open wire-entry gutters!
     - 4.40 mm center SMD pedestals under both HW-517 Dual-MOS boards (clearing 3.30 mm pins by 1.10 mm).
     - 1-round + 1-oval tolerance standoffs on INA226 (5.20 mm tall) & LSM6DS3 (4.40 mm tall).
     - 25.80 x 46.50 mm vented thermal bay for the 20.70 x 33.70 mm 10W 1-Ohm Gold Resistor.
     - 54.50 x 31.80 mm rear-left chamber for the 40.0 x 25.2 x 14.5 mm Purple 3-Phase Rectifier + dual teardrop M8 Banana ports.
  2. Reuses User's Already-Printed Blue R5 Triangular V-Rail Slider (Part 02) & White Floating 8T Sockets (Part 06):
     - Left 45-deg V-groove + dual click-detent notches are molded into 01A as the fixed coaxial datum;
     - Right 45-deg V-groove is a separate 5g Slotted Adjustable V-Rail Gib Bar (Part 02B, locked by 2x M3x16 flat pan-head
       screws with relieved lower slope so tightening seats the slider downward + leftward with zero coaxial Z drift!).
     - Wide 33.37 mm open top bay (when 02B is out) AND open Y=43.80 front mouth (when 01B is off) support BOTH
       100% vertical top-drop left-hook installation AND horizontal front-drawer slide-in!
  3. Modular Front-Left Motor Cradle (Part 01B, 22g) + Narrow 6.8mm Positive-Lock Flex-Snap Clamp Pair (04A Std / 04B Tight, 2g):
     - Seats on 01A's chamfered coaxial tongue with 3x M3x8 flush counterbored screws (accessible even with lid 03 closed!).
     - 12.40 mm front U-slot clears PRO 9.95x8.90x2.40 mm red endbell collar; Ø8.20 mm rear U-slot clears Ø6.10x1.75 mm metal boss.
     - Correct debossed polarity markers: LEFT [-] / RIGHT [+] (red endbell facing user, copper tabs down).
     - 8.50 mm horizontal bridged lock bar gives 04A/04B a dead-flat 0-deg anti-pop latch + integral top leaf-spring preload.
  4. Desktop-Solderable Kelvin Contact Block (Part 07, 3g) with Solid Firewall & Silicone Spring Booster Grooves:
     - 9.50 mm wide x 3.60 mm deep center trench clears PRO motor's 8.40 x 1.70 mm white translucent plastic block.
     - 3.00 mm beryllium copper strips centered at X_AXIS ± 6.30 mm land 100% on the ±4.20..±7.85 mm yellow brass tabs,
       backed by Ø2.70 mm grooves accepting a 3 mm snippet of 18AWG silicone insulation as a non-fatiguing spring core.
     - Right (+) solders at FRONT pad -> exits front lane to INA226; Left (-) solders at REAR pad -> exits rear lane behind
       a solid 0.80 mm PETG firewall straight to MOS #1 (zero wire crossover, center M2.5x5 screw 100% uncovered!).
  5. Slotted TCRT5000 Focus Bracket (Part 08, 5g) + Ø18.0 mm Flanged Optical Cap (Part 05):
     - Hand-load TCRT5000 (31.30 x 14.20 mm, 3.50 mm backside pins, 4.60 mm Blue 3362 pot, 5.00 mm 90-deg DuPont) outside box;
       zero thin walls (< 3.8 mm), 100% open air around all solder pins and 3362 pot, wire-straddling bottom archway,
       and parallel X-guide rails + 1x M3x16 flat pan-head screw for ±1.65 mm optical focus tuning.
"""

import math

from build123d import (
    Box,
    Compound,
    Cone,
    Cylinder,
    Polygon,
    Pos,
    RectangleRounded,
    Rot,
    extrude,
)

import dyno_params as dp

v = dp.v

# ============================================================================
# Global R7 Coordinates (146.0 x 138.0 x 39.0 mm — fits Bambu A1 mini 180x180!)
# ============================================================================
CASE_X0 = 0.0
STAGE_X_DIV = 38.20         # Step boundary of Modular Front-Left Motor Cradle (01B)
CASE_X1 = 146.0             # Expanded width giving ESP32 70x80 board >6.2mm wire gutters on BOTH sides!
CASE_Y0 = 0.0               # Front face (closest to user)
STAGE_Y_TUNNEL = 43.80      # Y where shrouded 2030 V-rail load tunnel begins
CASE_Y1 = 138.0             # Depth giving 80mm ESP32 + front/rear wire bend generous room
CORNER_R = 8.0

Z_BOT = -9.00               # Flat build-plate bottom of Part 01A
Z_FLOOR = -6.20             # Enclosed electronics floor (2.80 mm solid bottom)
Z_CANYON = -1.20            # Open-top motor wire canyon floor (7.80 mm solid bottom)
Z_08_SEAT = 1.60            # Flat landing deck for Part 08 TCRT5000 Focus Bracket (10.60 mm solid base)
Z_01B_SEAT = 3.16           # Flat coaxial platform flush with Z_TUNNEL_FLOOR so Way-B front slide is dead flat!
Z_TUNNEL_FLOOR = 3.16       # Flat datum floor for reused R5 Blue V-Rail Slider (SLIDER_Z_BOT = 3.20)
Z_DECK = 11.50              # Front-Left Open Stage deck height on Part 01B
Z_AXIS = 16.00              # Coaxial shaft centerline (100% unchanged from R5 -> reuses 02 & 06!)
Z_LID_SEAT = 27.40          # Recessed ledge for 2.55 mm seamless unified top cover (Part 03)
Z_BOX_TOP = 30.00           # Monolithic top deck (total height = 39.00 mm)

X_AXIS = 20.50              # Coaxial shaft X centerline (100% unchanged from R5 -> reuses 02 & 06!)
WALL_OUT = 3.00
STROKE = 8.00               # Click-detent slider travel: LOAD (-Y) <-> UNLOADED (+Y)
BULK_T = 3.00
STOP_WALL_T = 2.25

CRADLE_CLR_X = 0.37         # 20.72 mm cradle width for 20.10~20.35 mm PRO motor can
CRADLE_CLR_Y = 0.35         # 25.55 mm cradle length for 25.20 mm PRO motor can
SADDLE_2030_CLR = 0.20      # Matches user's already-printed R5 Blue V-Rail Slider (20.20 mm saddle)

# Flanged Ø18.0 Optical Cap (Part 05) — shifts TCRT5000 PCB to X = 42.35 mm (>2.0 mm clear of hinge ears!)
OPT_D = 18.00
OPT_R = OPT_D / 2.0
OPT_FLANGE_D = 19.20
OPT_FLANGE_T = 1.05
CAP_CAVITY = 4.30
CAP_L = 5.60
CAP_CL_MAIN = 0.05
CAP_CL_VARIANTS = (0.02, 0.05, 0.08)
TCRT_TARGET_GAP = 3.00

# Floating 8T Load Socket (Part 06 — identical to user's 3 white sockets -> 100% directly reusable!)
SOCK_D = 12.00
SOCK_BORE_DEPTH = 6.40
SOCK_WEB = 0.90
SOCK_CAVITY = 5.70
SOCK_L = SOCK_BORE_DEPTH + SOCK_WEB + SOCK_CAVITY  # 13.00 mm
SOCK_CL_MAIN = 0.24
SOCK_CL_VARIANTS = (0.18, 0.24, 0.30)

# ============================================================================
# Coaxial Y Chain (100% compatible with user's R5 02 Slider & 06 Socket!)
# ============================================================================
Y_MOTOR_REDBELL = 16.00
Y_FRONT_STOP0 = Y_MOTOR_REDBELL - STOP_WALL_T                         # 13.75 mm
Y_REAR_SHAFT_TIP = Y_MOTOR_REDBELL - v("SHAFT_R")                     # 7.80 mm
Y_OPT_PINION_0 = Y_REAR_SHAFT_TIP                                     # 7.80 mm
Y_OPT_PINION_1 = Y_REAR_SHAFT_TIP + v("PINION_L")                     # 12.47 mm
Y_CAP_START = Y_OPT_PINION_0 - (CAP_L - CAP_CAVITY) - 0.25            # 6.25 mm
Y_CAP_END = Y_CAP_START + CAP_L                                       # 11.85 mm (1.75 mm clear of 13.60 red collar!)
Y_OPT = Y_CAP_START + OPT_FLANGE_T + (CAP_L - OPT_FLANGE_T) / 2.0     # 9.575 mm

Y_MOTOR_METAL = Y_MOTOR_REDBELL + v("CAN_L")                          # 41.20 mm
Y_CRADLE_REAR = Y_MOTOR_METAL + CRADLE_CLR_Y                          # 41.55 mm
Y_REAR_STOP1 = Y_CRADLE_REAR + STOP_WALL_T                            # 43.80 mm

Y_LOAD_PINION_TIP = Y_MOTOR_METAL + v("SHAFT_F") - v("PINION_OVERHANG")  # 49.20 mm
Y_LOAD_PINION_0 = Y_LOAD_PINION_TIP - v("PINION_L")                   # 44.53 mm

Y_SOCK_START_LOAD = Y_LOAD_PINION_TIP - 4.70                          # 44.50 mm (0.70 mm clear of 43.80 wall!)
Y_SOCK_CAV_BOT_LOAD = Y_SOCK_START_LOAD + SOCK_CAVITY                 # 50.20 mm (1.00 mm clear of 49.20 tip!)
Y_SOCK_END_LOAD = Y_SOCK_START_LOAD + SOCK_L                          # 57.50 mm
Y_SOCK_START_UNL = Y_SOCK_START_LOAD + STROKE                         # 52.50 mm
Y_SOCK_END_UNL = Y_SOCK_END_LOAD + STROKE                             # 65.50 mm

Y_SLIDER_LOAD_0 = Y_SOCK_END_LOAD + 0.80                              # 58.30 mm
Y_SLIDER_LEN = BULK_T + v("M2030_L")                                  # 33.00 mm
Y_SLIDER_UNL_0 = Y_SLIDER_LOAD_0 + STROKE                             # 66.30 mm
Y_SLIDER_STOP_REAR = Y_SLIDER_UNL_0 + Y_SLIDER_LEN                    # 99.30 mm
Y_TUNNEL_REAR = Y_SLIDER_STOP_REAR + 1.20                             # 100.50 mm (+1.20 mm rear margin!)

# Motor cradle & Part 07 Drop-In Contact Cartridge coordinates
CRADLE_W = v("CAN_D_MAX") + CRADLE_CLR_X                              # 20.72 mm
Z_MOTOR_BOT = Z_AXIS - v("CAN_FLAT") / 2.0                            # 8.40 mm
Z_MOTOR_TOP = Z_AXIS + v("CAN_FLAT") / 2.0                            # 23.60 mm
Z_WHITE_BLOCK_BOT = Z_MOTOR_TOP - v("CAN_H_WITH_TABS")                # 6.70 mm (1.70 mm below Z_MOTOR_BOT!)
STRIP_X_OFFSET = 6.30       # Centers 3.0mm copper strips at ±6.30 -> [±4.80..±7.80] on [±4.20..±7.85] brass tabs!

CANYON_Y0 = 15.05           # 10.90 mm wide 100% open-top canyon (Y = 15.05 .. 25.95)
CANYON_Y1 = 25.95
CB_X0 = 11.65               # Part 07 X span (11.65 .. 36.20)
CB_X1 = 36.20
CB_SCREW_X = 33.60          # M2.5x5 lock screw on 2.00 mm ear (2.95 mm thread bite into 01A!)
CB_SCREW_Y = 20.55

# Part 01B Modular Motor Cradle mounting screws (3x M3x8 flush countersunk — 100% accessible even with lid closed!)
CRADLE_01B_SCREWS = [
    (6.50, 8.50, 5.00),     # (x, y, z_head_top) — front-left low deck
    (28.50, 4.00, 5.00),    # front-right nose (clear of Ø19.2 cap Y>=6.25 & TCRT head X>=32.50!)
    (20.50, 38.95, 6.70),   # center-rear behind 04 clamp band (1.70 mm recessed below Z_MOTOR_BOT = 8.40!)
]

# Part 08 Slotted TCRT5000 Focus Bracket coordinates (nominal 3.00 mm focal gap, ±1.65 mm X-slot)
X_TCRT_HEAD_FACE = X_AXIS + OPT_R + TCRT_TARGET_GAP                   # 32.50 mm
X_TCRT_PCB_FACE = X_TCRT_HEAD_FACE + v("TCRT_DROP")                   # 42.35 mm
BRACKET_08_SCREW = (51.50, 10.20)                                     # 1x M3x16 flat pan-head screw
BRACKET_08_SLOT_DX = 1.65                                             # ±1.65 mm continuous focus tuning

# Part 04 Narrow 6.80 mm Positive-Lock Flex-Snap Clamp (04A Standard & 04B Tight +0.40 mm)
Y_BRIDGE = 32.80
BRIDGE_W = 6.80             # Spans Y = 29.40 .. 36.20 mm inside 28.95 .. 36.65 mm hinge ear gap
X_HINGE = 33.85             # r=2.95 -> X = 30.90 .. 36.80 (outside 30.86 motor drop & 2.05 mm clear of TCRT pins!)
Z_HINGE = 25.40
Z_LATCH_CEIL = 6.60         # Flat 0-deg horizontal bridged lock bar ceiling on 01B (cannot self-eject!)

# Reused R5 Triangular V-Rail Slider (Part 02) & Part 02B Adjustable Right V-Rail Gib Bar
SLIDER_W = 26.00            # Exact R5 slider body width (X = 7.50 .. 33.50; V-tips at 5.20 & 35.80 = 30.60 mm!)
SLIDER_Z_BOT = 3.20
X_TUN_L = 7.28              # Fixed left tunnel datum wall
X_TUN_R_BAY = 40.65         # Open right bay wall (40.65 - 7.28 = 33.37 mm > 30.60 mm V-slider vertical drop!)
GIB_02B_SCREWS_Y = (55.00, 89.00)
GIB_02B_SCREW_X = 37.35     # 2x M3x16 flat pan-head screws (head Ø6.0 -> X=34.35..40.35, clear of 33.50 slider!)
GIB_02B_SLOT_DX = 0.70

PILL_XC = 11.00
PILL_W = 6.60
PILL_L = 13.60
PILL_Y_LOCAL0 = 9.70

# Right-Bay Caliper-Verified Module Coordinates
ESP_X0, ESP_X1 = 66.80, 136.80      # 70.00 mm wide (left gutter 7.00 mm to MOS#2, right gutter 6.20 mm to wall!)
ESP_Y0, ESP_Y1 = 54.00, 134.00      # 80.00 mm long (Dual USB-C right at rear window!)
MOS2_X0, MOS2_X1 = 42.10, 59.10     # 17.00 x 34.00 mm vertical
MOS2_Y0, MOS2_Y1 = 57.50, 91.50
MOS1_X0, MOS1_X1 = 74.50, 108.50    # 34.00 x 17.00 mm horizontal
MOS1_Y0, MOS1_Y1 = 30.00, 47.00
INA_PCB_X0, INA_YC = 63.00, 15.15   # 19.30 x 21.30 mm PCB, 35.0 mm wire span X = 61.80..96.80
INA_SCREW_X = 66.00
LSM_XC, LSM_YC = 61.50, 38.50       # 13.00 x 18.00 mm PCB (X = 55.00..68.00, Y = 29.50..47.50)
LSM_SCREW_X = 58.50                 # Screws on left side, straight header pins on right side X = 65.8..67.6
BANANA_X_POS, BANANA_X_NEG = 16.00, 36.00
BANANA_Z = 20.00

# Unified Top Cover M3x8 screw posts (4x Ø8.2 mm solid posts — 100% clear of 02B, PCBs & wire gutters!)
LID_POSTS = [
    (49.50, 50.20),                 # Front-left of cover (clear of 02B X<=40.65, TCRT Y<=45, LSM X>=55, MOS2 Y>=56.4)
    (58.00, 130.50),                # Rear-center (between Rectifier X<=45.5 & ESP32 X>=65.8)
    (107.00, 8.00),                 # Front-right (between INA226 DuPont X<=96.8 & 10W Resistor divider X>=115.8)
    (138.50, 47.80),                # Mid-right (between 10W Resistor Y<=42.5 & ESP32 cradle Y>=52.4)
]


def layout_checks():
    out = []
    out.append((CASE_X1 <= 178.0 and CASE_Y1 <= 178.0,
                f"01A base {CASE_X1:.1f}x{CASE_Y1:.1f} mm fits Bambu A1 mini 180x180 bed"))
    out.append((Y_SOCK_START_LOAD - Y_REAR_STOP1 >= 0.65,
                f"01B rear motor stop wall clears 06 socket mouth by {Y_SOCK_START_LOAD - Y_REAR_STOP1:.2f} mm"))
    engaged = Y_LOAD_PINION_TIP - Y_SOCK_START_LOAD
    out.append((engaged >= v("PINION_L") - 0.05,
                f"load 8T pinion engaged {engaged:.2f} mm in LOAD (pinion {v('PINION_L'):.2f} mm)"))
    bot_gap = Y_SOCK_CAV_BOT_LOAD - Y_LOAD_PINION_TIP
    out.append((bot_gap >= 0.80,
                f"load pinion clears socket bottom by {bot_gap:.2f} mm (zero axial bearing thrust)"))
    unl_gap = Y_SOCK_START_UNL - Y_LOAD_PINION_TIP
    out.append((unl_gap >= 3.00,
                f"load pinion clears socket mouth by {unl_gap:.2f} mm in UNLOADED"))
    cap_red_clear = (Y_MOTOR_REDBELL - v("RED_COLLAR_L")) - Y_CAP_END
    out.append((cap_red_clear >= 1.50,
                f"flanged Ø{OPT_D:.1f} optical cap clears 2.40mm red collar by {cap_red_clear:.2f} mm"))
    tcrt_pin_air_nom = (X_TCRT_PCB_FACE - v("TCRT_PIN_BACK")) - (X_HINGE + 2.95)
    tcrt_pin_air_min = (X_TCRT_PCB_FACE - BRACKET_08_SLOT_DX - v("TCRT_PIN_BACK")) - (X_HINGE + 2.95)
    out.append((tcrt_pin_air_nom >= 2.00 and tcrt_pin_air_min >= 0.35,
                f"TCRT 3.5mm pins clear hinge ear by {tcrt_pin_air_nom:.2f}mm nominal ({tcrt_pin_air_min:.2f}mm at max inward slide)"))
    esp_left_gutter = ESP_X0 - (MOS2_X1 + 0.80)
    esp_right_gutter = (CASE_X1 - WALL_OUT) - ESP_X1
    out.append((esp_left_gutter >= 6.00 and esp_right_gutter >= 6.00,
                f"ESP32 70x80 screw-terminal wire gutters: left={esp_left_gutter:.2f}mm, right={esp_right_gutter:.2f}mm"))
    vslider_drop_margin = (X_TUN_R_BAY - X_TUN_L) - (SLIDER_W - 0.20 + 4.80)
    out.append((vslider_drop_margin >= 1.50,
                f"Reused 30.60mm V-rail slider top-drop bay clearance = +{vslider_drop_margin:.2f} mm (with 02B out)"))
    strip_in = STRIP_X_OFFSET - 1.50
    strip_out = STRIP_X_OFFSET + 1.50
    out.append((strip_in >= v("TAB_WHITE_BLOCK_W") / 2 + 0.55 and strip_out <= v("TAB_SPAN_OUTER") / 2,
                f"3.0mm copper strip [{strip_in:.2f}..{strip_out:.2f}] sits 100% on brass tab [4.20..7.85]"))
    return out


# ============================================================================
# Solid helpers
# ============================================================================
def box(x0, x1, y0, y1, z0, z1):
    return Pos((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2) * Box(x1 - x0, y1 - y0, z1 - z0)


def rbox_z(x0, x1, y0, y1, z0, z1, r):
    return extrude(
        Pos((x0 + x1) / 2, (y0 + y1) / 2, z0) * RectangleRounded(x1 - x0, y1 - y0, r),
        amount=z1 - z0,
    )


def xcyl(d, x0, x1, y=0.0, z=Z_AXIS):
    return Pos((x0 + x1) / 2, y, z) * Rot(0, 90, 0) * Cylinder(d / 2, x1 - x0)


def ycyl(d, y0, y1, x=X_AXIS, z=Z_AXIS):
    return Pos(x, (y0 + y1) / 2, z) * Rot(90, 0, 0) * Cylinder(d / 2, y1 - y0)


def zcyl(d, z0, z1, x=0.0, y=0.0):
    return Pos(x, y, (z0 + z1) / 2) * Cylinder(d / 2, z1 - z0)


def zslot_x(d, xc, dx, z0, z1, y=0.0):
    """Vertical slot elongated along X by ±dx (total width = 2*dx + d)."""
    return (
        zcyl(d, z0, z1, xc - dx, y)
        + zcyl(d, z0, z1, xc + dx, y)
        + box(xc - dx, xc + dx, y - d / 2, y + d / 2, z0, z1)
    )


def zslot_y(d, yc, dy, z0, z1, x=0.0):
    """Vertical slot elongated along Y by ±dy (for 1-round + 1-oval PCB tolerance standoffs!)."""
    return (
        zcyl(d, z0, z1, x, yc - dy)
        + zcyl(d, z0, z1, x, yc + dy)
        + box(x - d / 2, x + d / 2, yc - dy, yc + dy, z0, z1)
    )


def single(shape):
    solids = shape.solids()
    if len(solids) != 1:
        raise RuntimeError(f"expected 1 watertight solid, got {len(solids)}")
    return solids[0]


def extrude_xz_along_y(pts_xz, y0, y1):
    prism = extrude(Polygon(*pts_xz, align=None), amount=y1 - y0, dir=(0, 0, 1))
    return Pos(0, y1, 0) * Rot(90, 0, 0) * prism


def extrude_yz_along_x(pts_yz, x0, x1):
    """Extrude a (Y, Z) polygon from x0 to x1 along +X: maps (Y, Z, ext) -> (x0 + ext, Y, Z)."""
    prism = extrude(Polygon(*pts_yz, align=None), amount=x1 - x0, dir=(0, 0, 1))
    return Pos(x0, 0, 0) * Rot(0, 0, 90) * Rot(90, 0, 0) * prism


def v_rail_y(y0, y1, xc, hw_base, tip_out, z_mid):
    """Exact R5 symmetric 45-deg triangular V-rail profile matching user's printed blue Part 02 slider."""
    pts = [
        (xc - hw_base, z_mid - tip_out),
        (xc - hw_base - tip_out, z_mid),
        (xc - hw_base, z_mid + tip_out),
        (xc + hw_base, z_mid + tip_out),
        (xc + hw_base + tip_out, z_mid),
        (xc + hw_base, z_mid - tip_out),
    ]
    return extrude_xz_along_y(pts, y0, y1)


def teardrop_ycyl(d, y0, y1, x, z):
    """Support-free horizontal hole with 45-deg top teardrop crown so FDM bridge sag never shrinks bore."""
    r = d / 2.0
    s45 = r * math.sqrt(0.5)
    crown = extrude_xz_along_y(
        [(x - s45, z + s45), (x + s45, z + s45), (x, z + r * math.sqrt(2.0))],
        y0, y1,
    )
    return ycyl(d, y0, y1, x=x, z=z) + crown


# ============================================================================
# 8T Involute Pinion, Part 06 Floating Socket (Reused!) & Part 05 Ø18 Optical Cap
# ============================================================================
def pinion_dims():
    n = int(v("PINION_TEETH"))
    od = v("PINION_OD")
    m = od / (n + 2)
    rp = m * n / 2
    return n, m, rp, od / 2, rp - 1.25 * m


def _tooth_half(r):
    n, m, rp, ra, _ = pinion_dims()
    return math.pi * m / 4 - (min(r, ra) - rp) * math.tan(math.radians(20))


def build_pinion_model():
    n, m, rp, ra, rf = pinion_dims()
    L = v("PINION_L")
    body = zcyl(2 * rf + 0.02, 0, L)
    rs = [rf + (ra - rf) * i / 5 for i in range(6)]
    side = [(r, _tooth_half(r) / r) for r in rs]
    pts = [(r * math.cos(p), r * math.sin(p)) for r, p in side]
    pts += [(r * math.cos(-p), r * math.sin(-p)) for r, p in reversed(side)]
    tooth = extrude(Polygon(*pts, align=None), amount=L, dir=(0, 0, 1))
    for k in range(n):
        body = body + Rot(0, 0, k * 360.0 / n) * tooth
    return body - zcyl(2.0, -1, L + 1)


def _land(cl, depth, r_out, pointed=True):
    n, m, rp, ra, rf = pinion_dims()
    r_tip = max(rf + 0.30, rp - 0.08)
    rs = [r_tip + (ra - r_tip) * i / 4 for i in range(5)]
    side = []
    for r in rs:
        w = math.pi * r / n - _tooth_half(r) - cl
        side.append((r, max(w, 0.12) / r))
    side.append((r_out + 0.06, side[-1][1]))
    pts = [(r * math.cos(p), r * math.sin(p)) for r, p in side]
    pts += [(r * math.cos(-p), r * math.sin(-p)) for r, p in reversed(side)]
    land = extrude(Polygon(*pts, align=None), amount=depth, dir=(0, 0, 1))
    if pointed:
        cut_a = Pos(0, 0, depth) * Rot(-45, 0, 0) * Pos(0, 0, 5) * Box(12, 12, 10)
        cut_b = Pos(0, 0, depth) * Rot(45, 0, 0) * Pos(0, 0, 5) * Box(12, 12, 10)
        land = land - cut_a - cut_b
    return land


def clutch_cavity(cl, depth, pointed=True):
    n, _, _, ra, _ = pinion_dims()
    r_out = ra + cl + 0.08
    cav = zcyl(2 * r_out, 0, depth + 0.02)
    for k in range(n):
        cav = cav - Rot(0, 0, (k + 0.5) * 360.0 / n) * _land(cl, depth, r_out, pointed=pointed)
    lead = Pos(0, 0, depth - 0.30) * Cone(r_out, r_out + 0.55, 0.60)
    cav = cav + (lead - zcyl(2 * r_out - 0.01, depth - 0.70, depth + 0.2))
    return cav


def build_clutch_socket(cl=SOCK_CL_MAIN):
    body = zcyl(SOCK_D, 0, SOCK_L)
    bore_r = 1.04
    body = body - zcyl(2 * bore_r, -0.1, SOCK_BORE_DEPTH - bore_r)
    body = body - Pos(0, 0, SOCK_BORE_DEPTH - bore_r / 2) * Cone(bore_r, 0.05, bore_r)
    body = body - Pos(0, SOCK_D / 4 + 0.5, 3.2) * Rot(90, 0, 0) * Cylinder(0.90, SOCK_D / 2 + 2.0)
    body = body - Pos(0, 0, SOCK_L - SOCK_CAVITY) * clutch_cavity(cl, SOCK_CAVITY, pointed=True)
    return single(body)


def build_rear_cap(cl=CAP_CL_MAIN):
    body = zcyl(OPT_D, 0, CAP_L)
    body += zcyl(OPT_FLANGE_D, 0, OPT_FLANGE_T)
    body += Pos(0, 0, OPT_FLANGE_T + (OPT_FLANGE_D - OPT_D) / 4.0) * Cone(
        OPT_FLANGE_D / 2.0, OPT_D / 2.0, (OPT_FLANGE_D - OPT_D) / 2.0
    )
    body -= Pos(0, 0, CAP_L - CAP_CAVITY) * clutch_cavity(cl, CAP_CAVITY, pointed=False)
    return single(body)


def place_socket_y(sock_part, y_mouth):
    return Pos(X_AXIS, y_mouth + SOCK_L, Z_AXIS) * Rot(90, 0, 0) * sock_part


def place_cap_y(cap_part, y_front):
    return Pos(X_AXIS, y_front, Z_AXIS) * Rot(-90, 0, 0) * cap_part


# ============================================================================
# Part 07 - Desktop-Solderable Kelvin Contact Block (with Firewall & Silicone Core!)
# ============================================================================
def build_contact_block():
    """
    3g independent desktop-solderable contact cartridge:
      - Central 9.50 mm wide x 3.60 mm deep trench (X = 15.75..25.25, Z = 4.80) clears PRO 8.40 x 1.70 mm white block!
      - Left (-) 3.0mm copper strip at xc_L = 14.20 mm: closed front anchor -> Ø2.7mm silicone-core arch -> REAR solder shelf;
      - Right (+) 3.0mm copper strip at xc_R = 26.80 mm: FRONT solder shelf <- Ø2.7mm silicone-core arch <- closed rear anchor;
      - Solid 0.80 mm PETG insulating firewall (Y = 22.35..23.15) completely isolates Right (+) anchor from Left (-) rear wire lane!
      - 2.00 mm right ear gives M2.5x5 countersunk screw (5.0 mm total length) a full 2.95 mm thread bite into Part 01A!
    """
    y0, y1 = CANYON_Y0 + 0.30, CANYON_Y1 - 0.30   # 15.50 .. 25.50 (10.00 mm wide inside 10.60 mm canyon)
    z0 = Z_CANYON + 0.05                          # -1.15 mm

    # Base block (Z = -1.15 .. 4.80 -> center trench is naturally at Z = 4.80, 1.90 mm below Z = 6.70 white block!)
    cb = rbox_z(CB_X0, 30.20, y0, y1, z0, 4.80, 0.9)
    # 2.00 mm thin right mounting ear (Z = -1.15 .. +0.85 mm)
    cb += rbox_z(29.00, CB_X1, y0 + 0.30, y1 - 0.30, z0, z0 + 2.00, 0.9)

    xc_l = X_AXIS - STRIP_X_OFFSET  # 14.20 mm (Left [-])
    xc_r = X_AXIS + STRIP_X_OFFSET  # 26.80 mm (Right [+])

    # Left (-) copper strip tower (X = 11.65 .. 15.75; inner edge stops at 15.75 so X=15.75..25.25 stays open for white block!)
    cb += box(CB_X0, xc_l + 1.55, y0, 22.90, 2.00, 7.80)
    # Outer guide cheek up to Z = 8.05
    cb += box(CB_X0, xc_l - 1.65, y0, y1 - 0.15, 2.00, 8.05)
    # Closed front keeper slot (Y = 16.30 .. 17.25) + flush bottom fold recess
    cb -= box(xc_l - 1.66, xc_l + 1.66, 16.30, 17.25, z0 - 0.20, 8.50)
    cb -= box(xc_l - 1.66, xc_l + 1.66, y0 - 0.10, 17.25, z0 - 0.10, z0 + 0.55)
    # Ø2.70 mm silicone-jacket spring core groove + active deflection pocket (Y = 17.85 .. 21.65)
    cb -= box(xc_l - 1.66, xc_l + 1.66, 17.85, 21.65, 6.20, 8.50)
    cb -= xcyl(2.70, xc_l - 1.68, xc_l + 1.68, y=19.75, z=6.20)

    # Right (+) copper strip tower (X = 25.25 .. 29.35; inner edge starts at 25.25 -> 9.50 mm center trench!)
    cb += box(xc_r - 1.55, 29.35, 18.10, 23.10, 2.00, 7.80)
    # Outer guide cheek along contact + anchor zone (stops at Y = 23.10 so rear black wire lane is clear!)
    cb += box(xc_r + 1.65, 29.35, 18.10, 23.15, 2.00, 8.05)
    # Closed rear keeper slot (Y = 21.40 .. 22.30) + flush bottom fold recess
    cb -= box(xc_r - 1.66, xc_r + 1.66, 21.40, 22.30, z0 - 0.20, 8.50)
    cb -= box(xc_r - 1.66, xc_r + 1.66, 21.40, 23.10, z0 - 0.10, z0 + 0.55)
    # Ø2.70 mm silicone-jacket spring core groove + active deflection pocket (Y = 18.30 .. 20.95)
    cb -= box(xc_r - 1.66, xc_r + 1.66, 18.30, 20.95, 6.20, 8.50)
    cb -= xcyl(2.70, xc_r - 1.68, xc_r + 1.68, y=19.62, z=6.20)

    # Carve Rear Black (-) Solder Shelf & Wire Lane (Y = 23.35 .. 25.70, Z = 2.00 mm)
    cb -= box(xc_l - 1.66, CB_X1 + 0.5, 23.35, y1 + 0.20, 2.00, 8.60)
    # Carve Front Red (+) Solder Shelf & Wire Lane (Y = 15.30 .. 17.80, Z = 2.00 mm)
    cb -= box(xc_r - 1.66, CB_X1 + 0.5, y0 - 0.20, 17.80, 2.00, 8.60)
    # Solid 1.05 mm Full-Height Insulating Firewall (Y = 22.30 .. 23.35) isolating Right (+) anchor from Rear Black (-) wire!
    cb += box(xc_r - 1.55, 29.80, 22.30, 23.35, 2.00, 7.80)

    # Anti-elephant-foot 0.50 mm x 45° bottom perimeter bevel on Y edges
    cb -= extrude_xz_along_y([(CB_X0 - 1, z0 - 0.1), (CB_X0 + 0.5, z0 - 0.1), (CB_X0 - 1, z0 + 1.4)], y0 - 1, y1 + 1)

    # M2.5x5 countersunk screw hole on 2.00 mm right ear (CB_SCREW_X=33.60, CB_SCREW_Y=20.50 — 100% between front & rear wires!)
    cb -= zcyl(2.85, z0 - 0.5, z0 + 3.0, CB_SCREW_X, CB_SCREW_Y)
    cb -= Pos(CB_SCREW_X, CB_SCREW_Y, z0 + 1.45) * Cone(1.42, 2.55, 1.15)

    return single(cb)


# ============================================================================
# Part 02B - Adjustable Right V-Rail Gib Bar (5g, 2x M3x16 Pan-Head Screws)
# ============================================================================
def build_vrail_gib():
    """
    Independent 5g kinematic top-down 45° right V-rail locking bar:
      - Vertical lower wall at X = 36.12 mm (> 35.80 mm slider V-tip!) allows 100% straight vertical top-drop
        onto the floor EVEN AFTER the blue 02 slider is already hooked into the left V-groove!
      - Active upper 45° seating roof (36.12, 7.72)->(33.72, 10.12) presses the reused Blue 02 V-rail slider
        DOWNWARD onto Z_TUNNEL_FLOOR (3.16) and LEFTWARD into 01A's fixed left V-groove -> zero coaxial Z drift!
      - 2x horizontal X-adjustment slots (±0.70 mm) locked by flat-underside M3x16 pan-head screws.
    """
    y0, y1 = 45.00, 99.60
    z0, z1 = 3.20, 12.40
    x_in = 33.72    # Upper lip 0.22 mm nominal slip gap to slider right wall X = 33.50
    x_foot = 36.12  # Lower wall 0.32 mm clear of slider right V-tip X = 35.80 -> straight vertical drop!
    x_out = 39.85   # 0.80 mm adjustment gap inside X_TUN_R_BAY = 40.65

    pts_xz = [
        (x_foot + 0.50, z0),
        (x_out - 0.50, z0),
        (x_out, z0 + 0.50),
        (x_out, z1),
        (x_in, z1),
        (x_in, 10.12),
        (x_foot, 7.72),
        (x_foot, z0 + 0.50),
    ]
    gib = extrude_xz_along_y(pts_xz, y0, y1)
    for sy in GIB_02B_SCREWS_Y:
        gib -= zslot_x(3.40, GIB_02B_SCREW_X, GIB_02B_SLOT_DX, z0 - 0.5, z1 + 0.5, y=sy)
    return single(gib)


# ============================================================================
# Part 08 - Slotted TCRT5000 Focus Bracket (5g, Wire-Straddling Arch + 1x M3x16)
# ============================================================================
def build_tcrt_bracket():
    """
    5g hand-loaded optical sensor focus cartridge:
      - Zero thin walls (>= 3.0..4.2 mm solid jaws everywhere); 100% open air around 3.50 mm backside pins & 4.60 mm Blue 3362 pot!
      - 45°-ramped bottom wire archway (Z = 5.85 mm ceiling across Y = 15.2..25.8) straddles both 18AWG motor power wires!
      - Guided between parallel X-curbs on 01A + 1x M3x16 flat pan-head screw slot (±1.65 mm continuous focus tuning!).
    """
    z0 = Z_08_SEAT + 0.04   # 1.64 mm
    y_f0, y_r1 = 4.62, 38.38
    xf = X_TCRT_PCB_FACE    # 42.35 mm nominal

    # 1. Base beam spanning Y = 4.62 .. 38.38 (X = 39.40 .. 48.30 -> clears X=37.65 even at dx=-1.50!) up to Z = 8.90
    b = box(39.40, 48.30, y_f0, y_r1, z0, 8.90)
    # Lower rear +X base behind Y = 30.20 down to Z = 7.80 so 4P DuPont black housing (Z >= 8.70) has 0.90 mm clearance!
    b -= box(xf + 0.20, 49.00, 30.20, y_r1 + 0.5, 7.80, 9.50)
    # Cut 45°-ramped bottom wire archway over the Y = 15.05..25.95 open motor wire canyon (Z = 5.85 ceiling clears Z<=4.6 wires!)
    arch_yz = [
        (10.95, z0 - 0.2),
        (30.15, z0 - 0.2),
        (25.90, 5.85),
        (15.20, 5.85),
    ]
    b -= extrude_yz_along_x(arch_yz, 38.80, 49.00)

    # 2. +X Slotted Mounting Flange (X = 46.80 .. 55.20, Y = 5.80 .. 14.60, Z = 1.64 .. 11.10 -> 9.46 mm under M3x16 pan head!)
    b += rbox_z(46.80, 55.20, 5.80, 14.60, z0, 11.10, 1.4)
    # Clear space behind front PCB +X solder pins (X = 43.95 .. 47.35, Y = 5.40 .. 15.30, Z >= 8.85)
    b -= box(xf + 0.02, 47.35, 5.40, 15.30, 8.85, 25.0)
    b -= zslot_x(3.40, BRACKET_08_SCREW[0], BRACKET_08_SLOT_DX, z0 - 0.5, 12.0, y=BRACKET_08_SCREW[1])

    # 3. Front Optical Head Cradle & Dark Shroud (Y = 4.62 .. 15.00):
    #    Supports black optical head (Z >= 13.08) from underneath (Z = 8.85..12.95, X = 37.30..42.32 -> clears 01B Z=8.00 at dx=-1.5!)
    b += box(37.30, xf - 0.03, y_f0, 15.00, 8.85, 12.95)
    b += box(xf + 0.05, 47.30, y_f0, 5.50, 8.85, 22.80)

    # 4. Rear Pin-Free Bare-PCB Clamp Jaws (Y = 26.00 .. 29.80 — 3.80 mm thick solid jaws strictly between 3362 pot & 90° header!):
    b += box(39.40, xf - 0.03, 26.00, 29.80, 8.85, 23.00)
    b += box(xf + 1.68, 48.30, 26.00, 29.80, 8.85, 11.35)
    b += box(xf + 2.95, 48.30, 26.00, 29.80, 11.30, 22.60)
    b += extrude_xz_along_y(
        [(xf + 1.68, 20.80), (48.30, 20.80), (48.30, 22.60), (xf + 2.15, 22.60), (xf + 1.68, 22.10)],
        26.00, 29.80,
    )

    # Anti-elephant-foot 0.50 mm x 45° bottom bevel along X = 39.40
    b -= extrude_xz_along_y([(38.8, z0 - 0.1), (39.90, z0 - 0.1), (38.8, z0 + 1.0)], y_f0 - 1, y_r1 + 1)

    return single(b)


# ============================================================================
# Part 01B - Modular Front-Left Motor Cradle (22g, 3x M3x8 Flush Screws)
# ============================================================================
def build_motor_cradle_01b():
    """
    22g independent front-left PRO motor cradle:
      - Keyed onto 01A's coaxial tongue (X = 20.50 ± 4.00) and bolted down by 3x M3x8 flush countersunk screws
        (100% accessible from above even with top cover 03 installed!).
      - 100% open-top window over Y = 15.20..25.80, X >= 11.35 so pre-wired Part 07 drops straight in from above!
      - 12.40 mm front U-slot clears PRO 9.95x8.90x2.40 mm red collar; Ø8.20 mm rear U-slot clears Ø6.10x1.75 mm boss.
      - Correct debossed LEFT [-] / RIGHT [+] polarity badges on front deck!
      - 8.50 mm horizontal bridged lock bar at Z = 6.60 mm gives Part 04 a dead-positive 0-deg anti-pop snap lock!
    """
    z0 = Z_01B_SEAT + 0.04  # 3.20 mm
    x0, x1 = 0.40, 37.15    # 0.35 mm outside 36.80 hinge ears, clears TCRT 3.5mm pins even at dx=-1.50!
    y0, y1 = 0.40, STAGE_Y_TUNNEL - 0.08  # 0.40 .. 43.72

    # 1. Main block trimmed to match 01A's R8 front-left outer corner smoothly
    c = box(x0, x1, y0, y1, z0, Z_DECK)
    c &= rbox_z(CASE_X0 + 0.40, CASE_X1, CASE_Y0 + 0.40, CASE_Y1, z0 - 1.0, Z_BOX_TOP + 5.0, CORNER_R - 0.40)

    # 2. Front Stop Wall (Y = 13.75 .. 16.00) with 12.40 mm x Z=10.50 mm open U-slot for 9.95x8.90x2.40 red collar!
    c += box(X_AXIS - 11.20, 32.20, Y_FRONT_STOP0, Y_MOTOR_REDBELL, Z_DECK - 0.1, Z_AXIS + 2.50)
    c -= box(X_AXIS - 6.20, X_AXIS + 6.20, Y_FRONT_STOP0 - 0.4, Y_MOTOR_REDBELL + 0.4, 10.50, Z_BOX_TOP + 2.0)

    # 3. Rear Stop Wall (Y = 41.55 .. 43.72) with Ø8.20 mm open-top U-slot for Ø6.10x1.75 metal boss & 8T pinion!
    c += box(X_AXIS - 12.00, x1, Y_CRADLE_REAR, y1, Z_DECK - 0.1, Z_AXIS + 3.00)
    c -= ycyl(8.20, Y_CRADLE_REAR - 0.4, y1 + 0.5, x=X_AXIS, z=Z_AXIS)
    c -= box(X_AXIS - 4.10, X_AXIS + 4.10, Y_CRADLE_REAR - 0.4, y1 + 0.5, Z_AXIS, Z_BOX_TOP + 2.0)

    # 4. Right Hinge Knuckle Ears for Part 04 Narrow 6.80mm Clamp (ear gap Y = 28.95 .. 36.65; blind rear ear buries M3x16 tip!)
    for hy0, hy1 in ((26.20, 28.95), (36.65, 43.20)):
        ear = extrude_xz_along_y(
            [(X_HINGE - 2.95, Z_DECK - 0.2), (X_HINGE + 2.95, Z_DECK - 0.2),
             (X_HINGE + 2.95, Z_HINGE), (X_HINGE - 2.95, Z_HINGE)],
            hy0, hy1,
        )
        ear += ycyl(5.90, hy0, hy1, x=X_HINGE, z=Z_HINGE)
        c += ear
    c -= teardrop_ycyl(3.35, 25.80, 29.30, x=X_HINGE, z=Z_HINGE)
    c -= ycyl(2.72, 36.30, 42.40, x=X_HINGE, z=Z_HINGE)

    # 5. Open PRO Motor Saddle (CRADLE_W = 20.72 mm, flat bottom at Z_MOTOR_BOT = 8.40 mm)
    cyl_m = ycyl(CRADLE_W, Y_MOTOR_REDBELL - 0.05, Y_CRADLE_REAR + 0.05) + box(
        X_AXIS - CRADLE_W / 2, X_AXIS + CRADLE_W / 2, Y_MOTOR_REDBELL - 0.05, Y_CRADLE_REAR + 0.05, Z_AXIS, Z_BOX_TOP + 2
    )
    motor_pocket = cyl_m & box(
        X_AXIS - CRADLE_W / 2 - 1, X_AXIS + CRADLE_W / 2 + 1,
        Y_MOTOR_REDBELL - 0.05, Y_CRADLE_REAR + 0.05, Z_MOTOR_BOT, Z_BOX_TOP + 3
    )
    c -= motor_pocket

    # 6. Lowered Front Optical Cap Relief (Z = 5.00 mm -> 1.40 mm clear below Ø19.20 flange!) & Left Finger-Pinch Scallop
    c -= box(-1.0, 32.20, -1.0, Y_FRONT_STOP0, 5.00, Z_BOX_TOP + 2.0)
    # Trim right front corner (X > 30.65, Y <= 16.05) down to Z = 8.00 so TCRT5000 black head clears even at dx=-1.50mm!
    c -= box(30.65, x1 + 1.0, -1.0, Y_MOTOR_REDBELL + 0.05, 8.00, Z_BOX_TOP + 2.0)
    c -= box(-1.0, X_AXIS - CRADLE_W / 2 + 0.75, 17.50, 39.50, 9.30, Z_BOX_TOP + 2.0)

    # 7. 100% OPEN-TOP Canyon Window for Part 07 Contact Block (X >= 11.35, Y = 15.05 .. 25.95; solid 10.95mm left beam remains!)
    c -= box(11.35, x1 + 1.0, CANYON_Y0, CANYON_Y1, z0 - 0.5, Z_BOX_TOP + 2.0)

    # 8. Dead-Positive 8.50 mm Horizontal Bridged Lock Bar on Left (Y = 28.55 .. 37.05, flat 0-deg lock ceiling at Z = 6.60 mm!):
    #    - Open window under bridge bar: X = 0.0 .. 4.30, Y = 28.55 .. 37.05, Z = z0 .. Z_LATCH_CEIL (6.60 mm)
    #    - Hook tip recess behind bridge bar: X = 2.25 .. 4.30, Y = 28.55 .. 37.05, Z = Z_LATCH_CEIL .. 9.30 mm
    c -= box(-0.5, 4.30, 28.55, 37.05, z0 - 0.5, Z_LATCH_CEIL)
    c -= box(2.25, 4.30, 28.55, 37.05, Z_LATCH_CEIL - 0.1, 9.40)

    # 9. Bottom Left-Rear Alignment Key Groove (X = 1.48 .. 4.68, Y = 37.30 .. 43.40 -> outside X=5.20..35.80 slider Way-B path!)
    c -= extrude_xz_along_y(
        [(0.95, z0 - 0.1), (5.20, z0 - 0.1), (4.68, z0 + 0.52),
         (4.68, 4.75), (1.48, 4.75), (1.48, z0 + 0.52)],
        37.30, 43.40,
    )
    # Outer bottom 0.50 mm x 45° anti-elephant-foot bevel along right & rear mating edges
    c -= extrude_xz_along_y([(x1 - 0.55, z0 - 0.1), (x1 + 0.5, z0 - 0.1), (x1 + 0.5, z0 + 0.95)], y0 - 1, y1 + 1)

    # 10. 3x M3x8 Flush Countersunk Mounting Holes (flange thickness 3.46 mm under head -> 4.54 mm full thread bite into 01A!)
    for sx, sy, z_head in CRADLE_01B_SCREWS:
        # Counterbore above z_head if surrounding plastic is taller (e.g., center-rear screw under Z=8.40 motor saddle)
        c -= zcyl(6.60, z_head, Z_BOX_TOP + 2.0, sx, sy)
        c -= Pos(sx, sy, z_head - 0.85) * Cone(1.70, 3.20, 1.75)
        c -= zcyl(3.35, z0 - 0.5, z_head, sx, sy)

    # 11. Correct Crisp Polarity Markers on Front Deck (Red Endbell facing user, tabs down -> LEFT [－] · RIGHT [＋]!)
    # Left [－] minus bar (X = 12.2 .. 15.6, Y = 2.0 .. 3.0)
    c -= box(12.20, 15.60, 2.00, 3.00, 4.35, 5.20)
    # Right [＋] plus cross (X = 22.8 .. 26.2, Y = 2.0 .. 3.0 & vertical stroke — clear of Screw #2 at X=28.5, Y=4.0!)
    c -= box(22.80, 26.20, 2.00, 3.00, 4.35, 5.20)
    c -= box(24.00, 25.00, 0.95, 4.05, 4.35, 5.20)

    return single(c)


# ============================================================================
# Part 01A - Modular Main Base Box (146.0 x 138.0 x 39.0 mm)
# ============================================================================
def build_base_box_01a():
    # 1. Outer 146 x 138 x 39 mm R8 squircle block
    u = rbox_z(CASE_X0, CASE_X1, CASE_Y0, CASE_Y1, Z_BOT, Z_BOX_TOP, CORNER_R)

    # 2. Cut Front-Left Modular Platform for Part 01B down to Z_01B_SEAT = 3.16 mm (X = 0..38.20, Y = 0..43.80 -> dead flush w/ tunnel!)
    u -= box(-2.0, STAGE_X_DIV, -2.0, STAGE_Y_TUNNEL, Z_01B_SEAT, Z_BOX_TOP + 2.0)
    # Cut Front-Center Optical Focus Bay for Part 08 down to Z_08_SEAT = 1.60 mm (X = 37.65..58.20, Y = 3.00..45.50)
    u -= box(37.65, 58.20, WALL_OUT, 45.50, Z_08_SEAT, Z_BOX_TOP + 2.0)
    # Open front optical sightline above Z = 3.16 between 01B and 08 (X = 30.65..38.5, Y = 3.0..15.2)
    u -= box(30.65, 38.50, WALL_OUT, CANYON_Y0, Z_01B_SEAT, Z_BOX_TOP + 2.0)

    # 3. Hollow Enclosed Electronics & Rectifier Chambers down to Z_FLOOR = -6.20 mm:
    ix0, ix1 = 56.50, CASE_X1 - WALL_OUT          # 56.50 .. 143.00
    iy0, iy1 = WALL_OUT, CASE_Y1 - WALL_OUT       # 3.00 .. 135.00
    u -= rbox_z(ix0, ix1, iy0, iy1, Z_FLOOR, Z_BOX_TOP + 1.0, 3.5)
    # Mid-left corridor for MOS #2 (X = 41.30 .. 60.50, Y = 46.00 .. 135.00)
    u -= rbox_z(41.30, 60.50, 46.00, iy1, Z_FLOOR, Z_BOX_TOP + 1.0, 1.5)
    # Front-center transition for LSM6DS3 & wires (X = 53.50 .. 60.50, Y = 26.50 .. 48.00)
    u -= box(53.50, 60.50, 26.50, 48.00, Z_FLOOR, Z_BOX_TOP + 1.0)
    # Rear-Left Purple Rectifier Chamber (X = 3.50 .. 60.50, Y = 103.20 .. 135.00 -> 57.0 x 31.8 mm!)
    u -= rbox_z(3.50, 60.50, Y_TUNNEL_REAR + 2.70, iy1, Z_FLOOR, Z_BOX_TOP + 1.0, 1.5)
    # Crisp 90-deg relief across ESP32 + right 6.2mm wire gutter so R3.5 corner fillet never pinches board or wires!
    u -= box(65.00, ix1, 52.00, iy1, Z_FLOOR, Z_BOX_TOP + 1.0)

    # Re-trim outer boundary cleanly to R8 squircle
    u &= rbox_z(CASE_X0, CASE_X1, CASE_Y0, CASE_Y1, Z_BOT - 1.0, Z_BOX_TOP + 1.0, CORNER_R)

    # 4. Seamless Unified L-Shaped Top Cover Seat Ledge (Z = 27.40 .. 30.00) + Left Wall Anti-Lift Groove
    u -= rbox_z(CASE_X0 + 1.6, CASE_X1 - 1.6, STAGE_Y_TUNNEL + 1.6, CASE_Y1 - 1.6, Z_LID_SEAT, Z_BOX_TOP + 1.0, 6.4)
    u -= rbox_z(38.20, CASE_X1 - 1.6, CASE_Y0 + 1.6, STAGE_Y_TUNNEL + 8.0, Z_LID_SEAT, Z_BOX_TOP + 1.0, 6.4)
    u -= box(38.20, 58.0, CASE_Y0 + 1.6, STAGE_Y_TUNNEL + 8.0, Z_LID_SEAT, Z_BOX_TOP + 1.0)
    u -= box(3.60, 6.50, 52.0, 96.0, Z_LID_SEAT - 1.25, Z_LID_SEAT + 0.5)

    # ------------------------------------------------------------------------
    # A. Coaxial Tongue, 3x M3x8 Bores for 01B, Open Wire Canyon & 08 Guide Curbs
    # ------------------------------------------------------------------------
    # Chamfered Alignment Tongue on Left-Rear of Z_01B_SEAT (X = 1.62 .. 4.54, Y = 37.55 .. 43.10 -> 100% clear of X>=5.20 Way-B slider!)
    u += extrude_xz_along_y(
        [(1.62, Z_01B_SEAT - 0.05), (4.54, Z_01B_SEAT - 0.05),
         (4.54, 4.00), (4.02, 4.52), (2.14, 4.52), (1.62, 4.00)],
        37.55, 43.10,
    )
    # 3x M3x8 pilot bores for Part 01B (Ø2.72 mm down to Z = -4.20 mm -> 4.55 mm real thread engagement!)
    for sx, sy, _ in CRADLE_01B_SCREWS:
        u -= zcyl(2.72, -4.20, 5.00, sx, sy)
        u -= Pos(sx, sy, Z_01B_SEAT - 0.30) * Cone(1.36, 1.75, 0.80)

    # 100% OPEN-TOP Pocket & Wire Canyon for Part 07 Contact Block (Y = 15.20 .. 25.80, floor at Z_CANYON = -1.20 mm)
    u -= box(CB_X0 - 0.25, 57.50, CANYON_Y0, CANYON_Y1, Z_CANYON, Z_BOX_TOP + 1.0)
    u -= zcyl(2.28, Z_CANYON - 4.80, Z_CANYON + 0.5, CB_SCREW_X, CB_SCREW_Y)
    u -= Pos(CB_SCREW_X, CB_SCREW_Y, Z_CANYON - 0.35) * Cone(1.14, 1.50, 0.80)

    # Parallel Anti-Rotation X-Guide Curbs & M3x16 Pilot Bore for Part 08 TCRT5000 Focus Bracket!
    u += box(38.40, 55.50, 3.80, 4.55, Z_08_SEAT - 0.05, Z_08_SEAT + 2.20)
    u += box(38.40, 49.50, 38.45, 39.20, Z_08_SEAT - 0.05, Z_08_SEAT + 2.20)
    u -= zcyl(2.72, -5.80, Z_08_SEAT + 0.5, BRACKET_08_SCREW[0], BRACKET_08_SCREW[1])
    u -= Pos(BRACKET_08_SCREW[0], BRACKET_08_SCREW[1], Z_08_SEAT - 0.30) * Cone(1.36, 1.75, 0.80)

    # ------------------------------------------------------------------------
    # B. Reused R5 V-Rail Tunnel (Fixed Left 45° V-Groove + Wide 02B Adjustable Right Bay!)
    # ------------------------------------------------------------------------
    # Open 33.37 mm wide bay (X = 7.28 .. 40.65, Y = 43.80 .. 100.50, floor Z = 3.16 mm)
    u -= box(X_TUN_L, X_TUN_R_BAY, STAGE_Y_TUNNEL - 0.05, Y_TUNNEL_REAR, Z_TUNNEL_FLOOR, Z_BOX_TOP + 1.0)
    # Fixed Left 45° V-Groove (100% support-free 45° slopes, seats user's Blue 02 left V-ridge X=5.20, Z=7.60!)
    u -= extrude_xz_along_y(
        [(X_TUN_L + 0.05, 4.80), (4.85, 7.27), (4.85, 7.82), (X_TUN_L + 0.05, 10.29)],
        STAGE_Y_TUNNEL - 0.05, Y_TUNNEL_REAR,
    )
    # Dual Semicircular Click-Detent Notches in left tunnel wall matching user's R5 Blue 02 detent bump!
    for y_det in (Y_SLIDER_LOAD_0 + 16.50, Y_SLIDER_UNL_0 + 16.50):
        u -= zcyl(3.60, 8.40, 18.20, X_TUN_L - 0.15, y_det)

    # 2x M3x16 Pan-Head Screw Pilot Bores for Part 02B Adjustable Right V-Rail Gib Bar (6.80 mm thread bite!)
    for sy in GIB_02B_SCREWS_Y:
        u -= zcyl(2.72, -5.20, Z_TUNNEL_FLOOR + 0.5, GIB_02B_SCREW_X, sy)
        u -= Pos(GIB_02B_SCREW_X, sy, Z_TUNNEL_FLOOR - 0.30) * Cone(1.36, 1.75, 0.80)

    # Wide 16.0 mm OPEN-TOP Rear Phase-Wire U-Slot into Rear-Left Purple Rectifier Chamber
    u -= box(X_AXIS - 8.0, X_AXIS + 8.0, Y_TUNNEL_REAR - 0.5, Y_TUNNEL_REAR + 3.2, 8.80, Z_BOX_TOP + 1.0)

    # ------------------------------------------------------------------------
    # C. 4x Ø8.2 mm M3x8 Lid Screw Posts (built after bay cuts so 100% intact 360-deg!)
    # ------------------------------------------------------------------------
    for px, py in LID_POSTS:
        u += zcyl(8.20, Z_FLOOR, Z_LID_SEAT, px, py)
        u -= zcyl(2.72, Z_LID_SEAT - 9.5, Z_LID_SEAT + 0.5, px, py)
        u -= Pos(px, py, Z_LID_SEAT - 0.45) * Cone(1.36, 1.75, 1.0)

    # ------------------------------------------------------------------------
    # D. Pin-Relief Cradles & Tolerance Standoffs for All Right/Rear Modules
    # ------------------------------------------------------------------------
    # 1) ESP32-S3 Green Screw-Terminal Breakout (measured 70.0 x 80.0 x 3.0 mm pins -> 71.6 x 81.4 pocket, 4.20 mm pads!)
    ex0, ex1, ey0, ey1 = ESP_X0 - 0.80, ESP_X1 + 0.80, ESP_Y0 - 0.80, ESP_Y1 + 0.60
    for cx, sx in ((ex0, 1), (ex1, -1)):
        for cy, sy in ((ey0, 1), (ey1, -1)):
            u += box(min(cx, cx + sx * 6.5), max(cx, cx + sx * 6.5),
                     min(cy, cy + sy * 6.5), max(cy, cy + sy * 6.5), Z_FLOOR - 0.01, Z_FLOOR + 4.20)
            u += box(min(cx - sx * 1.4, cx + sx * 0.1), max(cx - sx * 1.4, cx + sx * 0.1),
                     min(cy - sy * 1.4, cy + sy * 6.5), max(cy - sy * 1.4, cy + sy * 6.5),
                     Z_FLOOR - 0.01, Z_FLOOR + 7.20)
            u += box(min(cx - sx * 1.4, cx + sx * 6.5), max(cx - sx * 1.4, cx + sx * 6.5),
                     min(cy - sy * 1.4, cy + sy * 0.1), max(cy - sy * 1.4, cy + sy * 0.1),
                     Z_FLOOR - 0.01, Z_FLOOR + 7.20)

    # Wide 32.0 mm Dual USB Type-C Window on REAR wall (support-free 45° roof peak)
    usb_xc = (ESP_X0 + ESP_X1) / 2.0  # 101.80 mm
    u -= extrude_xz_along_y(
        [(usb_xc - 16.0, Z_FLOOR + 8.5),
         (usb_xc + 16.0, Z_FLOOR + 8.5),
         (usb_xc + 16.0, Z_FLOOR + 18.5),
         (usb_xc, Z_FLOOR + 32.5),
         (usb_xc - 16.0, Z_FLOOR + 18.5)],
        CASE_Y1 - WALL_OUT - 1.5, CASE_Y1 + 1.5,
    )

    # 2) Rear-Left 4mm Banana Jack Ports (Ø8.50 mm teardrop holes at Z = 20.00 mm + debossed + / - rear labels!)
    for bx in (BANANA_X_POS, BANANA_X_NEG):
        u -= teardrop_ycyl(8.50, CASE_Y1 - WALL_OUT - 1.5, CASE_Y1 + 1.5, x=bx, z=BANANA_Z)
    # Debossed "+" beside left rear banana port (X = 8.2) & "-" beside right rear banana port (X = 43.8)
    u -= box(7.0, 9.8, CASE_Y1 - 0.7, CASE_Y1 + 0.5, BANANA_Z - 0.45, BANANA_Z + 0.45)
    u -= box(7.95, 8.85, CASE_Y1 - 0.7, CASE_Y1 + 0.5, BANANA_Z - 1.40, BANANA_Z + 1.40)
    u -= box(42.4, 45.2, CASE_Y1 - 0.7, CASE_Y1 + 0.5, BANANA_Z - 0.45, BANANA_Z + 0.45)

    # 3) Purple 3-Phase Schottky Rectifier (40.0 x 25.2 x 14.5 mm) 2.60 mm center support pad + stop rib
    u += box(16.0, 35.0, 104.5, 131.5, Z_FLOOR - 0.01, Z_FLOOR + 2.60)
    u += box(48.2, 49.6, 104.5, 131.5, Z_FLOOR - 0.01, Z_FLOOR + 5.80)

    # 4) INA226 (R020) Standoffs (5.20 mm tall; Front = round Ø2.28, Rear = oval Y-slot ±0.35 mm for PCB tolerance!)
    p_ina = v("INA226_PITCH")
    for idx, dy in enumerate((-p_ina / 2.0, p_ina / 2.0)):
        sy = INA_YC + dy
        u += zcyl(5.40, Z_FLOOR - 0.01, Z_FLOOR + 5.20, INA_SCREW_X, sy)
        if idx == 0:
            u -= zcyl(2.28, Z_FLOOR + 0.40, Z_FLOOR + 5.50, INA_SCREW_X, sy)
        else:
            u -= zslot_y(2.28, sy, 0.35, Z_FLOOR + 0.40, Z_FLOOR + 5.50, x=INA_SCREW_X)

    # 5) LSM6DS3 (HW-661) Standoffs (4.40 mm tall clearing <=3.30 mm bottom pins! 1 round + 1 oval Y-slot!)
    p_lsm = v("LSM_PITCH")
    for idx, dy in enumerate((-p_lsm / 2.0, p_lsm / 2.0)):
        sy = LSM_YC + dy
        u += zcyl(5.40, Z_FLOOR - 0.01, Z_FLOOR + 4.40, LSM_SCREW_X, sy)
        if idx == 0:
            u -= zcyl(2.28, Z_FLOOR + 0.10, Z_FLOOR + 4.70, LSM_SCREW_X, sy)
        else:
            u -= zslot_y(2.28, sy, 0.35, Z_FLOOR + 0.10, Z_FLOOR + 4.70, x=LSM_SCREW_X)

    # 6) HW-517 MOS #1 Horizontal Cradle (+1.60 mm loose pocket, 4.40 mm center SMD pedestal clearing 3.30 mm pins!)
    u += box(MOS1_X0 - 1.9, MOS1_X1 + 1.9, MOS1_Y0 - 1.9, MOS1_Y0 - 0.8, Z_FLOOR - 0.01, Z_FLOOR + 7.20)
    u += box(MOS1_X0 - 1.9, MOS1_X1 + 1.9, MOS1_Y1 + 0.8, MOS1_Y1 + 1.9, Z_FLOOR - 0.01, Z_FLOOR + 7.20)
    u += box(MOS1_X1 + 0.8, MOS1_X1 + 1.9, MOS1_Y0 - 1.9, MOS1_Y1 + 1.9, Z_FLOOR - 0.01, Z_FLOOR + 7.20)
    u += box(MOS1_X0 + 9.5, MOS1_X1 - 9.5, MOS1_Y0 - 0.4, MOS1_Y1 + 0.4, Z_FLOOR - 0.01, Z_FLOOR + 4.40)

    # 7) HW-517 MOS #2 Vertical Cradle (+1.60 mm loose pocket, 4.40 mm center SMD pedestal clearing 3.30 mm pins!)
    u += box(MOS2_X1 + 0.8, MOS2_X1 + 1.9, MOS2_Y0 - 1.9, MOS2_Y1 + 1.9, Z_FLOOR - 0.01, Z_FLOOR + 7.20)
    u += box(41.30, MOS2_X1 + 1.9, MOS2_Y0 - 1.9, MOS2_Y0 - 0.8, Z_FLOOR - 0.01, Z_FLOOR + 7.20)
    u += box(41.30, MOS2_X1 + 1.9, MOS2_Y1 + 0.8, MOS2_Y1 + 1.9, Z_FLOOR - 0.01, Z_FLOOR + 7.20)
    u += box(MOS2_X0 - 0.4, MOS2_X1 + 0.4, MOS2_Y0 + 9.5, MOS2_Y1 - 9.5, Z_FLOOR - 0.01, Z_FLOOR + 4.40)

    # 8) 10W 1ΩJ Gold RX24 Resistor Wide Thermal Bay (25.80 x 46.50 mm for 20.70 x 33.70 mm resistor!) + Side Vents
    u += box(116.0, 117.2, 4.2, 42.5, Z_FLOOR - 0.01, Z_FLOOR + 7.00)
    for ry_rib in (17.5, 29.5):
        u += box(118.5, 141.5, ry_rib - 1.0, ry_rib + 1.0, Z_FLOOR - 0.01, Z_FLOOR + 1.80)
    for vy in (11.0, 17.0, 23.0, 29.0, 35.0):
        u -= box(CASE_X1 - WALL_OUT - 1.0, CASE_X1 + 1.0, vy - 1.15, vy + 1.15, Z_FLOOR + 4.0, Z_FLOOR + 20.0)

    # 9) 4x Bottom Corner Bullseye Rings (Ø16.0 mm anti-vibration silicone feet guides)
    for fx in (16.0, CASE_X1 - 16.0):
        for fy in (16.0, CASE_Y1 - 16.0):
            outer_c = Pos(fx, fy, Z_BOT + 0.20) * Cone(8.45, 8.00, 0.42)
            inner_c = Pos(fx, fy, Z_BOT + 0.20) * Cone(7.55, 8.00, 0.42)
            u -= (outer_c - inner_c)

    return single(u)


# ============================================================================
# Part 02 - Exact R5 Triangular V-Rail 2030 Slider (Reuses User's Blue Print!)
# ============================================================================
def build_slider():
    """Exact R5 triangular 45°-V-rail slider geometry matching the blue slider already bolted to user's 2030 motor!"""
    L = Y_SLIDER_LEN
    hw = SLIDER_W / 2.0
    d_sad = v("M2030_D") + SADDLE_2030_CLR  # 20.20 mm

    s = box(X_AXIS - hw, X_AXIS + hw, 0, L, SLIDER_Z_BOT, 17.2)
    s += v_rail_y(0, L, X_AXIS, hw - 0.10, 2.40, SLIDER_Z_BOT + 4.40)

    # 1. Open-top 2030 cylindrical U-saddle
    s -= ycyl(d_sad, BULK_T - 0.05, L + 0.5, x=X_AXIS, z=Z_AXIS)
    s -= box(X_AXIS - d_sad / 2, X_AXIS + d_sad / 2, BULK_T - 0.05, L + 0.5, Z_AXIS, 35.0)

    # 2. Left-Shoulder Pillar + Top Stadium Pill Knob
    x_in = X_AXIS - d_sad / 2 - 0.05
    pillar = extrude_xz_along_y(
        [(PILL_XC - PILL_W / 2, 16.0),
         (x_in, 16.0),
         (x_in, 26.2),
         (PILL_XC + PILL_W / 2, 30.2),
         (PILL_XC - PILL_W / 2, 30.2)],
        PILL_Y_LOCAL0 + 1.2, PILL_Y_LOCAL0 + PILL_L - 1.2,
    )
    s += pillar
    s += rbox_z(PILL_XC - PILL_W / 2, PILL_XC + PILL_W / 2, PILL_Y_LOCAL0, PILL_Y_LOCAL0 + PILL_L,
                30.0, Z_BOX_TOP + 2.2, PILL_W / 2 - 0.1)
    s += extrude_xz_along_y(
        [(PILL_XC - PILL_W / 2, 26.2), (x_in, 26.2),
         (PILL_XC + PILL_W / 2, 30.1), (PILL_XC - PILL_W / 2, 30.1)],
        PILL_Y_LOCAL0 + 0.4, PILL_Y_LOCAL0 + PILL_L - 0.4,
    ) & rbox_z(PILL_XC - PILL_W / 2, PILL_XC + PILL_W / 2, PILL_Y_LOCAL0, PILL_Y_LOCAL0 + PILL_L,
               26.0, 30.2, PILL_W / 2 - 0.1)
    s += rbox_z(PILL_XC - PILL_W / 2, x_in, PILL_Y_LOCAL0, PILL_Y_LOCAL0 + PILL_L,
                16.0, 26.3, 1.2)
    for gy in (PILL_Y_LOCAL0 + 4.2, PILL_Y_LOCAL0 + 6.8, PILL_Y_LOCAL0 + 9.4):
        s -= box(PILL_XC - PILL_W / 2 - 0.5, PILL_XC + PILL_W / 2 + 0.5, gy - 0.4, gy + 0.4,
                 Z_BOX_TOP + 1.5, Z_BOX_TOP + 3.0)

    # 3. Front bulkhead shaft & M2.5 countersunk screw holes
    s -= ycyl(4.6, -0.5, BULK_T + 0.5, x=X_AXIS, z=Z_AXIS)
    pcd_r = v("M2030_PCD") / 2.0
    for dx in (-pcd_r, pcd_r):
        s -= ycyl(2.75, -0.5, BULK_T + 0.5, x=X_AXIS + dx, z=Z_AXIS)
        s -= Pos(X_AXIS + dx, 0.65, Z_AXIS) * Rot(90, 0, 0) * Cone(2.75, 1.38, 1.50)

    # 4. Compliant PETG Click-Detent Leaf Spring (exact R5 coordinates!)
    s -= extrude_xz_along_y(
        [(9.05, 8.8), (12.0, 8.8), (12.0, 14.5), (9.05, 15.6)],
        9.5, 23.5,
    )
    det_x = X_AXIS - hw - 0.15
    s += zcyl(2.8, 10.6, 15.4, det_x, 16.5)
    s += Pos(det_x, 16.5, 9.85) * Cone(0.05, 1.40, 1.50)

    return single(s)


# ============================================================================
# Part 03 - Unified Seamless Top Cover (146 x 138 mm, X-Tolerant over Part 08!)
# ============================================================================
def build_top_cover():
    """Seamless L-shaped top cover at Z = 27.45 .. 30.00 mm (print upside-down on PEI, 0 supports!)."""
    clr = 0.28
    z_lid0 = Z_LID_SEAT + 0.05  # 27.45 .. 30.00 mm

    lid = rbox_z(CASE_X0 + 1.6 + clr, CASE_X1 - 1.6 - clr,
                 STAGE_Y_TUNNEL + 1.6 + clr, CASE_Y1 - 1.6 - clr, z_lid0, Z_BOX_TOP, 6.1)
    lid += rbox_z(38.20 + clr, CASE_X1 - 1.6 - clr,
                  CASE_Y0 + 1.6 + clr, STAGE_Y_TUNNEL + 8.0, z_lid0, Z_BOX_TOP, 6.1)
    lid += box(38.20 + clr, 58.0, CASE_Y0 + 1.6 + clr, STAGE_Y_TUNNEL + 8.0, z_lid0, Z_BOX_TOP)

    # Left-edge registration tongue locks cover flat along 01A's left tunnel wall
    lid += box(3.90, 6.20, 53.0, 95.0, Z_LID_SEAT - 1.00, z_lid0 + 0.1)

    # Wide Flat X-Tolerant Ceiling Pad over Part 08 TCRT5000 bare-PCB top (Z_PCB_TOP = 23.10 -> pad at Z = 23.40,
    # zero vertical X-walls so Part 08 slides freely across its entire ±1.65 mm focus slot!)
    lid += box(40.00, 47.80, 26.10, 29.40, 23.40, z_lid0 + 0.1)

    # Anti-Resonance Underside Grid Ribs inside Right Main Bay (clears all modules & 4x lid posts!)
    rib_z0 = Z_LID_SEAT - 2.60  # 24.80 mm
    lid += box(76.0, 78.4, 6.0, 133.0, rib_z0, z_lid0 + 0.1)
    lid += box(114.2, 116.6, 14.0, 133.0, rib_z0, z_lid0 + 0.1)
    lid += box(68.0, 132.0, 50.0, 52.2, rib_z0, z_lid0 + 0.1)
    lid += box(68.0, 140.0, 92.0, 94.4, rib_z0, z_lid0 + 0.1)

    for px, py in LID_POSTS:
        lid -= zcyl(9.6, rib_z0 - 0.5, z_lid0 - 0.01, px, py)
        lid -= zcyl(3.45, rib_z0 - 1.0, Z_BOX_TOP + 1.0, px, py)
        lid -= Pos(px, py, Z_BOX_TOP - 0.90) * Cone(1.72, 3.35, 1.80)

    # Front tunnel U-relief notch (X = 20.50 ± 5.20, Y <= 50.20) so PRO motor's rear purple 8T pinion (Y <= 49.20)
    # drops 100% straight vertically in & out without ever tilting under the cover (while 06 socket Y>=52.50 stays hidden!)
    lid -= rbox_z(X_AXIS - 5.20, X_AXIS + 5.20, 43.00, 50.20, rib_z0 - 1.0, Z_BOX_TOP + 1.0, 3.0)

    # Stadium Track Slot for Part 02's Tactile Pill Slider
    slot_w = PILL_W + 1.55
    slot_y0 = Y_SLIDER_LOAD_0 + PILL_Y_LOCAL0 - 0.90
    slot_y1 = Y_SLIDER_UNL_0 + PILL_Y_LOCAL0 + PILL_L + 0.90
    lid -= rbox_z(PILL_XC - slot_w / 2, PILL_XC + slot_w / 2, slot_y0, slot_y1, rib_z0 - 1.0, Z_BOX_TOP + 1.0, slot_w / 2 - 0.1)

    # Debossed station dots right beside slider track
    lid -= zcyl(2.2, Z_BOX_TOP - 0.6, Z_BOX_TOP + 0.5, PILL_XC + 6.5, Y_SLIDER_LOAD_0 + PILL_Y_LOCAL0 + 3.0)
    lid -= zcyl(2.2, Z_BOX_TOP - 0.6, Z_BOX_TOP + 0.5, PILL_XC + 6.5, Y_SLIDER_UNL_0 + PILL_Y_LOCAL0 + PILL_L - 3.0)

    # Stadium Thermal Micro-Louvers directly over 10W Gold Resistor (X = 122.0 .. 139.0)
    for ly in (11.0, 17.0, 23.0, 29.0, 35.0):
        lid -= rbox_z(122.0, 139.0, ly - 1.15, ly + 1.15, rib_z0 - 1.0, Z_BOX_TOP + 1.0, 1.10)

    # X-Elongated TCRT5000 Blue 3362 Trim-Pot Access Slot + LED Sight Slot (works across full ±1.65mm focus range!)
    lid -= zslot_x(5.6, X_TCRT_PCB_FACE + 3.9, 1.8, rib_z0 - 1.0, Z_BOX_TOP + 1.0, y=Y_OPT + 10.8)
    lid -= zslot_x(2.8, X_TCRT_PCB_FACE + 2.2, 1.8, rib_z0 - 1.0, Z_BOX_TOP + 1.0, y=Y_OPT + 18.2)

    # Status RGB Light Window over ESP32-S3 RGB LED
    led_x, led_y = (ESP_X0 + ESP_X1) / 2.0, 120.0
    lid -= zcyl(3.2, rib_z0 - 1.0, Z_BOX_TOP + 1.0, led_x, led_y)
    lid -= Pos(led_x, led_y, z_lid0 + 0.9) * Cone(4.2, 1.6, 1.9)

    return single(lid)


# ============================================================================
# Part 04A / 04B - Narrow 6.80 mm Positive-Lock Flex-Snap Clamp (Std & Tight!)
# ============================================================================
def build_motor_keeper(preload_mm=0.0):
    """
    Narrow 6.80 mm compliant PETG flip-snap clamp (2g, print side-flat rot_stl=(90,0,0), 4 walls = 100% perimeter loops):
      - Positive 0-deg horizontal lock shelf at Z = 6.50 mm hooks cleanly UNDER 01B's Z = 6.60 mm bridged lock bar!
        Cannot pop open under vibration; thumb pull outward (-X) on bottom tab releases in 0.5 seconds!
      - Integral curved top leaf-spring beam (1.55 mm thick under a 1.85 mm flex window) provides elastic preload:
          * preload_mm = 0.00 : deflected-on-motor verification state (pad at Z_MOTOR_TOP + 0.05 = 23.65 mm)
          * preload_mm = 0.45 : 04A_Motor_Clamp_Std.stl (0.45 mm active spring compression on 15.20 mm motor)
          * preload_mm = 0.85 : 04B_Motor_Clamp_Tight.stl (0.85 mm active spring compression for undersized cans)
    """
    y0, y1 = Y_BRIDGE - BRIDGE_W / 2.0, Y_BRIDGE + BRIDGE_W / 2.0  # 29.40 .. 36.20
    z_pad = (Z_MOTOR_TOP + 0.05) - preload_mm

    pts_xz = [
        (X_HINGE, Z_HINGE - 2.95),
        (X_HINGE + 2.0, Z_HINGE - 1.9),
        (X_HINGE + 2.0, Z_HINGE + 1.9),
        (30.8, 28.4),
        (4.5, 28.4),
        (-2.0, 25.4),
        (-2.0, 4.4),
        (-3.9, 2.7),
        (-2.9, 1.7),
        (-0.3, 3.6),
        (2.85, 5.65),
        (2.85, Z_LATCH_CEIL - 0.12),   # 6.48 mm -> slides cleanly under Z_LATCH_CEIL = 6.60 mm!
        (0.25, Z_LATCH_CEIL - 0.12),   # 2.60 mm deep flat 0-deg positive lock shelf!
        (0.05, 8.20),                  # Clears 01B's X = 0.40..2.25 bridge bar by 0.35 mm!
        (0.05, 24.0),
        (6.5, 24.9),
        (11.5, 24.9),
        (X_AXIS - 3.6, z_pad),
        (X_AXIS + 3.6, z_pad),
        (29.5, 24.8),
        (X_HINGE - 2.0, Z_HINGE - 1.9),
    ]
    clamp = extrude_xz_along_y(pts_xz, y0, y1)
    clamp += ycyl(5.90, y0, y1, x=X_HINGE, z=Z_HINGE)
    clamp -= ycyl(3.45, y0 - 1.0, y1 + 1.0, x=X_HINGE, z=Z_HINGE)

    # Integral 1.90 mm tall compliant leaf-spring flex window inside top beam (X = 10.5 .. 30.0)
    win_xz = [
        (10.8, 26.45),
        (X_AXIS - 3.6, z_pad + 1.55),
        (X_AXIS + 3.6, z_pad + 1.55),
        (29.8, 26.45),
        (29.8, 27.05),
        (10.8, 27.05),
    ]
    clamp -= extrude_xz_along_y(win_xz, y0 - 0.5, y1 + 0.5)
    return single(clamp)


def clamp_rotated(deg_open=95.0, preload_mm=0.0):
    c = build_motor_keeper(preload_mm=preload_mm)
    return Pos(X_HINGE, 0, Z_HINGE) * Rot(0, deg_open, 0) * Pos(-X_HINGE, 0, -Z_HINGE) * c


# ============================================================================
# Full 10-Module + Fastener 3D Reference Solids (100% Caliper-Measured!)
# ============================================================================
def ref_2030(load=True):
    y_sl0 = Y_SLIDER_LOAD_0 if load else Y_SLIDER_UNL_0
    yb = y_sl0 + BULK_T
    return (
        ycyl(v("M2030_D"), yb, yb + v("M2030_L"), x=X_AXIS, z=Z_AXIS)
        + ycyl(v("M2030_SHAFT_D"), yb - v("M2030_SHAFT_L"), yb, x=X_AXIS, z=Z_AXIS)
    )


def load_pinion(rot_deg=0.0):
    return Pos(X_AXIS, Y_LOAD_PINION_0, Z_AXIS) * Rot(-90, 0, 0) * Rot(0, 0, rot_deg) * build_pinion_model()


def optical_pinion(rot_deg=0.0):
    return Pos(X_AXIS, Y_OPT_PINION_0, Z_AXIS) * Rot(-90, 0, 0) * Rot(0, 0, rot_deg) * build_pinion_model()


def ref_motor(can_d=None, with_pinions=True):
    """Exact caliper-measured Tamiya PRO motor: 25.2x20.1x15.2 can, 9.95x8.9x2.4 red collar, Ø6.1x1.75 metal boss, 8.4x1.7 white block & 15.7mm brass tabs!"""
    can_d = v("CAN_D_MAX") if can_d is None else can_d
    L = v("CAN_L")
    y0 = Y_MOTOR_REDBELL
    can = ycyl(can_d, y0, y0 + L) & box(
        X_AXIS - can_d / 2 - 1, X_AXIS + can_d / 2 + 1, y0, y0 + L, Z_MOTOR_BOT, Z_MOTOR_TOP
    )
    rw, rh, rl = v("RED_COLLAR_W"), v("RED_COLLAR_H"), v("RED_COLLAR_L")
    wb_hw = v("TAB_WHITE_BLOCK_W") / 2.0      # 4.20 mm
    tab_hw = v("TAB_SPAN_OUTER") / 2.0        # 7.85 mm
    m = (
        can
        + rbox_z(X_AXIS - rw / 2, X_AXIS + rw / 2, y0 - rl, y0, Z_AXIS - rh / 2, Z_AXIS + rh / 2, 0.8)
        + ycyl(v("BOSS_D"), y0 + L, y0 + L + v("BOSS_L"))
        # True 8.40 mm wide x 1.70 mm deep central white translucent insulator block (Z = 6.70 .. 8.40 mm!)
        + box(X_AXIS - wb_hw, X_AXIS + wb_hw, y0 + 0.1, y0 + v("TAB_FROM_REAR"), Z_WHITE_BLOCK_BOT, Z_MOTOR_BOT + 0.1)
        # Exposed left (-) & right (+) yellow brass tabs (X = ±4.20 .. ±7.85 mm, Z = 7.95 .. 8.40 mm)
        + box(X_AXIS - tab_hw, X_AXIS + tab_hw, y0 + 0.5, y0 + v("TAB_FROM_REAR") - 0.5, Z_MOTOR_BOT - 0.45, Z_MOTOR_BOT + 0.1)
        + ycyl(2.0, y0 - v("SHAFT_R"), y0)
        + ycyl(2.0, y0 + L, y0 + L + v("SHAFT_F"))
    )
    if with_pinions:
        m = m + load_pinion() + optical_pinion()
    return m


def ref_tcrt(dx=0.0):
    """
    Caliper-measured 8-part 3D envelope of TCRT5000 (31.30 x 14.20 mm PCB, 3.50 mm -X pins, 4.60 mm Blue 3362 pot, 5.00 mm 90° DuPont):
    Supports arbitrary focus adjustment offset dx in [-1.65, +1.65] mm!
    """
    y0 = Y_OPT - v("TCRT_SENSOR_END")          # 5.575 mm
    x0 = X_TCRT_PCB_FACE + dx                  # 42.35 + dx
    x1 = x0 + 1.60
    zb, zt = Z_AXIS - v("TCRT_PCB_W") / 2, Z_AXIS + v("TCRT_PCB_W") / 2  # 8.90 .. 23.10 mm
    pcb = box(x0, x1, y0, y0 + v("TCRT_PCB_L"), zb, zt)
    head = box(X_TCRT_HEAD_FACE + dx, x0, Y_OPT - 5.05, Y_OPT + 5.05, Z_AXIS - 2.90, Z_AXIS + 2.90)
    front_pins_pos_x = box(x1, x1 + 2.90, y0 + 0.8, y0 + 9.4, zb + 0.8, zt - 0.8)
    blue_3362_pot = box(x1, x1 + v("TCRT_POT_H"), y0 + 9.7, y0 + 19.9, zb, zt)
    pot_pins_neg_x = box(x0 - v("TCRT_PIN_BACK"), x0, y0 + 10.0, y0 + 19.6, zb + 0.4, zt - 0.4)
    smd_leds = box(x1, x1 + 1.25, y0 + 20.1, y0 + 25.0, Z_AXIS - 4.3, Z_AXIS + 4.3)
    hdr_pins_neg_x = box(x0 - v("TCRT_PIN_BACK"), x0, y0 + 25.4, y0 + v("TCRT_PCB_L"), zb, zt)
    hdr_90_dupont = box(x1, x1 + v("TCRT_DUPONT_H") + 1.5, y0 + 25.4, y0 + 38.8, zb - 0.2, zt + 1.2)
    full = pcb + head + front_pins_pos_x + blue_3362_pot + pot_pins_neg_x + smd_leds + hdr_pins_neg_x + hdr_90_dupont
    return full, head


def ref_lsm6ds3():
    """LSM6DS3 (13.0 x 18.0 mm) on 4.40 mm standoffs (clears <=3.30 mm bottom pins + 17.50 mm straight DuPont above!)."""
    zf = Z_FLOOR
    pcb = box(LSM_XC - v("LSM_W") / 2, LSM_XC + v("LSM_W") / 2,
              LSM_YC - v("LSM_L") / 2, LSM_YC + v("LSM_L") / 2, zf + 4.45, zf + 6.05)
    bottom_pins = (
        box(LSM_XC - 3.2, LSM_XC + 2.5, LSM_YC - 2.8, LSM_YC + 2.8, zf + 1.5, zf + 4.45)
        + box(LSM_XC + 3.2, LSM_XC + 6.3, LSM_YC - 8.2, LSM_YC + 8.2, zf + 1.15, zf + 4.45)
    )
    dupont = box(LSM_XC + 3.0, LSM_XC + 6.4, LSM_YC - 8.2, LSM_YC + 8.2, zf + 6.05, zf + 6.05 + v("LSM_DUPONT_H"))
    return pcb + bottom_pins + dupont


def ref_internal_modules():
    """Caliper-verified 3D envelopes of all Right & Rear-Left modules including bottom solder pins, terminals & nuts!"""
    zf = Z_FLOOR
    return {
        # ESP32-S3 + 70.0 x 80.0 mm Green Screw-Terminal Breakout + 3.00 mm bottom through-hole solder pins!
        "MOD_ESP32_Breakout": (
            box(ESP_X0, ESP_X1, ESP_Y0, ESP_Y1, zf + 4.25, zf + 22.5)
            + box(ESP_X0 + 6.8, ESP_X1 - 6.8, ESP_Y0 + 6.8, ESP_Y1 - 6.8, zf + 1.25, zf + 4.25)
            + box(ESP_X0 + 1.2, ESP_X0 + 6.5, ESP_Y0 + 7.0, ESP_Y1 - 7.0, zf + 1.25, zf + 4.25)
            + box(ESP_X1 - 6.5, ESP_X1 - 1.2, ESP_Y0 + 7.0, ESP_Y1 - 7.0, zf + 1.25, zf + 4.25)
        ),
        # INA226 (19.3 x 21.3 mm) + Left Blue 2P Terminal + Right 90-deg 8P DuPont (total X span = 35.0 mm!)
        "MOD_INA226": (
            box(INA_PCB_X0, INA_PCB_X0 + v("INA226_W"), INA_YC - v("INA226_L") / 2, INA_YC + v("INA226_L") / 2, zf + 5.25, zf + 6.90)
            + box(INA_PCB_X0 - 1.2, INA_PCB_X0 + 6.6, INA_YC - 5.1, INA_YC + 5.1, zf + 6.90, zf + 16.5)
            + box(INA_PCB_X0 + 1.0, INA_PCB_X0 + 5.0, INA_YC - 4.2, INA_YC + 4.2, zf + 2.0, zf + 5.25)
            + box(INA_PCB_X0 + 16.5, INA_PCB_X0 - 1.2 + v("INA226_SPAN_X"), INA_YC - 10.2, INA_YC + 10.2, zf + 2.5, zf + 14.5)
        ),
        # HW-517 MOS #1 (34.0 x 17.0 mm on 4.40 mm center pedestal, 3.30 mm bottom pins + 17.50 mm vertical DuPont!)
        "MOD_MOS1": (
            box(MOS1_X0, MOS1_X1, MOS1_Y0, MOS1_Y1, zf + 4.45, zf + 6.05)
            + box(MOS1_X0, MOS1_X0 + 9.0, MOS1_Y0 + 0.8, MOS1_Y1 - 0.8, zf + 6.05, zf + 6.05 + 9.40)
            + box(MOS1_X0 + 0.5, MOS1_X0 + 8.8, MOS1_Y0 + 0.8, MOS1_Y1 - 0.8, zf + 1.15, zf + 4.45)
            + box(MOS1_X1 - 8.8, MOS1_X1 - 0.5, MOS1_Y0 + 0.8, MOS1_Y1 - 0.8, zf + 1.15, zf + 4.45)
            + box(MOS1_X1 - 5.5, MOS1_X1 - 0.5, MOS1_Y0 + 2.5, MOS1_Y1 - 2.5, zf + 6.05, zf + 6.05 + v("MOS_DUPONT_H"))
        ),
        # HW-517 MOS #2 (17.0 x 34.0 mm on 4.40 mm center pedestal, 3.30 mm bottom pins + 17.50 mm vertical DuPont!)
        "MOD_MOS2": (
            box(MOS2_X0, MOS2_X1, MOS2_Y0, MOS2_Y1, zf + 4.45, zf + 6.05)
            + box(MOS2_X0 + 0.8, MOS2_X1 - 0.8, MOS2_Y1 - 9.0, MOS2_Y1, zf + 6.05, zf + 6.05 + 9.40)
            + box(MOS2_X0 + 0.8, MOS2_X1 - 0.8, MOS2_Y0 + 0.5, MOS2_Y0 + 8.8, zf + 1.15, zf + 4.45)
            + box(MOS2_X0 + 0.8, MOS2_X1 - 0.8, MOS2_Y1 - 8.8, MOS2_Y1 - 0.5, zf + 1.15, zf + 4.45)
            + box(MOS2_X0 + 2.5, MOS2_X1 - 2.5, MOS2_Y0 + 0.5, MOS2_Y0 + 5.5, zf + 6.05, zf + 6.05 + v("MOS_DUPONT_H"))
        ),
        # Purple 3-Phase Schottky Rectifier (40.0 x 25.2 x 14.5 mm on 2.60 mm center pad + left/right solder joints!)
        "MOD_Rectifier": (
            box(5.5, 5.5 + v("RECT_L"), 105.2, 105.2 + v("RECT_W"), zf + 2.65, zf + 2.65 + v("RECT_H"))
            + box(5.8, 12.2, 105.8, 129.8, zf + 0.4, zf + 2.65)
            + box(38.8, 45.2, 105.8, 129.8, zf + 0.4, zf + 2.65)
        ),
        # 10W 1ΩJ Gold RX24 Resistor (measured 20.70 mm diagonal ears x 33.70 mm tip-to-tip axial lugs!)
        "MOD_10W_Resistor": (
            box(119.5, 119.5 + v("RES_EAR_W"), 13.5, 33.5, zf + 1.85, zf + 13.2)
            + box(127.8, 131.8, 23.5 - v("RES_LUG_SPAN") / 2, 23.5 + v("RES_LUG_SPAN") / 2, zf + 4.5, zf + 10.5)
        ),
        # 2x Panel-Mount 4mm Banana Socket Internal Tails (Ø12.8 mm M8 hex nut + 21.0 mm solder tail at Z = 20.00!)
        "MOD_Banana_Jacks": (
            ycyl(10.5, CASE_Y1 - 24.0, CASE_Y1 - WALL_OUT - 0.1, x=BANANA_X_POS, z=BANANA_Z)
            + ycyl(12.8, CASE_Y1 - 8.5, CASE_Y1 - WALL_OUT - 0.1, x=BANANA_X_POS, z=BANANA_Z)
            + ycyl(10.5, CASE_Y1 - 24.0, CASE_Y1 - WALL_OUT - 0.1, x=BANANA_X_NEG, z=BANANA_Z)
            + ycyl(12.8, CASE_Y1 - 8.5, CASE_Y1 - WALL_OUT - 0.1, x=BANANA_X_NEG, z=BANANA_Z)
        ),
    }


def assembly_parts(load=True, with_cover=True, clamp_open=False):
    sy = Y_SLIDER_LOAD_0 if load else Y_SLIDER_UNL_0
    sock_y = Y_SOCK_START_LOAD if load else Y_SOCK_START_UNL
    parts = {
        "01A_Modular_Base_Box": build_base_box_01a(),
        "01B_Modular_Motor_Cradle": build_motor_cradle_01b(),
        "02_VRail_Load_Slider": Pos(0, sy, 0) * build_slider(),
        "02B_Adjustable_VRail_Bar": build_vrail_gib(),
        "04_Flip_Snap_Motor_Clamp": clamp_rotated(95.0) if clamp_open else build_motor_keeper(preload_mm=0.0),
        "06_Floating_8T_Socket": place_socket_y(build_clutch_socket(), sock_y),
        "05_Flanged_Optical_Cap": place_cap_y(build_rear_cap(), Y_CAP_START),
        "07_DropIn_Kelvin_Contact_Block": build_contact_block(),
        "08_Slotted_TCRT5000_Bracket": build_tcrt_bracket(),
        "REF_2030_Brushless": ref_2030(load=load),
        "REF_PRO_Motor": ref_motor(),
        "REF_TCRT5000": ref_tcrt(dx=0.0)[0],
        "REF_LSM6DS3": ref_lsm6ds3(),
    }
    if with_cover:
        parts["03_Unified_Tech_Cover"] = build_top_cover()
    return parts


def assembly_compound(load=True, with_cover=True, clamp_open=False):
    children = []
    for name, shape in assembly_parts(load=load, with_cover=with_cover, clamp_open=clamp_open).items():
        shape.label = name
        children.append(shape)
    return Compound(children=children, label="Mini4WD_Motor_Dyno_R7_Modular_ZeroReprint")
