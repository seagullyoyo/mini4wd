---
name: bambu-fdm-dfam
description: >-
  Design-for-Additive-Manufacturing (DfAM) engineering system and automated
  layer-by-layer STL verification gate for Bambu Lab (拓竹 X1/P1/A1/H2D) FDM 3D
  printers. Activate BEFORE designing, modeling, modifying, or exporting any 3D
  printed mechanical part, enclosure, bracket, hinge, snap-fit, slider, or gear
  (.stl / .step / build123d / OpenSCAD / CadQuery) so every geometry choice
  accounts for Z-axis layer delamination, support-free overhangs, PEI bed
  orientation, nozzle line-width quantization, acoustic stiffness, and filament
  shrinkage tolerances.
---

# Bambu Lab FDM Design for Additive Manufacturing (`bambu-fdm-dfam`)

## Overview

FDM 3D printing builds parts layer by layer (`0.08–0.28 mm` Z steps, `0.42 mm` extrusion width on a standard `0.4 mm` nozzle). Most 3D-printed part failures—broken snap hooks, stringy sagged holes, scarred support surfaces, warped corners, resonant hollow buzzing, or tight bores that refuse to assemble—are caused by **injection-molding or CNC geometry habits that fight FDM layer physics**.

Use this skill **before writing a single line of CAD code** to lock in print orientation, load-path vs. layer-line alignment, zero-support geometry, and calibrated Bambu clearances—and **before delivering any `.stl`** to run the automated mesh & layer-physics gate ([scripts/audit_stl_dfam.py](./scripts/audit_stl_dfam.py)).

## Dependencies

- Pure Python 3 standard library (`python3` — **zero third-party pip/uv packages required**, works 100% offline inside any sandbox).
- Reference primitives, calibrated Bambu Lab tolerance tables, and slicer presets: [references/dfam_patterns_and_bambu_profiles.md](./references/dfam_patterns_and_bambu_profiles.md).

## Quick Start

```bash
# Audit an exported STL directory (enforces watertight=1, Z=0 flat bed, 0 floating islands, support-free overhangs)
python3 ~/.gemini/config/skills/bambu-fdm-dfam/scripts/audit_stl_dfam.py audit \
  --input ./exports \
  --max-overhang-deg 48 \
  --max-bridge-mm 10.0 \
  --output ./exports/dfam_audit_report.json
```

---

## Mandatory Pre-CAD Design Protocol (Decide Before Modeling)

Before constructing solids, explicitly decide and document these **6 DfAM choices** for every printable part:

### 1. Defeat Z-Axis Delamination (Align Tension & Flex into XY Loops)
- Inter-layer Z-bond strength is only **`35%–50%`** of continuous XY filament tensile strength.
- **Rule**: Cantilever snap hooks, compliant leaf springs, living detents, and pin-shear lugs **MUST** bend and carry tension in the **XY plane** (along continuous outer perimeter loops), **never** across Z layers.
- **Design Choice**: Choose the print bed face (`Z = 0`) *first*. Rotate U-clamps, C-clips, and snap brackets onto their flat side (`Rot(90, 0, 0)`) so every flexing cross-section is sliced as continuous unbroken XY wall loops. Add `R >= 0.8 mm` fillets (or `45°` gussets) at all cantilever roots.
- **Material Choice**: Never specify brittle PLA (especially matte/silk PLA) for snap-fits, detents, or motor mounts; specify **PETG** (or ASA/PA-CF for high heat).

### 2. Design for `Support = OFF` (Replace Overhangs with Self-Supporting Geometry)
Support structures leave rough scarred interfaces, trap material inside channels, and ruin dimensional tolerances. Eliminate supports geometrically:
- **Side-wall cutouts/ports (`width > 8 mm`)**: Replace flat horizontal lintels with a **`42°–45°` Gabled Roof (`人字屋脊顶`)** or gothic arch.
- **Horizontal round holes (`Ø > 6 mm`)**: Convert the top arc into a **`45°` Teardrop (`水滴孔`)** so the crown closes cleanly with zero sagging strands.
- **Elevated bosses, cable clips, or slider knobs on vertical walls**: Grow a **`45°` Chamfered Corbel (`斜坡牛腿`)** upward from the floor or shoulder (`0.00 mm²` mid-air overhang).
- **Internal undercuts & latch catches**: Angle upward ceilings at `<= 45°` from vertical (`>= 45°` from horizontal) instead of `90°` flat ledges.
- **Multi-part splitting**: If a part has unavoidable opposing overhangs, split it along a flat datum plane into 2 `Z = 0` support-free parts joined by countersunk `M3` screws or dovetails.

