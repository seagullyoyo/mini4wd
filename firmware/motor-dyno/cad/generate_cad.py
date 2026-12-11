#!/usr/bin/env python3
"""
Export every R7 ("Dyno Studio R7 — Modular Zero-Reprint Edition") deliverable of the MINI4WD Motor Dyno into ./exports:

  - 11 NEW STLs to send directly to the user's friend for Bambu printing (in ./exports/发给朋友打印这11个STL/):
      01A_Modular_Base_Box.stl                (x1, 146 x 138 x 39 mm — fits A1 mini / A1 / P1S / X1C, 0 supports)
      01B_Modular_Motor_Cradle.stl            (x1, 22g modular motor cradle, LEFT [-] / RIGHT [+], 0 supports)
      02B_Adjustable_VRail_Bar.stl            (x1, 5g slotted right V-rail locking bar for reused blue 02 slider)
      03_Unified_Tech_Cover.stl               (x1, pre-flipped upside-down flat on PEI, 0 supports)
      04A_Motor_Clamp_Std.stl                 (x1, 2g pre-laid side-flat, standard 0.45mm leaf-spring preload)
      04B_Motor_Clamp_Tight.stl               (x1, 2g pre-laid side-flat, tight 0.85mm leaf-spring preload)
      05_Flanged_Optical_Cap_CL002/005/008.stl (x1 each, white PLA/PETG, Ø18.0mm new optical cap, 0.12mm layer)
      07_DropIn_Kelvin_Contact_Block.stl      (x1, 3g open-desk pre-solderable contact block w/ firewall & silicone core)
      08_Slotted_TCRT5000_Bracket.stl         (x1, 5g zero-thin-wall slotted focus bracket w/ wire archway)

  - 4 REUSED backup STLs (user's existing R5 prints fit 100% without reprinting — stored in ./exports/备用_旧件直用免重打/):
      02_VRail_Load_Slider.stl                (reuses user's blue triangular V-rail slider + mounted 2030 motor!)
      06_Floating_8T_Socket_CL018/024/030.stl (reuses user's 3 white high-collar 8T floating sockets!)

  - Full 3D STEP models for every part + 3 full assemblies:
      00_Assembly_LOAD.step / 00_Assembly_UNLOADED.step / 00_Assembly_OPEN_CLAMP.step

  - Formal 1:1 A3 Engineering Drawings & Layout Blueprints (PDF + PNG):
      MD-00_Assembly_Sections.pdf/.png          (LOAD vs UNLOADED coaxial Y-Z cross-sections + Reprint/Reuse BOM)
      MD-01_Chassis_And_Slider_Drawing.pdf/.png (Motor Clamp X-Z section + V-Rail 02+02B X-Z section + 146x138 Top View)
      Workstation_Integration_Layout.pdf/.png   (1:1 146x138mm 10-module caliper pin-relief & >6.2mm wire-gutter layout)
      Isometric_3D_CAD_Preview.pdf/.png         (Clamp OPEN loading state vs Clamp CLOSED run state)
"""

import datetime
import os
import shutil
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
os.environ.setdefault("MPLCONFIGDIR", "/tmp/mpl-cache")

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import PathPatch, Rectangle
from matplotlib.path import Path as MplPath

from build123d import Plane, Pos, Rot, export_step, export_stl, section

import dyno_geometry as g
import dyno_params as dp

v = dp.v
OUT_DIR = HERE / "exports"
FINAL = dp.is_final()
REV = "R7-MODULAR-FINAL" if FINAL else "R7-DRAFT"
TODAY = datetime.date.today().isoformat()

plt.rcParams["font.sans-serif"] = ["PingFang SC", "Hiragino Sans GB", "Arial Unicode MS", "DejaVu Sans"]
plt.rcParams["axes.unicode_minus"] = False
plt.rcParams["hatch.linewidth"] = 0.35

SHEET_W, SHEET_H = 420.0, 297.0
LW_VIS, LW_HID, LW_THIN = 0.7, 0.35, 0.3


def new_sheet():
    fig = plt.figure(figsize=(SHEET_W / 25.4, SHEET_H / 25.4))
    ax = fig.add_axes([0, 0, 1, 1])
    ax.set_xlim(0, SHEET_W)
    ax.set_ylim(0, SHEET_H)
    ax.set_aspect("equal")
    ax.axis("off")
    ax.add_patch(Rectangle((0.3, 0.3), SHEET_W - 0.6, SHEET_H - 0.6, fill=False, lw=0.4))
    ax.add_patch(Rectangle((16, 5), SHEET_W - 21, SHEET_H - 10, fill=False, lw=1.2))
    return fig, ax


def watermark(ax):
    if FINAL:
        return
    ax.text(SHEET_W / 2, SHEET_H / 2, "草稿 DRAFT · 尺寸待实测",
            fontsize=40, color="#d62728", alpha=0.16, ha="center", va="center", rotation=22, zorder=50)


