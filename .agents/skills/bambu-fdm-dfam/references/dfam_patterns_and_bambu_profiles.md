# Bambu Lab FDM Geometry Primitives, Tolerance Tables & Slicer Profiles

Reference companion for `bambu-fdm-dfam`. Load this file when writing parametric CAD (`build123d` / `CadQuery` / `OpenSCAD`) or specifying Bambu Studio slicing settings.

---

## 1. Calibrated Bambu Lab (`0.4 mm` Nozzle, `X1 / P1 / A1 / H2D`) Clearance Table

Values verified on Bambu Lab Textured PEI with dried `PETG` and `PLA` (`0.20 mm` structural / `0.12 mm` precision):

| Joint / Feature Type | Radial Clearance (per side) | Diametral / Total Gap | Notes & DfAM Best Practice |
| :--- | :---: | :---: | :--- |
| **Interference Press-Fit on Metal Shaft (`Ø2.0 mm`)** | `+0.02 ~ +0.05 mm` | `Ø2.04 ~ Ø2.10 mm` | Export 3-step ladder (`0.02 / 0.05 / 0.08`); add `M2` radial set-screw (`Ø1.96 mm` pilot) for high torque. |
| **Micro Gear / Involute Spline Cap (No-Slip)** | `0.02 ~ 0.08 mm` | `0.04 ~ 0.16 mm` | Slice at `0.12 mm` + `Arachne` + `40 mm/s` outer wall; add `0.5 mm × 45°` mouth lead-in chamfer. |
| **Self-Centering Sliding Spline / Clutch Coupling** | `0.18 ~ 0.30 mm` | `0.36 ~ 0.60 mm` | Export `0.18 / 0.24 / 0.30 mm` ladder + `45°` pointed tooth tips for blind axial engagement. |
| **Smooth Linear V-Rail / Dovetail Slider** | `0.20 ~ 0.25 mm` | `0.40 ~ 0.50 mm` | `45°` V-rail self-centers laterally while printing at `0` overhang on both male & female rails! |
| **Recessed Flush Lid / Drop-In Cover Lip** | `0.22 ~ 0.28 mm` | `0.45 ~ 0.55 mm` | Leave `0.05 mm` Z-seat clearance so outer perimeter sits dead-flush. |
| **Drop-In PCB / Motor Cradle (Zero-Force)** | `0.15 ~ 0.25 mm` | `0.30 ~ 0.50 mm` | Add `3.0–3.5 mm` underside relief under through-hole PCB solder joints; relieve sharp inner corners (`Ø1.5 mm` dogbones). |
| **Self-Threading Plastic Pilot Bore (`PETG`, no brass insert)** | — | `M2`: `Ø1.75–1.90 mm`<br>`M2.5`: `Ø2.20 mm`<br>`M3`: `Ø2.60–2.70 mm` | Boss outer diameter `>= 2.4 × screw_d` (e.g., `Ø7.5–8.0 mm` for `M3`) so hoop stress never splits layers. |
| **Free-Turning Screw Thru-Hole / Hinge Knuckle** | — | `M2.5`: `Ø2.75 mm`<br>`M3`: `Ø3.35–3.40 mm` | For `M3` horizontal hinge: `Ø2.85 mm` self-threading in stationary outer ears + `Ø3.35 mm` free bore in moving center knuckle. |

---

## 2. Reusable Zero-Support `build123d` Primitives (Algebra Mode)

### A. Pre-Orient Any Solid Flat onto `Z = 0` for Bambu Studio
```python
from build123d import Pos, Rot

def orient_flat_for_bambu(shape, rot_xyz=(0, 0, 0)):
    """Rotate part into optimal layer-strength/surface attitude and shift min.Z to exact 0.0000."""
    rx, ry, rz = rot_xyz
    s = Rot(rx, ry, rz) * shape if any(rot_xyz) else shape
    bb = s.bounding_box()
    cx = 0.5 * (bb.min.X + bb.max.X)
    cy = 0.5 * (bb.min.Y + bb.max.Y)
    return Pos(-cx, -cy, -bb.min.Z) * s
```

