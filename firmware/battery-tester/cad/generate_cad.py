#!/usr/bin/env python3
"""
Generate support-free Bambu Studio binary STL files (flat at Z = 0.0000) and
1:1 engineering layout / cross-section sheets (PNG + PDF) for MINI4WD Batt Studio v3.0.
"""

import os
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
os.environ.setdefault("MPLCONFIGDIR", "/tmp/mpl-cache")

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import Circle, FancyBboxPatch, Rectangle

import batt_geometry as g
import batt_params as bp

plt.rcParams["font.sans-serif"] = ["PingFang SC", "Hiragino Sans GB", "Arial Unicode MS", "DejaVu Sans"]
plt.rcParams["axes.unicode_minus"] = False

OUT_DIR = HERE / "exports"
v = bp.v


def render_layout_sheet():
    fig, ax = plt.subplots(figsize=(13.5, 9.2), dpi=180)
    ax.set_xlim(-12, g.BOX_X + 42)
    ax.set_ylim(-14, g.BOX_Y + 16)
    ax.set_aspect("equal")
    ax.axis("off")

    # Outer shell & inner cavity
    ax.add_patch(FancyBboxPatch(
        (g.CORNER_R, g.CORNER_R), g.BOX_X - 2 * g.CORNER_R, g.BOX_Y - 2 * g.CORNER_R,
        boxstyle=f"round,pad={g.CORNER_R}", fc="#f5f7f9", ec="#1c2833", lw=2.2
    ))
    ax.add_patch(Rectangle(
        (g.WALL_T, g.WALL_T), g.BOX_X - 2 * g.WALL_T, g.BOX_Y - 2 * g.WALL_T,
        fc="#ffffff", ec="#95a5a6", lw=0.9, ls="--"
    ))

    # Sealed front AA bathtub + Thermal Firewall
    ax.add_patch(Rectangle(
        (g.X_NEG_BULKHEAD_START, g.WALL_T), g.X_POS_BULKHEAD_END - g.X_NEG_BULKHEAD_START,
        g.Y_BATHTUB_WALL - g.WALL_T, fc="#eef6f9", ec="#2e86c1", lw=1.4
    ))
    ax.add_patch(Rectangle(
        (g.X_FIREWALL_0, g.Y_BATHTUB_WALL), g.X_FIREWALL_1 - g.X_FIREWALL_0,
        g.BOX_Y - g.WALL_T - g.Y_BATHTUB_WALL, fc="#d5dbdb", ec="#566573", lw=1.2
    ))
    ax.text(g.X_FIREWALL_0 + 0.9, g.BOX_Y - 7, "隔热防火墙", rotation=90, fontsize=8,
            ha="center", va="top", color="#2c3e50", fontweight="bold")

    # AA Battery + Anti-reverse guard + Coaxial 4-wire probes
    ax.add_patch(Rectangle(
        (g.X_CELL_NEG, g.Y_CELL - g.AA_R), v("AA_BODY_L"), v("AA_D"),
        fc="#fdebd0", ec="#d35400", lw=1.6
    ))
    ax.add_patch(Rectangle(
        (g.X_CELL_SHOULDER, g.Y_CELL - v("AA_PIP_D") * 0.5), v("AA_PIP_H"), v("AA_PIP_D"),
        fc="#e67e22", ec="#a04000", lw=1.2
    ))
    ax.add_patch(Rectangle(
        (g.X_GUARD_FACE, g.Y_CELL - g.CRADLE_R), v("GUARD_WALL_T"), 2 * g.CRADLE_R,
        fc="#fadbd8", ec="#c0392b", lw=1.2
    ))
    ax.text(g.X_CELL_MID, g.Y_CELL, "5号山姆干电池 (Φ14.5 × 50.5mm)\n中段双侧拇指下挖快取槽",
            ha="center", va="center", fontsize=8.5, color="#873600", fontweight="bold")
    ax.text(g.X_GUARD_FACE + 0.5, g.Y_CELL + g.CRADLE_R + 2.2, "Φ5.5mm 正极物理防反接台阶",
            ha="center", va="bottom", fontsize=7.5, color="#c0392b", fontweight="bold")

    # Left (-) and Right (+) 4-wire Kelvin probes
    ax.add_patch(Rectangle((g.X_NEG_BULKHEAD_START - 12.0, g.Y_CELL - 2.2), 17.5, 4.4, fc="#f9e79f", ec="#b7950b", lw=1.2))
    ax.add_patch(Rectangle((g.X_POS_MOUNT_FACE - 5.5, g.Y_CELL - 2.1), 21.5, 4.2, fc="#f9e79f", ec="#b7950b", lw=1.2))
    ax.text(g.X_NEG_BULKHEAD_START - 6.0, g.Y_CELL - 4.2, "负极四线同轴探针\n(★ 星型单点共地锚点)",
            ha="center", va="top", fontsize=7.5, color="#1f618d")
    ax.text(g.X_POS_BULKHEAD_END + 6.0, g.Y_CELL - 4.2, "正极四线同轴探针\n(外环Force+ / 芯针Sense+)",
            ha="center", va="top", fontsize=7.5, color="#922b21")

    # Internal electronic modules
    palette = {
        "ESP32_S3": ("#d6eaf8", "#1b4f72"),
        "ADS1220":  ("#ebdef0", "#6c3483"),
        "INA226":   ("#d4efdf", "#1e8449"),
        "BUZZER":   ("#fcf3cf", "#9a7d0a"),
        "OLED":     ("#ebf5fb", "#2874a6"),
        "MOS1":     ("#fadbd8", "#943126"),
        "MOS2":     ("#fadbd8", "#943126"),
        "RX24_2R2": ("#fdebd0", "#b9770e"),
        "RX24_0R5": ("#fdebd0", "#b9770e"),
    }
    for key, (x0, x1, y0, y1, _, _, label) in g.MODULES.items():
        fc, ec = palette[key]
        ls = "-." if key == "OLED" else "-"
        alpha = 0.42 if key == "OLED" else 0.90
        ax.add_patch(Rectangle((x0, y0), x1 - x0, y1 - y0, fc=fc, ec=ec, lw=1.4, ls=ls, alpha=alpha))
        suffix = "\n(嵌于顶盖底面 Z=18.5)" if key == "OLED" else ""
        ax.text(0.5 * (x0 + x1), 0.5 * (y0 + y1), label + suffix,
                ha="center", va="center", fontsize=7.6, color=ec, fontweight="bold")

    # Corner posts + Type-C + RGB
    for px, py in g.LID_POSTS:
        ax.add_patch(Circle((px, py), 3.6, fc="#eaecee", ec="#2c3e50", lw=1.1))
        ax.add_patch(Circle((px, py), 1.25, fc="#2c3e50", ec="#2c3e50"))
    ax.add_patch(Circle(g.RGB_LED_XY, 1.6, fc="#58d68d", ec="#1d8348", lw=1.1))
    ax.text(-2.0, 0.5 * (g.MODULES["ESP32_S3"][2] + g.MODULES["ESP32_S3"][3]), "Type-C\n供电口 →",
            ha="right", va="center", fontsize=8.5, color="#1b4f72", fontweight="bold")

    # Key schematic & dimension callout box on the right
    info = (
        f"MINI4WD Batt Studio v3.0 (1:1 俯视内部排布)\n"
        f"━━━━━━━━━━━━━━━━━━━━━━\n"
        f"• 外壳包络: {g.BOX_X:.0f} × {g.BOX_Y:.0f} × {g.TOTAL_H:.0f} mm (免支撑)\n"
        f"• 左后计量区与右后散热功率区物理防火墙隔离\n"
        f"• 脉冲电流主回路 (18AWG):\n"
        f"  正极外环 → INA226(R020) → 2.2Ω/0.5Ω →\n"
        f"  HW-517 #1/#2 → 负极外环 (★单点接 GND)\n"
        f"• 开尔文零电流差分线 (双绞细线):\n"
        f"  正/负芯针 → 串 1kΩ+0.1μF → ADS1220 AIN0/1\n"
        f"  (Sense- 全程浮空直进 AIN1, 严禁混接 GND!)"
    )
    ax.text(g.BOX_X + 3.0, g.BOX_Y - 2.0, info, ha="left", va="top", fontsize=8.2,
            bbox=dict(boxstyle="round,pad=0.6", fc="#fbfcfc", ec="#aeb6bf", lw=1.0))

    ax.set_title("BT-00 · MINI4WD 干电池防飞车分选仪 v3.0 — 内部 9 模块单层零叠压排布与真四线接线图",
                 fontsize=12, fontweight="bold", pad=10)
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    fig.savefig(OUT_DIR / "BT-00_Internal_Layout_And_Wiring.png", bbox_inches="tight")
    fig.savefig(OUT_DIR / "BT-00_Internal_Layout_And_Wiring.pdf", bbox_inches="tight")
    plt.close(fig)