def _edge_pts(e, n_curve=28):
    try:
        is_line = e.geom_type.name == "LINE"
    except Exception:
        is_line = False
    n = 1 if is_line else n_curve
    return [e.position_at(i / n) for i in range(n + 1)]


def draw_proj(ax, edges, ox, oy, lw=LW_VIS, ls="-", color="k"):
    for e in edges:
        pts = _edge_pts(e)
        ax.plot([ox + p.X for p in pts], [oy + p.Y for p in pts], color=color, lw=lw, ls=ls,
                solid_capstyle="round", zorder=5)


def project(shape, origin, up):
    return shape.project_to_viewport(origin, viewport_up=up, look_at=(0, 0, 0))


def _loop(wire, fn, n=320):
    pts = [fn(wire.position_at(i / n)) for i in range(n)]
    area = 0.5 * sum(pts[i][0] * pts[(i + 1) % n][1] - pts[(i + 1) % n][0] * pts[i][1] for i in range(n))
    return pts, area


def fill_section(ax, faces, fn, ox, oy, hatch="////", fc="none", ec="k", lw=0.55, zorder=4):
    for f in faces:
        verts, codes = [], []
        loops = [(f.outer_wire(), True)] + [(w, False) for w in f.inner_wires()]
        for w, outer in loops:
            pts, area = _loop(w, fn)
            if (area < 0) == outer:
                pts = pts[::-1]
            pts = [(ox + x, oy + y) for x, y in pts]
            verts += pts + [pts[0]]
            codes += [MplPath.MOVETO] + [MplPath.LINETO] * (len(pts) - 1) + [MplPath.CLOSEPOLY]
        ax.add_patch(PathPatch(MplPath(verts, codes), fc=fc, ec=ec, lw=lw, hatch=hatch, zorder=zorder))


def arrow2(ax, p0, p1, lw=0.4):
    ax.annotate("", xy=p1, xytext=p0, arrowprops=dict(arrowstyle="<|-|>", lw=lw, color="k",
                                                      mutation_scale=5, shrinkA=0, shrinkB=0), zorder=6)


def dim_h(ax, x0, x1, yf0, yf1, yl, text, fs=6.8):
    for x, yf in ((x0, yf0), (x1, yf1)):
        d = 1.2 if yl > yf else -1.2
        ax.plot([x, x], [yf + (0.8 if yl > yf else -0.8), yl + d], color="k", lw=LW_THIN, zorder=6)
    arrow2(ax, (x0, yl), (x1, yl))
    ax.text((x0 + x1) / 2, yl + 0.5, text, ha="center", va="bottom", fontsize=fs, zorder=7,
            bbox=dict(fc="white", ec="none", pad=0.15))


def dim_v(ax, y0, y1, xf0, xf1, xl, text, fs=6.8, side="left"):
    for y, xf in ((y0, xf0), (y1, xf1)):
        d = 1.2 if xl > xf else -1.2
        ax.plot([xf + (0.8 if xl > xf else -0.8), xl + d], [y, y], color="k", lw=LW_THIN, zorder=6)
    arrow2(ax, (xl, y0), (xl, y1))
    ax.text(xl - 0.6 if side == "left" else xl + 0.6, (y0 + y1) / 2, text,
            ha="right" if side == "left" else "left", va="center", rotation=90, fontsize=fs, zorder=7,
            bbox=dict(fc="white", ec="none", pad=0.15))


def leader(ax, xy, txy, text, fs=6.6, ha="left"):
    ax.annotate(text, xy=xy, xytext=txy, fontsize=fs, ha=ha, va="center", zorder=7,
                arrowprops=dict(arrowstyle="-|>", lw=0.4, color="k", mutation_scale=5, shrinkA=0, shrinkB=0),
                bbox=dict(fc="white", ec="none", pad=0.2))


def centerline_h(ax, x0, x1, y):
    ax.plot([x0, x1], [y, y], color="#c0392b", lw=0.35, ls=(0, (8, 2, 1.5, 2)), zorder=6)


def title_block(ax, name, number, material, finish, qty, scale="1:1"):
    x0, y0, w, h = 235.0, 5.0, 180.0, 50.0
    ax.add_patch(Rectangle((x0, y0), w, h, fill=False, lw=1.0))
    rows = [y0 + h - 12.5, y0 + h - 21.8, y0 + h - 31.1, y0 + h - 40.4]
    for yy in rows:
        ax.plot([x0, x0 + w], [yy, yy], color="k", lw=0.45)
    ax.plot([x0 + 90, x0 + 90], [y0, y0 + h - 12.5], color="k", lw=0.45)
    ax.text(x0 + 4, y0 + h - 6.2, name, fontsize=10.4, va="center", fontweight="bold")
    ax.text(x0 + w - 4, y0 + h - 6.2, f"{number}  {REV}", fontsize=8.4, va="center", ha="right")
    cells = [
        ("材料", material), ("打印建议", finish), ("数量", qty), ("比例", scale),
        ("单位", "mm"), ("状态", "R7 分体零返工正式版"), ("日期", TODAY), ("项目", "Mini4WD 测功台 R7"),
    ]
    for i, (k, val) in enumerate(cells):
        col = i % 2
        row = i // 2
        yy = rows[row] - 4.6
        xx = x0 + 3 + col * 90
        ax.text(xx, yy, k, fontsize=6.2, va="center", color="#444")
        ax.text(xx + 22, yy, val, fontsize=7.0, va="center")


