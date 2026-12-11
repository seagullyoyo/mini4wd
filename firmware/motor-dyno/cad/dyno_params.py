"""
Single source of truth for every real-world dimension of the R7 Final Modular Zero-Reprint MINI4WD Motor Dyno.

Status of each value:
  "measured" -> measured with 0.01mm calipers on the user's actual hardware (final)
  "spec"     -> standard fastener / PCB specification verified against user photos & purchase order
  "guess"    -> engineering estimate (MUST BE 0 for R7 FINAL release)
"""

PARAMS = {
    # ---------------- Tamiya PRO double-shaft motor (stationary drop-in) ----------------
    "CAN_D_MAX":          (20.35, "measured", "马达外壳圆弧方向最大包络宽（实测裸机身20.10，含贴纸余量20.35）"),
    "CAN_D_MIN":          (20.10, "measured", "马达外壳圆弧方向实测宽度"),
    "CAN_FLAT":           (15.20, "measured", "马达外壳上下扁位高度（实测 15.15~15.20mm）"),
    "CAN_H_WITH_TABS":    (16.90, "measured", "马达含底部白色塑料块与黄铜片总高（底部凸出 1.70mm）"),
    "CAN_L":              (25.20, "measured", "马达机身长（不含两端凸台，实测 25.20mm）"),
    "RED_COLLAR_W":       (9.95,  "measured", "红色后盖凸台左右宽度（实测 9.95mm）"),
    "RED_COLLAR_H":       (8.90,  "measured", "红色后盖凸台上下高度（实测 8.90mm）"),
    "RED_COLLAR_L":       (2.40,  "measured", "红色后盖凸台轴向高度（实测 2.40mm）"),
    "BOSS_D":             (6.10,  "measured", "金属端圆凸台直径（实测 6.10mm）"),
    "BOSS_L":             (1.75,  "measured", "金属端圆凸台轴向高度（实测 1.75mm）"),
    "SHAFT_F":            (8.00,  "measured", "金属端轴伸出总长"),
    "SHAFT_R":            (8.20,  "measured", "红后盖端轴伸出总长"),
    "TAB_SPAN_OUTER":     (15.70, "measured", "底部两黄铜片最外缘总跨距 M1（实测 15.70mm -> ±7.85mm）"),
    "TAB_WHITE_BLOCK_W":  (8.40,  "measured", "底部中间半透明白塑料块左右宽度 M2（实测 8.40mm -> ±4.20mm）"),
    "TAB_FROM_REAR":      (6.50,  "measured", "极耳与白塑料块距红后盖端面长度"),

    # ---------------- Purple 8T pinion pressed on BOTH shafts ----------------
    "PINION_TEETH":       (8,     "spec",     "田宫紫色 8T 小齿轮齿数"),
    "PINION_OD":          (5.10,  "measured", "8T 小齿轮齿顶外径"),
    "PINION_L":           (4.67,  "measured", "8T 小齿轮轴向长度"),
    "PINION_OVERHANG":    (0.00,  "measured", "马达轴尖与齿轮外端面齐平"),

    # ---------------- 2030 brushless generator (mounted on reused R5 V-rail slider) ----------------
    "M2030_D":            (20.00, "measured", "2030 无刷电机机身外径"),
    "M2030_L":            (30.00, "measured", "2030 无刷电机机身长度"),
    "M2030_SHAFT_D":      (2.00,  "measured", "2030 输出轴实测直径 (1.97~2.00mm)"),
    "M2030_SHAFT_L":      (10.00, "measured", "2030 输出轴伸出长度"),
    "M2030_PCD":          (14.00, "measured", "2030 前端 M2.5 安装孔对称中心距"),

    # ---------------- TCRT5000 optical sensor (mounted in Part 08 slotted focus bracket) ----------------
    "TCRT_PCB_L":         (31.30, "measured", "蓝色 TCRT5000 模块实测板长 31.30mm"),
    "TCRT_PCB_W":         (14.20, "measured", "蓝色 TCRT5000 模块实测板宽 14.20mm"),
    "TCRT_DROP":          (9.85,  "measured", "TCRT5000 黑色探头从 PCB -X 面凸出高度"),
    "TCRT_SENSOR_END":    (4.00,  "measured", "探头中心到探头端 PCB 短边距离"),
    "TCRT_PIN_BACK":      (3.50,  "measured", "TCRT5000 背面最长未剪焊针长度 3.50mm"),
    "TCRT_POT_H":         (4.60,  "measured", "TCRT5000 正面蓝色 3362 电位器凸出厚度 4.60mm"),
    "TCRT_DUPONT_H":      (5.00,  "measured", "TCRT5000 弯针+杜邦头凸出厚度 5.00mm"),

    # ---------------- LSM6DS3 (HW-661) radial concentricity sensor ----------------
    "LSM_L":              (18.00, "measured", "LSM6DS3 (HW-661) 紫色模块板长"),
    "LSM_W":              (13.00, "measured", "LSM6DS3 (HW-661) 紫色模块板宽"),
    "LSM_PITCH":          (11.70, "measured", "LSM6DS3 安装孔中心距"),
    "LSM_PIN_BACK":       (3.30,  "measured", "LSM6DS3 背面焊点最大高度 <=3.30mm"),
    "LSM_DUPONT_H":       (17.50, "measured", "LSM6DS3 直针+杜邦头高度 ~17.50mm"),

    # ---------------- Power & control electronics modules ----------------
    "ESP32_L":            (80.00, "measured", "ESP32-S3 绿色螺丝端子扩展板实测总长 80.00mm"),
    "ESP32_W":            (70.00, "measured", "ESP32-S3 绿色螺丝端子扩展板实测总宽 70.00mm"),
    "ESP32_PIN_BACK":     (3.00,  "measured", "ESP32-S3 绿板背面焊针实测 3.00mm"),
    "INA226_L":           (21.30, "measured", "蓝色 INA226 (R020) 板长"),
    "INA226_W":           (19.30, "measured", "蓝色 INA226 (R020) 板宽"),
    "INA226_PITCH":       (15.28, "measured", "INA226 两安装孔中心距"),
    "INA226_SPAN_X":      (35.00, "measured", "INA226 左蓝端子至右弯杜邦线拐弯总宽 35.00mm"),
    "MOS_L":              (34.00, "measured", "HW-517 双并联 MOS 模块板长"),
    "MOS_W":              (17.00, "measured", "HW-517 双并联 MOS 模块板宽"),
    "MOS_PIN_BACK":       (3.30,  "measured", "HW-517 背面焊脚实测 3.30mm"),
    "MOS_DUPONT_H":       (17.50, "measured", "HW-517 直针+杜邦头实测 17.50mm"),
    "RECT_L":             (40.00, "measured", "紫色三相肖特基整流滤波板长"),
    "RECT_W":             (25.20, "measured", "紫色三相肖特基整流滤波板宽"),
    "RECT_H":             (14.50, "measured", "紫色三相整流板含电容实测总高 14.50mm"),
    "RES_LUG_SPAN":       (33.70, "measured", "10W 1ΩJ 黄金电阻两端尖到尖总长 33.70mm"),
    "RES_EAR_W":          (20.70, "measured", "10W 1ΩJ 黄金电阻上下斜耳总宽 20.70mm"),
    "BANANA_MOUNT_D":     (8.00,  "spec",     "4mm 面板香蕉母座 M8 安装螺纹直径 (总长 28mm)"),
}


def v(name):
    return PARAMS[name][0]


def unmeasured():
    return [(k, val, note) for k, (val, st, note) in PARAMS.items() if st == "guess"]


def is_final():
    return not unmeasured()