### 3. Exploit the Textured PEI Plate (`Z = 0`) & Avoid First-Layer Bridge Traps
- **Cosmetic Top Covers**: Design covers to print **`180°` upside-down (`Rot(180, 0, 0)`)** flat on Bambu's Textured PEI plate. The exterior top becomes a uniform factory-matte surface with zero visible step lines, while underside locating lips, stiffening ribs, LED light cones, and screw recesses grow naturally upward (`+Z`) with zero overhang.
- **FORBIDDEN on `Z = 0`**: Never cut wide, flat-roofed shallow pockets (`0.2–1.2 mm` deep, `span > 5 mm`, e.g., recessed foot-pad pockets or bottom text boxes with large islands) into the `Z = 0` face—layers 2–5 will bridge over bare air above the build plate and droop/string.
  - *Instead*: For adhesive foot-pad targets or bottom markings, cut a narrow **`45°` V-Groove Bullseye Ring** (`bottom width <= 0.8 mm`, `depth 0.4 mm`) so the center pad stays `100%` flush on `Z = 0` PEI.
  - *For bottom counterbores*: Use a `45°` conical chamfer or sequential bridge hole (slit width equal to screw thru-bore first, then perpendicular slit).
- **Bed Stability**: Keep `height / min(footprint_x, footprint_y) <= 3.5` and round sharp XY outer corners (`R >= 2–8 mm`) to suppress PETG/ASA corner-lifting warp.

### 4. Quantize to `0.4 mm` Nozzle Line Widths & Export Tolerance Ladders
- Standard Bambu `0.4 mm` nozzle extrudes `0.42 mm` walls (`0.40 mm` outer). Design thin walls and compliant springs at clean perimeter multiples (`0.84 mm` = 2 walls, `1.26 mm` = 3 walls, `1.68 mm` = 4 walls; structural shells `2.4–3.0 mm`) to prevent noisy gap-fill zigzags.
- **Precision Mating Parts (`< 0.15 mm` press-fits, D-shafts, involute gears/splines)**:
  1. Specify **`0.12 mm` layer height + `Arachne` wall generator + `40 mm/s` outer wall + `100%` infill**.
  2. Add a `0.4–0.6 mm × 45°` lead-in chamfer at the mouth of every press-fit bore/spline to prevent elephant's-foot interference and ease insertion.
  3. **Export a 3-Step Tolerance Ladder** (`tight / nominal / loose`, e.g., `CL002 / CL005 / CL008` at `±0.03 mm` for press-fits, or `CL018 / CL024 / CL030` at `±0.06 mm` for sliding splines). Three `1g` parts print in minutes and guarantee a perfect fit across any filament brand or humidity!

### 5. Compensate Plastic Panel Resonance & Stiffness
- Thin flat plastic spans (`> 60 mm`) act like `400–700 Hz` drumheads under motor/fan vibration.
- **Underside Stiffening Grid**: Add `2.4 mm`-wide ribs (`height ≈ 1.0–1.2 × plate_thickness`) on the hidden `+Z`-printed face to cut unsupported panel spans below `40 mm` (`8×–10×` higher bending stiffness for `< 5 g` filament).
- **Vibration-Bearing Bases**: Make motor/bearing pedestals thick monolithic blocks (`>= 12–18 mm`) sliced with **`4` wall loops + `25%–30% Gyroid` infill** (3D isotropic visco-elastic honeycomb with zero same-layer nozzle crossings), paired with soft elastomer/Poron feet on the base corners.