def table(ax, x0, y_top, cols, rows, fs=5.5, row_h=4.4, title=None):
    widths = [c[1] for c in cols]
    total = sum(widths)
    y = y_top
    if title:
        ax.text(x0, y + 1.4, title, fontsize=7.6, fontweight="bold", va="bottom")
    ax.add_patch(Rectangle((x0, y - row_h), total, row_h, fc="#eef2f4", ec="k", lw=0.45))
    cx = x0
    for hdr, w in cols:
        ax.text(cx + 1.0, y - row_h / 2, hdr, fontsize=fs, va="center", fontweight="bold")
        cx += w
    y -= row_h
    for r in rows:
        ax.add_patch(Rectangle((x0, y - row_h), total, row_h, fill=False, ec="k", lw=0.3))
        cx = x0
        for (_, w), cell in zip(cols, r):
            ax.text(cx + 1.0, y - row_h / 2, str(cell), fontsize=fs, va="center")
            cx += w
        y -= row_h
    cx = x0
    for w in widths[:-1]:
        cx += w
        ax.plot([cx, cx], [y_top, y], color="k", lw=0.3)
    return y


def save(fig, stem):
    fig.savefig(OUT_DIR / f"{stem}.pdf")
    fig.savefig(OUT_DIR / f"{stem}.png", dpi=180)
    plt.close(fig)


PART_STYLE = {
    "01A_Modular_Base_Box": dict(fc="#e8eef2", hatch="////", ec="#223"),
    "01B_Modular_Motor_Cradle": dict(fc="#ffe5cc", hatch="", ec="#b45309"),
    "02_VRail_Load_Slider": dict(fc="#bae6fd", hatch="", ec="#0284c7"),
    "02B_Adjustable_VRail_Bar": dict(fc="#fdba74", hatch="", ec="#c2410c"),
    "03_Unified_Tech_Cover": dict(fc="#d9d2e9", hatch="", ec="#5b3f8c"),
    "04_Flip_Snap_Motor_Clamp": dict(fc="#f5b7b1", hatch="", ec="#c0392b"),
    "06_Floating_8T_Socket": dict(fc="#fde9c9", hatch="xxx", ec="#b26b00"),
    "05_Flanged_Optical_Cap": dict(fc="#fde9c9", hatch="xxx", ec="#b26b00"),
    "07_DropIn_Kelvin_Contact_Block": dict(fc="#fff2cc", hatch="", ec="#7f6000"),
    "08_Slotted_TCRT5000_Bracket": dict(fc="#e9d5ff", hatch="", ec="#6d28d9"),
    "REF_2030_Brushless": dict(fc="#cfe2f3", hatch="", ec="#1f4e79"),
    "REF_PRO_Motor": dict(fc="#d9ead3", hatch="", ec="#38761d"),
    "REF_TCRT5000": dict(fc="#9fc5e8", hatch="", ec="#0b5394"),
    "REF_LSM6DS3": dict(fc="#ead1dc", hatch="", ec="#741b47"),
}