def render_section_sheet():
    fig, (ax1, ax2) = plt.subplots(2, 1, figsize=(13.0, 8.6), dpi=180)

    # Top panel: Longitudinal X-Z Section along AA Battery Axis (Y = Y_CELL)
    xs = g.np.linspace(-1.0, g.BOX_X + 1.0, 620)
    zs = g.np.linspace(-1.0, g.TOTAL_H + 5.0, 220)
    X, Z = g.np.meshgrid(xs, zs, indexing="xy")
    Y = g.np.full_like(X, g.Y_CELL)

    base_sec = g.sdf_unibody_base(X, Y, Z) < 0
    lid_sec = g.sdf_top_cover_world(X, Y, Z) < 0
    aa_sec = g.sdf_aa_normal(X, Y, Z) < 0
    probe_pos = g.sdf_positive_probe_tip(X, Y, Z) < 0

    ax1.contourf(X, Z, base_sec.astype(int), levels=[0.5, 1.5], colors=["#5d6d7e"], alpha=0.82)
    ax1.contourf(X, Z, lid_sec.astype(int), levels=[0.5, 1.5], colors=["#2e4053"], alpha=0.85)
    ax1.contourf(X, Z, aa_sec.astype(int), levels=[0.5, 1.5], colors=["#f5b041"], alpha=0.85)
    ax1.contourf(X, Z, probe_pos.astype(int), levels=[0.5, 1.5], colors=["#f1c40f"], alpha=0.95)
    ax1.set_aspect("equal")
    ax1.set_title(f"纵向剖视图 (Y = {g.Y_CELL:.1f} mm) — 独立密封防尘电池槽 & 正极 Φ5.5mm 物理防反接台阶",
                  fontsize=10.5, fontweight="bold")
    ax1.set_xlabel("X (mm)")
    ax1.set_ylabel("Z (mm)")
    ax1.annotate("正极 Φ4.8mm 凸帽穿过 Φ5.5mm 护圈触针\n(反放时 Φ14.5mm 平底被挡在 X=83.25mm 悬空断路!)",
                 xy=(g.X_GUARD_FACE, g.Z_CELL), xytext=(g.X_GUARD_FACE - 26, 4.0),
                 arrowprops=dict(arrowstyle="->", color="#c0392b", lw=1.4),
                 fontsize=8.2, color="#922b21", fontweight="bold",
                 bbox=dict(boxstyle="round,pad=0.35", fc="#FDEDEC", ec="#c0392b"))

    # Bottom panel: Transverse X-Z Section through Metrology & Power Bays (Y = 58.0 mm)
    Y2 = g.np.full_like(X, 58.0)
    base_sec2 = g.sdf_unibody_base(X, Y2, Z) < 0
    lid_sec2 = g.sdf_top_cover_world(X, Y2, Z) < 0
    ax2.contourf(X, Z, base_sec2.astype(int), levels=[0.5, 1.5], colors=["#5d6d7e"], alpha=0.82)
    ax2.contourf(X, Z, lid_sec2.astype(int), levels=[0.5, 1.5], colors=["#2e4053"], alpha=0.85)
    for key in ("OLED", "MOS2"):
        x0, x1, _, _, z0, z1, lbl = g.MODULES[key]
        ax2.add_patch(Rectangle((x0, z0), x1 - x0, z1 - z0, fc="#85c1e9", ec="#1b4f72", lw=1.3))
        ax2.text(0.5 * (x0 + x1), 0.5 * (z0 + z1), lbl, ha="center", va="center", fontsize=8, fontweight="bold")
    ax2.set_aspect("equal")
    ax2.set_title("横向剖视图 (Y = 58.0 mm) — OLED 下沉视窗、10.8mm 垂直净空与中部隔热防火墙",
                  fontsize=10.5, fontweight="bold")
    ax2.set_xlabel("X (mm)")
    ax2.set_ylabel("Z (mm)")

    fig.tight_layout()
    fig.savefig(OUT_DIR / "BT-01_Cross_Sections_And_AntiReverse.png", bbox_inches="tight")
    fig.savefig(OUT_DIR / "BT-01_Cross_Sections_And_AntiReverse.pdf", bbox_inches="tight")
    plt.close(fig)


