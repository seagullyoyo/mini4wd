"""
Single source of truth for all physical dimensions of MINI4WD Batt Studio v3.0
(Portable Type-C AA Dry-Cell Ceiling-Lock Analyzer).

Status tags:
  "measured" -> verified with 0.01mm calipers on existing R5 hardware / IEC LR6 AA cell
  "spec"     -> verified against user Taobao purchase screenshots (2026-12-08)
  "verify"   -> verify with calipers when the 5A/10A 4-wire coaxial probes arrive, then re-run generate_cad.py
"""

PARAMS = {
    # ---------------- IEC LR6 (AA / Sam's Club Member's Mark 5号碱性电池) ----------------
    "AA_D":               (14.50, "measured", "5号干电池圆柱外径 (实测 14.2~14.5mm)"),
    "AA_BODY_L":          (49.30, "measured", "5号干电池不含正极小凸帽的平肩筒长"),
    "AA_TOTAL_L":         (50.50, "measured", "5号干电池含正极凸帽总长"),
    "AA_PIP_D":           (4.80,  "measured", "5号干电池正极小凸帽直径 (标准 4.2~5.0mm)"),
    "AA_PIP_H":           (1.20,  "measured", "5号干电池正极小凸帽凸出肩部高度"),

    # ---------------- Physical Anti-Reverse Positive Guard Collar ----------------
    "GUARD_HOLE_D":       (5.50,  "spec",     "正极防反接沉孔内径 (允许 Ø4.8mm 正极凸帽伸入，拦截 Ø14.2mm 平底负极)"),
    "GUARD_WALL_T":       (1.10,  "spec",     "正极防反接挡墙厚度 (反接时把负极死死挡在探针前 0.9mm 处)"),

    # ---------------- 5A/10A 18650/AA 4-Wire Coaxial Kelvin Spring Probes ----------------
    "PROBE_THREAD_D":     (6.15,  "verify",   "四线同轴探针安装螺纹过孔直径 (M6 款用 6.15，M5 款改 5.15)"),
    "PROBE_HEAD_D":       (4.20,  "verify",   "探针前端外圈电流齿冠外径 (须 <= 4.6mm 以落入五号正极凸帽)"),
    "PROBE_TIP_FREE":     (5.50,  "verify",   "探针从固定台阶伸入电池槽的自由悬出长度 (自由态)"),
    "PROBE_REAR_TAIL":    (16.00, "verify",   "探针固定面往后伸出的尾部+焊线总长"),
    "PROBE_PRELOAD":      (2.40,  "spec",     "装入 50.5mm 电池后两端探针合计弹簧压缩预紧行程"),

    # ---------------- Modules Verified Against User Taobao Cart & R5 MEASURE_ME ----------------
    "S3_L":               (22.52, "spec",     "ESP32-S3 SuperMini 板长 (不含 Type-C 微凸)"),
    "S3_W":               (18.00, "spec",     "ESP32-S3 SuperMini 板宽"),
    "S3_H":               (4.60,  "spec",     "ESP32-S3 SuperMini 贴平安装总高 (含 Type-C 母座)"),

    "ADS_L":              (22.00, "spec",     "优信紫色 ADS1220 模块板长 (未焊排针贴平)"),
    "ADS_W":              (19.50, "spec",     "优信紫色 ADS1220 模块板宽"),
    "ADS_H":              (3.80,  "spec",     "ADS1220 模块贴平总高"),

    "INA226_L":           (21.30, "measured", "蓝色 INA226 (R020) 板长 (复用 R5 实测)"),
    "INA226_W":           (19.30, "measured", "蓝色 INA226 (R020) 板宽 (复用 R5 实测)"),
    "INA226_H":           (4.50,  "measured", "蓝色 INA226 未装高端子贴平焊线高度"),

    "MOS_L":              (34.00, "measured", "欣薇 HW-517 双并联 AOD4184 板长 (复用 R5 实测)"),
    "MOS_W":              (17.00, "measured", "欣薇 HW-517 双并联 AOD4184 板宽 (复用 R5 实测)"),
    "MOS_H":              (12.20, "spec",     "欣薇 HW-517 含蓝色接线端子总高 (官方标称 1.2cm)"),

    "RX24_BODY_L":        (19.50, "measured", "RX24-10W 黄金铝壳电阻主体长 (含双侧引出耳总长 27mm)"),
    "RX24_TOTAL_L":       (28.00, "measured", "RX24-10W 含焊片引线安全包络长"),
    "RX24_W":             (11.20, "measured", "RX24-10W 黄金铝壳宽 (含单侧安装耳约 16mm)"),
    "RX24_H":             (10.20, "measured", "RX24-10W 黄金铝壳高"),

    "OLED_PCB_W":         (35.40, "spec",     "1.3寸 SH1106 4针 OLED 蓝板宽 (标称 35mm + 0.4mm 余量)"),
    "OLED_PCB_L":         (33.60, "spec",     "1.3寸 SH1106 4针 OLED 蓝板高 (标称 33mm + 0.6mm 余量)"),
    "OLED_VIEW_W":        (31.20, "spec",     "1.3寸 OLED 有效玻璃视窗宽"),
    "OLED_VIEW_L":        (16.60, "spec",     "1.3寸 OLED 有效玻璃视窗高"),
    "OLED_THICK":         (4.20,  "spec",     "1.3寸 OLED 未焊排针平焊线总厚"),

    "BUZ_L":              (32.20, "spec",     "途格斯高电平有源蜂鸣器模块长 (标称 32mm)"),
    "BUZ_W":              (13.30, "spec",     "途格斯高电平有源蜂鸣器模块宽 (标称 13mm)"),
    "BUZ_H":              (11.00, "spec",     "有源蜂鸣器模块总高"),

    # ---------------- Apple-Style Unibody Envelope ----------------
    "BOX_X":              (118.00, "spec",    "机身总长 X (容纳 50.5mm 电池 + 双端同轴探针 + 焊线腔)"),
    "BOX_Y":              (94.00,  "spec",    "机身总宽 Y (前区独立密封电池槽 + 左后计量仓 + 右后单层平铺功率散热仓)"),
    "BASE_H":             (23.00,  "spec",    "01 一体底壳高度 Z"),
    "COVER_H":            (4.00,   "spec",    "02 齐平顶盖厚度 Z (整机闭合总高 27.0mm)"),
    "CORNER_R":           (7.50,   "spec",    "苹果风四角大圆角半径"),
    "WALL_T":             (2.40,   "spec",    "机身外墙壁厚 (4层墙刚性)"),
    "FLOOR_T":            (2.20,   "spec",    "底板厚度"),
}


def v(name):
    return PARAMS[name][0]


def pending_verify():
    return [(k, val, note) for k, (val, st, note) in PARAMS.items() if st == "verify"]