# ============================================================================
# Sheet MD-00: Coaxial Y-Z Longitudinal Cross-Sections (LOAD & UNLOADED) + BOM
# ============================================================================
def sheet_assembly():
    fig, ax = new_sheet()
    sec_plane = Plane.YZ.offset(g.X_AXIS)
    stations = (
        (True,  "负载工位 LOAD：复用旧蓝三角棱滑台前推「咔哒」→ 旧白 8T 齿套包合紫齿（轴向留 1.0mm 空隙零顶推）"),
        (False, "空载工位 UNLOADED：滑台后拉「咔哒」脱开（净空 3.3mm）→ 01B 独立马达座 + 07 预焊导电座 + 04 窄弹扣"),
    )
    for row, (load, label) in enumerate(stations):
        ox, oy = 26.0, 218.0 - row * 93.0
        parts = g.assembly_parts(load=load, with_cover=True, clamp_open=False)
        for name, shape in parts.items():
            sty = PART_STYLE[name]
            try:
                sec = section(shape, section_by=sec_plane)
            except Exception:
                continue
            faces = sec.faces()
            if faces:
                fill_section(ax, faces, lambda p: (p.Y, p.Z), ox, oy, hatch=sty["hatch"] or None,
                             fc=sty["fc"], ec=sty["ec"], lw=0.45, zorder=3 if name.startswith("01A") else 4)
        centerline_h(ax, ox - 5, ox + g.CASE_Y1 + 5, oy + g.Z_AXIS)
        ax.text(ox - 3, oy + 43, label, fontsize=7.9, fontweight="bold")
        leader(ax, (ox + g.Y_CAP_START + 1.5, oy + g.Z_AXIS + 8.8), (ox - 2, oy + 35),
               "05 直径18 拔帽沿测速帽")
        leader(ax, (ox + g.Y_BRIDGE, oy + 28.0), (ox + g.Y_BRIDGE + 16, oy + 36),
               "04A/04B 窄版正锁弹性压扣 (2g)")
        if not load:
            dim_h(ax, ox + g.Y_SLIDER_LOAD_0, ox + g.Y_SLIDER_UNL_0, oy + 4, oy + 4, oy - 15,
                  "咔哒双档行程 %.1f mm" % g.STROKE)

    rows = [
        ("01A", "分体主控大底盒 (146×138)", "1 [新打]", "PETG 0.20mm", "左固定V槽+70×80绿板双6mm进线沟+1圆1腰容差柱"),
        ("01B", "独立同轴马达座 (22g)", "1 [新打]", "PETG 0.20mm", "3×M3×8沉头同轴键槽·12.4mm红盖槽·左－右＋标号"),
        ("02B", "可调右燕尾压条 (5g)", "1 [新打]", "PETG 0.20mm", "2×M3×16平底圆头锁腰孔·左挂右压直配旧蓝滑台!"),
        ("03",  "一体全包防振顶盖", "1 [新打]", "PETG 0.20mm", "预倒放免支撑·4×M3×8沉头·兼容光耦±1.65mm调焦"),
        ("04A/B", "6.8mm窄正锁弹扣(松/紧)", "各1[新打]", "PETG 侧躺4墙", "内置S弹性压弓+0°防脱锁钩·同盘打2枚双保险(各2g)"),
        ("05",  "直径18 拔帽沿测速白帽", "3 [新打]", "白色 0.12mm", "CL002/005/008·外推光耦避开焊针·离红凸台1.75mm"),
        ("07",  "桌面预焊独立导电小座(3g)", "1 [新打]", "PETG 0.20mm", "9.5mm深槽避白块·硅胶皮助弹·实体墙隔离红前黑后线"),
        ("08",  "腰孔调焦光耦支座 (5g)", "1 [新打]", "PETG 0.20mm", "跨线拱门+防转导轨·1×M3×16圆头调焦·全焊针零薄壁"),
        ("02",  "三角棱无刷滑台 (旧蓝件)", "0 [直用]", "免拆直接复用!", "手头已装2030电机的旧蓝色三角棱滑台100%直接装入"),
        ("06",  "2030浮动8T齿套 (旧白件)", "0 [直用]", "免拆直接复用!", "手头已打印的3颗白色高筒8T齿套尺寸未变直接复用"),
    ]
    table(ax, 198, 165, [("件号", 13), ("零件名称", 39), ("打印需求", 16), ("推荐切片", 24), ("R7 分体零返工核心工程说明", 118)],
          rows, fs=5.35, row_h=4.35, title="R7 (分体零返工正式版) 打印与旧件复用总表（发朋友仅需打新件 11 个 STL）")

    ax.text(22, 50,
            "R7 分体零返工版核心保障：\n"
            "1. 旧件免拆直用：完美保留 02 三角棱滑台同轴坐标，左固定 V 槽 + 右 02B 可调燕尾压条（单上斜面下压定位），既可从上方左挂右压放入，也可拆 01B 从前口水平推入。\n"
            "2. 100% 卡尺实测零猜测：ESP32 绿板 70×80×3mm 焊针（左右各 >6.2mm 进线沟）、马达白块 8.4×1.7mm 与左－右＋极性、TCRT5000 31.3×14.2×3.5mm 焊针全部实测核准。\n"
            "3. 全机公差隔离：马达座(01B)、燕尾条(02B)、压扣(04A/B)、导电座(07)、光耦座(08)全部分体可调/几克快换，大底盒 01A 与顶盖 03 永不报废！",
            fontsize=6.2, va="top", linespacing=1.45)
    title_block(ax, "马达测功台 R7 分体总装剖视图", "MD-00", "PETG 免支撑直打", "分体可调零返工", "1 套")
    watermark(ax)
    save(fig, "MD-00_Assembly_Sections")