def main():
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    pitch = 0.60

    print("[1/3] Meshing 01_BattStudio_Unibody_Base.stl (flat at Z=0.0000)...")
    v_base, f_base = g.extract_watertight_mesh(
        g.sdf_unibody_base,
        bounds=((0.0, g.BOX_X), (0.0, g.BOX_Y), (0.0, g.BASE_H)),
        pitch=pitch,
        snap_z0=True,
    )
    base_stl = OUT_DIR / "01_BattStudio_Unibody_Base.stl"
    g.write_binary_stl(base_stl, v_base, f_base, "MINI4WD BattStudio 01 Unibody Base v3.0")
    print(f"      -> {base_stl.name}: {len(v_base)} verts, {len(f_base)} tris")

    print("[2/3] Meshing 02_BattStudio_Flush_TopCover.stl (pre-flipped upside-down flat at Z=0.0000)...")
    v_lid, f_lid = g.extract_watertight_mesh(
        g.sdf_top_cover_printable,
        bounds=((0.0, g.BOX_X), (0.0, g.BOX_Y), (0.0, g.COVER_H)),
        pitch=pitch,
        snap_z0=True,
    )
    lid_stl = OUT_DIR / "02_BattStudio_Flush_TopCover.stl"
    g.write_binary_stl(lid_stl, v_lid, f_lid, "MINI4WD BattStudio 02 Flush TopCover v3.0")
    print(f"      -> {lid_stl.name}: {len(v_lid)} verts, {len(f_lid)} tris")

    print("[3/3] Rendering 1:1 engineering layout & cross-section drawings...")
    render_layout_sheet()
    render_section_sheet()
    print("ALL CAD EXPORTS COMPLETE ->", OUT_DIR)


if __name__ == "__main__":
    main()