### B. `42°–45°` Gabled Wall Window (Zero-Support Wide Port, e.g., Dual USB-C)
```python
from build123d import Polygon, Pos, Rot, extrude

def gabled_window_y(xc, width, z_bot, z_wall_top, y0, y1, roof_angle_deg=42.0):
    """Support-free rectangular port along Y with a self-supporting pitched roof."""
    import math
    hw = width / 2.0
    peak_rise = hw * math.tan(math.radians(roof_angle_deg))
    pts = [
        (xc - hw, z_bot),
        (xc + hw, z_bot),
        (xc + hw, z_wall_top),
        (xc, z_wall_top + peak_rise),
        (xc - hw, z_wall_top),
    ]
    prism = extrude(Polygon(*pts, align=None), amount=y1 - y0, dir=(0, 0, 1))
    return Pos(0, y1, 0) * Rot(90, 0, 0) * prism
```

### C. Horizontal Teardrop Hole Along Y (Zero-Sag Bore `Ø > 6 mm`)
```python
import math
from build123d import Cylinder, Polygon, Pos, Rot, extrude

def teardrop_hole_y(xc, zc, diameter, y0, y1):
    """Horizontal bore along Y with a 45-deg pointed crown so top layers never sag."""
    r = diameter / 2.0
    s = r * math.sqrt(0.5)
    cyl = Pos(xc, (y0 + y1) / 2, zc) * Rot(90, 0, 0) * Cylinder(r, y1 - y0)
    crown_pts = [(xc - s, zc + s), (xc + s, zc + s), (xc, zc + r * math.sqrt(2.0))]
    crown = Pos(0, y1, 0) * Rot(90, 0, 0) * extrude(Polygon(*crown_pts, align=None), amount=y1 - y0, dir=(0, 0, 1))
    return cyl + crown
```

### D. `Z = 0` Bullseye V-Groove Ring (Zero-Bridge Adhesive Foot-Pad Target)
```python
from build123d import Cone, Pos

def bullseye_foot_ring(fx, fy, z_bot, target_d=16.0, depth=0.40):
    """45-deg annular V-groove on Z=z_bot: zero air bridging, keeps full PEI center adhesion."""
    r = target_d / 2.0
    outer_c = Pos(fx, fy, z_bot + depth / 2) * Cone(r + depth + 0.05, r, depth + 0.02)
    inner_c = Pos(fx, fy, z_bot + depth / 2) * Cone(r - depth - 0.05, r, depth + 0.02)
    return outer_c - inner_c  # subtract from chassis!
```

### E. Horizontal `45°` Self-Centering V-Rail Pair (Zero-Support Linear Guide)
```python
from build123d import Polygon, Pos, Rot, extrude

def v_rail_y(y0, y1, xc, hw_base, tip_out, z_mid):
    """Symmetric 45-deg lateral V-ribs along Y: zero support for both slider and channel."""
    pts = [
        (xc - hw_base, z_mid - tip_out),
        (xc - hw_base - tip_out, z_mid),
        (xc - hw_base, z_mid + tip_out),
        (xc + hw_base, z_mid + tip_out),
        (xc + hw_base + tip_out, z_mid),
        (xc + hw_base, z_mid - tip_out),
    ]
    prism = extrude(Polygon(*pts, align=None), amount=y1 - y0, dir=(0, 0, 1))
    return Pos(0, y1, 0) * Rot(90, 0, 0) * prism
```

---

## 3. Bambu Studio Slicing Matrix (Include in User Print Hand-off)

Always group exported `.stl` files into minimal build plates by filament & layer height, and give the user exact Bambu Studio overrides:

| Part Class | Filament | Layer Height | Wall Loops | Infill | Special Overrides (`Support = OFF` for all!) |
| :--- | :--- | :---: | :---: | :--- | :--- |
| **Vibration-Damped Unibody / Motor Base** | Matte Black / Space Gray **PETG** | `0.20 mm` | **`4`** | **`25%–30% Gyroid`** | `Gyroid` avoids nozzle cross-scraping and maximizes mechanical damping. |
| **Cosmetic Flush Top Cover (Pre-Flipped `180°`)** | Space Gray **PETG** | `0.20 mm` | `3–4` | `25% Gyroid` | Place flat on **Textured PEI** plate; underside grid ribs print upward free. |
| **Compliant Snap-Clamp / Detent Slider** | Accent **PETG** *(never brittle PLA!)* | `0.20 mm` | **`4`** | `25%–30% Gyroid` | Pre-oriented so flexing hooks run along continuous **XY** wall loops. |
| **Micro Gears / Splines / Press-Fit Caps** | Wear-resistant **PETG** (or White PLA for optical contrast) | **`0.12 mm`** | `3–4` | **`100%` Rectilinear** | **Wall generator = `Arachne`**, **Outer wall speed = `40 mm/s`**, print 3-step `CL` ladder together. |