# ============================================================================
# Sheet MD-01: Dual Transverse Cross-Sections (Motor Clamp + V-Rail 02B) & Top
# ============================================================================
def sheet_core(base_01a):
    fig, ax = new_sheet()
    W, D = g.CASE_X1 - g.CASE_X0, g.CASE_Y1 - g.CASE_Y0

    # Top-Left: Transverse X-Z section at Y = 32.8 mm (01B Motor Cradle + 04 Positive-Lock Clamp + 08 TCRT)
    ox1, oy1 = 28.0, 224.0
    xz_clamp = Plane(origin=(0, g.Y_BRIDGE, 0), x_dir=(1, 0, 0), z_dir=(0, 1, 0))
    for name, shape in g.assembly_parts(load=True, with_cover=True, clamp_open=False).items():
        sty = PART_STYLE[name]
        try:
            sec = section(shape, section_by=xz_clamp)
        except Exception:
            continue
        faces = sec.faces()
        if faces:
            fill_section(ax, faces, lambda p: (p.X, p.Z), ox1, oy1, hatch=sty["hatch"] or None,
                         fc=sty["fc"], ec=sty["ec"], lw=0.48, zorder=3 if name.startswith("01A") else 4)
    ax.text(ox1 + W / 2, oy1 + 41, "剖面 A-A (Y=32.8mm)：01B 同轴键槽马达座 + 04 正锁S弹弓压扣 + 08 调焦光耦座",
            fontsize=8.2, ha="center", fontweight="bold")
    leader(ax, (ox1 + 1.5, oy1 + g.Z_LATCH_CEIL), (ox1 - 4.0, oy1 + 31.0), "0°平顶防脱锁台\n(外拨一秒解锁)", ha="right")
    leader(ax, (ox1 + g.X_AXIS, oy1 + 3.2), (ox1 + 20.5, oy1 - 15.0), "01A<->01B 齐平分体基准面", ha="center")

    # Top-Right: Transverse X-Z section at Y = 72.0 mm (Reused Blue 02 Triangular V-Rail Slider + 02B Adjustable Bar + ESP32 70x80!)
    ox2, oy2 = 224.0, 224.0
    xz_vrail = Plane(origin=(0, 72.0, 0), x_dir=(1, 0, 0), z_dir=(0, 1, 0))
    for name, shape in g.assembly_parts(load=False, with_cover=True, clamp_open=False).items():
        sty = PART_STYLE[name]
        try:
            sec = section(shape, section_by=xz_vrail)
        except Exception:
            continue
        faces = sec.faces()
        if faces:
            fill_section(ax, faces, lambda p: (p.X, p.Z), ox2, oy2, hatch=sty["hatch"] or None,
                         fc=sty["fc"], ec=sty["ec"], lw=0.48, zorder=3 if name.startswith("01A") else 4)
    # Overlay ESP32 & MOS2 reference cross-sections at Y=72.0!
    mods = g.ref_internal_modules()
    for mkey, mfc in (("MOD_MOS2", "#fef3c7"), ("MOD_ESP32_Breakout", "#bbf7d0")):
        sec = section(mods[mkey], section_by=xz_vrail)
        if sec.faces():
            fill_section(ax, sec.faces(), lambda p: (p.X, p.Z), ox2, oy2, hatch=None, fc=mfc, ec="#166534", lw=0.45, zorder=5)
    ax.text(ox2 + W / 2, oy2 + 41, "剖面 B-B (Y=72.0mm)：旧蓝三角棱滑台左挂右压(02B) + ESP32 左右双 >6.2mm 进线沟",
            fontsize=8.2, ha="center", fontweight="bold")
    leader(ax, (ox2 + 5.2, oy2 + 7.6), (ox2 - 2.0, oy2 + 33.0), "左固定基准45°V槽", ha="left")
    leader(ax, (ox2 + 36.8, oy2 + 9.0), (ox2 + 38.0, oy2 + 35.0), "02B 可调燕尾压条\n(M3×16平底圆头锁紧)", ha="center")
    leader(ax, (ox2 + 101.8, oy2 - 2.0), (ox2 + 101.8, oy2 - 15.0), "ESP32 四角4.2mm高台(避3.0mm焊针)", ha="center")

    # Bottom-Left: 1:1 Top Projection of 01A Modular Base Box (146 x 138 mm)
    tx, ty = 28.0, 56.0
    vis_t, _ = project(base_01a, (0, 0, 500), (0, 1, 0))
    draw_proj(ax, vis_t, tx, ty, lw=0.46)
    dim_h(ax, tx, tx + W, ty + D, ty + D, ty + D + 5.5, "总宽 %.1f mm (拓竹 A1 mini 180mm 平台余 34mm)" % W)
    dim_v(ax, ty, ty + D, tx, tx, tx - 7.5, "总深 %.1f mm" % D)
    ax.text(tx + W / 2, ty - 6.5, "01A 分体主控大底盒 1:1 俯视图 (146.0 × 138.0 × 39.0 mm)", fontsize=8.0, ha="center", fontweight="bold")

    notes = [
        "【发给打印朋友的清晰清单 — 仅需打印以下 11 个新 STL（全部免支撑 Support = OFF）】",
        "  已专门打包在 exports/发给朋友打印这11个STL/ 文件夹，直接整包发给朋友即可：",
        "  1. 主体大件（PETG · 0.20mm 层高 · 4 层墙 · 25% Gyroid 填充 · 支撑：关）：",
        "     • 01A_Modular_Base_Box.stl × 1       • 03_Unified_Tech_Cover.stl × 1 (已预倒放)",
        "  2. 分体可调快装模块（撞色 PETG · 0.20mm 层高 · 4 层墙 · 30% 填充 · 支撑：关 · 可合为一盘）：",
        "     • 01B_Modular_Motor_Cradle.stl × 1   • 02B_Adjustable_VRail_Bar.stl × 1",
        "     • 04A_Motor_Clamp_Std.stl × 1        • 04B_Motor_Clamp_Tight.stl × 1 (松/紧双保险)",
        "     • 07_DropIn_Kelvin_Contact_Block.stl × 1  • 08_Slotted_TCRT5000_Bracket.stl × 1",
        "  3. 直径18 测速白帽（白色 PLA/PETG · 0.12mm 精细层高 + Arachne + 100% 填充 · 支撑：关）：",
        "     • 05_Flanged_Optical_Cap_CL002 / CL005 / CL008.stl 各 1 个",
        "",
        "【您手头直接复用、无需麻烦朋友重打的旧件】",
        "  • 旧蓝色三角棱滑台 02（连已装好的 2030 无刷电机） + 旧白色高筒 06 浮动齿套 × 1",
    ]
    ax.text(204, 184, "\n".join(notes), fontsize=6.55, va="top", linespacing=1.52)
    title_block(ax, "双横剖面与 146×138 主底盒图", "MD-01", "PETG 免支撑", "分体去象脚直装", "1 套")
    watermark(ax)
    save(fig, "MD-01_Chassis_And_Slider_Drawing")