### 6. Pre-Orient Every Deliverable & Separate Assemblies Cleanly
- Every printable `.stl` **MUST** be exported already rotated into its optimal Bambu print orientation and shifted so `bbox.min.Z == 0.0000` (`orient_flat_for_bambu`), ready to drag straight into Bambu Studio without manual rotation.
- **Never** leave `00_Assembly_*.step` or reference hardware mockups mixed unmarked with printable `.stl` files—either place printable `.stl` files in a dedicated print folder or include a clear plate/slicer cheat-sheet stating which `.stl` files to print (grouped by color/layer-height plate).

---

## Utility Scripts

### `audit_stl_dfam.py` — Automated Mesh & Layer-Physics Verification Gate

Run [scripts/audit_stl_dfam.py](./scripts/audit_stl_dfam.py) after every STL export. All output is written to `--output` JSON; stdout prints a concise pass/fail summary, exiting with code `1` if any `FAIL` blocker is detected.

#### Subcommand 1: `audit` (Single STL or Directory of Printable STLs)
Checks every `.stl` for:
1. **Single-Shell Watertightness**: `is_watertight == True` and `body_count == 1` (catches trapped internal boolean voids `shells >= 2`, non-manifold cracks, or accidentally fused multi-part assemblies).
2. **Exact `Z = 0` Bed Placement & Stability**: `|z_min| <= 0.02 mm`, bed contact area `>= min_bed_area_mm2`, aspect ratio check.
3. **Zero Mid-Air Floating Islands**: Graph-scans connected vertex/plateau local Z-minima above `z_min + 0.25 mm` to catch any feature that begins printing in thin air (`100%` spaghetti blocker when `Support = OFF`).
4. **Overhang & Cliff Analysis**: Clusters downward-facing triangles exceeding `--max-overhang-deg` (default `48°` from vertical) and flags unsupported cliffs/bridges whose horizontal span exceeds `--max-bridge-mm` (default `10.0 mm`).
5. **`Z = 0` Shallow Pocket Bridge Trap**: Flags flat downward ceilings at `0.15–1.60 mm` above the build plate (`area > 25 mm²`) that droop over bare PEI.

```bash
uv run --with trimesh --with numpy \
  ~/.gemini/config/skills/bambu-fdm-dfam/scripts/audit_stl_dfam.py audit \
  --input ./exports \
  --max-overhang-deg 48 \
  --max-bridge-mm 10.0 \
  --min-bed-area-mm2 20.0 \
  --output ./exports/dfam_audit.json
```

#### Subcommand 2: `clearance` (Pairwise 3D Assembly Collision Check)
Computes exact triangle-mesh / bounding-box boolean intersection volumes across a directory or list of positioned assembly meshes to verify `0.0000 mm³` collision before printing.

```bash
uv run --with trimesh --with numpy \
  ~/.gemini/config/skills/bambu-fdm-dfam/scripts/audit_stl_dfam.py clearance \
  --inputs part_a.stl part_b.stl pcb_envelope.stl \
  --max-overlap-mm3 0.01 \
  --output ./exports/clearance_audit.json
```

---

## Common Mistakes to Avoid

1. **Internal Enclosed Flex Slots (`shells == 2`)**: Carving a compliant relief slot inside a block without opening at least one end to the exterior creates a detached internal void (`body_count == 2`), confusing slicers and trapping air/perimeters. Always break relief slots open into an adjacent pocket or exterior face.
2. **Modeling Only the Bare PCB Without Plugs/Tails**: A `32 mm` sensor PCB with right-angle header pins actually needs `+14–18 mm` of DuPont connector housing & wire-bend corridor; panel-mount `4 mm` banana jacks protrude `18–22 mm` inward. Always model full **connector + wire-bend 3D envelopes** during boolean collision checks.
3. **Printing Snap Hooks Upright or in Matte PLA**: An upright Z-layered hook snaps off on the 2nd cycle. Always orient hooks so the U-bend lies flat in `XY` and specify `PETG` with `>= 4` wall loops.