# ============================================================================
# Sheet MD-02: 1:1 Internal 10-Module Caliper Pin-Relief & Wire-Gutter Layout
# ============================================================================
def sheet_layout():
    fig, ax = new_sheet()
    ox, oy = 42.0, 76.0
    asm_open = g.assembly_compound(load=True, with_cover=False, clamp_open=False)
    vis, _ = project(asm_open, (0, 0, 500), (0, 1, 0))
    draw_proj(ax, vis, ox, oy, lw=0.45)

    vis_lid, _ = project(g.build_top_cover(), (0, 0, 500), (0, 1, 0))
    draw_proj(ax, vis_lid, ox, oy, lw=0.40, ls="--", color="#5b3f8c")

    zones = [
        ((0.4, 26.2, 36.8, 43.7),     "#ffedd5", "01B 独立马达座(22g)\n左[－]·右[＋]·3×M3×8"),
        ((11.6, 15.3, 38.0, 25.7),    "#e0f2fe", "07导电座:红前/黑后"),
        ((33.7, 45.0, 39.9, 99.6),    "#fed7aa", "02B\n燕尾条\n(5g)"),
        ((39.4, 4.6, 55.2, 38.4),     "#ede9fe", "08 调焦光耦座\n(±1.65mm腰孔)"),
        ((61.8, 4.5, 96.8, 25.8),     "#eef6fa", "INA226 (35mm含线弯)\n1圆孔+1腰孔容差柱"),
        ((55.0, 29.5, 68.0, 47.5),    "#fce7f3", "LSM6DS3\n4.4mm高柱"),
        ((74.5, 30.0, 108.5, 47.0),   "#fff6e5", "HW-517 MOS #1\n(4.4mm中垫避3.3mm焊针)"),
        ((42.1, 57.5, 59.1, 91.5),    "#fff6e5", "HW-517\nMOS #2\n(4.4mm高台)"),
        ((118.0, 5.0, 142.5, 43.0),   "#fdebe8", "10W黄金电阻\n20.7×33.7\n宽裕风道仓"),
        ((5.5, 105.2, 45.5, 130.4),   "#f3e8fd", "紫色三相肖特基整流板\n40×25.2×高14.5 + 双香蕉座"),
        ((66.8, 54.0, 136.8, 134.0),  "#dcfce7", "ESP32-S3 绿色扩展板 (实测 70.0 × 80.0 mm)\n四角 4.2mm 避焊台 · 左右各留 >6.2mm 螺丝进线沟!"),
    ]
    for (a, b, c, d), fc, text in zones:
        ax.add_patch(Rectangle((ox + a, oy + b), c - a, d - b, fc=fc, ec="#555", lw=0.4, alpha=0.80, zorder=2))
        ax.text(ox + (a + c) / 2, oy + (b + d) / 2, text, ha="center", va="center", fontsize=5.4,
                zorder=8, bbox=dict(fc="white", ec="none", alpha=0.85, pad=0.14))

    ax.text(ox + 20, oy - 7.5, "↑ 前端：左[－]右[＋]正标号 + 12.4mm红凸台U槽 + 直径18测速白帽", ha="center", fontsize=7.0, fontweight="bold")
    ax.text(ox + 73, oy + g.CASE_Y1 + 5, "↓ 全后置接口面板：穿线套螺母法双 4mm 香蕉座 (+/-) + 32mm 双 USB-C 宽窗", ha="center", fontsize=7.0, fontweight="bold")
    ax.text(ox + 73, oy + g.CASE_Y1 + 17,
            "MINI4WD 马达测功台 R7 (分体零返工版) — 146×138mm 全10模块实测引脚与进线沟 1:1 排布图",
            fontsize=10.4, fontweight="bold", ha="center")
    title_block(ax, "146×138 全实测排布图", "MD-02", "全模块+螺丝零干涉", "桌面预焊零烙铁进盒", "1 套")
    watermark(ax)
    save(fig, "Workstation_Integration_Layout")


def sheet_iso():
    fig, (a1, a2) = plt.subplots(1, 2, figsize=(15.5, 7.4), dpi=180)
    fig.suptitle(f"MINI4WD 马达测功台 — 掀开窄弹扣秒放马达 vs 正锁压实带载测试态 ({REV})", fontsize=12.6, fontweight="bold")
    assy_open = g.assembly_compound(load=False, with_cover=True, clamp_open=True)
    assy_closed = g.assembly_compound(load=True, with_cover=True, clamp_open=False)
    for ax, shape, title, cam in (
        (a1, assy_open, "① 换马达态：04 窄弹扣掀开 95° + 01B 敞口直落马达（左－右＋清晰防反）", (-240, -260, 205)),
        (a2, assy_closed, "② 负载测试态：0°防脱锁钩咔哒压实硅胶助弹铜片 + 旧蓝三棱滑台前推啮合", (-240, -260, 205)),
    ):
        vis, hid = project(shape, cam, (0, 0, 1))
        for e in hid:
            p = _edge_pts(e, 14)
            ax.plot([q.X for q in p], [q.Y for q in p], color="#d0d7db", lw=0.25, ls="--")
        for e in vis:
            p = _edge_pts(e, 22)
            ax.plot([q.X for q in p], [q.Y for q in p], color="#152630", lw=0.74)
        ax.set_title(title, fontsize=9.6)
        ax.set_aspect("equal")
        ax.axis("off")
    fig.savefig(OUT_DIR / "Isometric_3D_CAD_Preview.pdf")
    fig.savefig(OUT_DIR / "Isometric_3D_CAD_Preview.png")
    plt.close(fig)


def orient_flat_for_bambu(shape, rot_xyz=(0, 0, 0)):
    """Rotate if needed and shift Z so bounding-box min.Z == 0.0000 (ready to drop onto Bambu PEI plate!)."""
    rx, ry, rz = rot_xyz
    s = Rot(rx, ry, rz) * shape if any(rot_xyz) else shape
    bb = s.bounding_box()
    cx = (bb.min.X + bb.max.X) / 2.0
    cy = (bb.min.Y + bb.max.Y) / 2.0
    return Pos(-cx, -cy, -bb.min.Z) * s


def export(shape, stem, stl=True, rot_stl=(0, 0, 0)):
    export_step(shape, OUT_DIR / f"{stem}.step")
    if stl:
        bambu_shape = orient_flat_for_bambu(shape, rot_xyz=rot_stl)
        export_stl(bambu_shape, OUT_DIR / f"{stem}.stl", tolerance=0.01, angular_tolerance=0.1)


def main():
    for ok, msg in g.layout_checks():
        if not ok:
            print("LAYOUT WARNING:", msg)
    if OUT_DIR.exists():
        shutil.rmtree(OUT_DIR)
    OUT_DIR.mkdir(parents=True)

    print("1/5 Exporting R7 Modular Zero-Reprint 3D-print parts (15 STLs + STEPs, all flat at Z=0, 0 supports) ...")
    base_01a = g.build_base_box_01a()
    cradle_01b = g.build_motor_cradle_01b()
    slider_02 = g.build_slider()
    gib_02b = g.build_vrail_gib()
    cover_03 = g.build_top_cover()
    clamp_04a = g.build_motor_keeper(preload_mm=0.45)
    clamp_04b = g.build_motor_keeper(preload_mm=0.85)
    contact_07 = g.build_contact_block()
    bracket_08 = g.build_tcrt_bracket()

    # Export 11 NEW STLs (needed for friend to print) + 4 REUSED backup STLs = 15 total STLs
    new_stems = [
        ("01A_Modular_Base_Box", base_01a, (0, 0, 0)),
        ("01B_Modular_Motor_Cradle", cradle_01b, (0, 0, 0)),
        ("02B_Adjustable_VRail_Bar", gib_02b, (0, 0, 0)),
        ("03_Unified_Tech_Cover", cover_03, (180, 0, 0)),
        ("04A_Motor_Clamp_Std", clamp_04a, (90, 0, 0)),
        ("04B_Motor_Clamp_Tight", clamp_04b, (90, 0, 0)),
        ("07_DropIn_Kelvin_Contact_Block", contact_07, (0, 0, 0)),
        ("08_Slotted_TCRT5000_Bracket", bracket_08, (0, 0, 0)),
    ]
    for stem, shape, rot in new_stems:
        export(shape, stem, rot_stl=rot)

    print("2/5 Exporting Ø18.0 optical caps (3 tolerances, NEW) & reused backup parts (02 slider + 06 sockets) ...")
    for cl in g.CAP_CL_VARIANTS:
        export(g.build_rear_cap(cl), "05_Flanged_Optical_Cap_CL%03d" % round(cl * 100), rot_stl=(0, 0, 0))

    # Backup exports of user's already-printed reusable parts
    export(slider_02, "02_VRail_Load_Slider", rot_stl=(0, 0, 0))
    for cl in g.SOCK_CL_VARIANTS:
        export(g.build_clutch_socket(cl), "06_Floating_8T_Socket_CL%03d" % round(cl * 100), rot_stl=(0, 0, 0))

    # Organize crystal-clear folder EXCLUSIVELY containing the 11 STLs to send to the user's friend!
    friend_dir = OUT_DIR / "发给朋友打印这11个STL"
    reuse_dir = OUT_DIR / "备用_旧件直用免重打"
    friend_dir.mkdir(parents=True, exist_ok=True)
    reuse_dir.mkdir(parents=True, exist_ok=True)

    reused_prefixes = ("02_VRail_", "06_Floating_")
    for stl_file in sorted(OUT_DIR.glob("*.stl")):
        if stl_file.name.startswith(reused_prefixes):
            shutil.copy2(stl_file, reuse_dir / stl_file.name)
        else:
            shutil.copy2(stl_file, friend_dir / stl_file.name)

    (friend_dir / "00_给打印朋友的拓竹切片说明(30秒看完).txt").write_text(
        "【MINI4WD 测功台 R7 (分体零返工终版) — 拓竹 Bambu Studio 切片说明（全套免支撑 Support = 关）】\n\n"
        "本文件夹内共 11 个 .stl 文件，均已预先旋转贴平热床 Z=0（连 A1 mini 180×180 也可一盘放下）！\n"
        "直接拖入 Bambu Studio 即可，请勿自动翻转方向，全程【关闭支撑 (Support = OFF)】！\n\n"
        "■ 第 1 盘：主体底盒与全包顶盖（推荐：PETG · 0.20mm 层高 · 4 层墙 · 25% 螺旋体 Gyroid 填充 · 支撑：关）\n"
        "  1. 01A_Modular_Base_Box.stl        × 1 个（146×138×39mm 主底盒）\n"
        "  2. 03_Unified_Tech_Cover.stl       × 1 个（已预倒放贴平 PEI 板）\n\n"
        "■ 第 2 盘：分体快装小模块（共约 39g，可合在一盘打！务必用 PETG，勿用脆 PLA · 0.20mm 层高 · 4 层墙 · 30% 填充 · 支撑：关）\n"
        "  3. 01B_Modular_Motor_Cradle.stl    × 1 个（22g 独立马达座）\n"
        "  4. 02B_Adjustable_VRail_Bar.stl    × 1 个（5g 可调燕尾压条，配合旧蓝色三角棱滑块使用）\n"
        "  5. 04A_Motor_Clamp_Std.stl         × 1 个（2g 窄弹扣-标准，已预侧躺保证弹臂不断裂）\n"
        "  6. 04B_Motor_Clamp_Tight.stl       × 1 个（2g 窄弹扣-紧配，同盘顺手一起打了双保险）\n"
        "  7. 07_DropIn_Kelvin_Contact_Block.stl × 1 个（3g 桌面预焊导电小座）\n"
        "  8. 08_Slotted_TCRT5000_Bracket.stl × 1 个（5g 腰孔调焦光耦支座）\n\n"
        "■ 第 3 盘：直径18 精密 8T 测速白帽（共约 4g，务必用【白色】PLA 或 PETG + 0.12mm 精细层高！）\n"
        "  9.  05_Flanged_Optical_Cap_CL002.stl × 1 个\n"
        "  10. 05_Flanged_Optical_Cap_CL005.stl × 1 个\n"
        "  11. 05_Flanged_Optical_Cap_CL008.stl × 1 个\n"
        "      关键切片设置：0.12mm 层高 · 墙生成器选【Arachne】· 100% 实心填充 · 外墙速度 40 mm/s · 支撑：关\n",
        encoding="utf-8",
    )

    print("3/5 Exporting LOAD, UNLOADED & OPEN-CLAMP full assemblies (STEP) ...")
    export(g.assembly_compound(load=True, with_cover=True, clamp_open=False), "00_Assembly_LOAD", stl=False)
    export(g.assembly_compound(load=False, with_cover=True, clamp_open=False), "00_Assembly_UNLOADED", stl=False)
    export(g.assembly_compound(load=False, with_cover=True, clamp_open=True), "00_Assembly_OPEN_CLAMP", stl=False)

    print("4/5 Rendering 1:1 engineering & layout sheets (PDF + PNG) ...")
    sheet_core(base_01a)
    sheet_assembly()
    sheet_layout()

    print("5/5 Rendering 3D isometric preview ...")
    sheet_iso()
    docs_dir = HERE / "docs"
    if docs_dir.exists():
        for png_name in ("Workstation_Integration_Layout.png", "MD-00_Assembly_Sections.png",
                         "MD-01_Chassis_And_Slider_Drawing.png", "Isometric_3D_CAD_Preview.png"):
            if (OUT_DIR / png_name).exists():
                shutil.copy2(OUT_DIR / png_name, docs_dir / png_name)
    print(f"Done ({REV}). All deliverables exported to {OUT_DIR}")


if __name__ == "__main__":
    main()
