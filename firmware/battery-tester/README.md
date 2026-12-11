# MINI4WD Batt Studio（ESP32-S3 便携干电池防飞车分选仪固件）

本目录为 **MINI4WD 便携 5 号干电池（山姆碱性电池等）上限防飞车分选仪 v3.0** 的 ESP32-S3 固件、C++17 核心计量状态机与拓竹免支撑参数化外壳工程。实物量尺与逐线焊接说明请直接参阅 [MEASURE_ME.md](MEASURE_ME.md) 与 [WIRING_AND_PRINT_GUIDE.md](WIRING_AND_PRINT_GUIDE.md)。

## 1. 核心架构与安全保护

- **`include/batt_core.h`（硬件无关 C++17 核心引擎）**：
  - `350 ms` 微伏级接触静置门控（峰峰值波动 `≤ 0.4 mV` 才锁定发声开测，彻底消灭塞电池瞬间的滑擦假触发）；
  - 无断流叠加并联双阶脉冲（`T1: 2.2 Ω ~0.68 A` 破除表面虚电 → `T2: 2.2 Ω // 0.5 Ω = 0.41 Ω ~2.65 A` 实战拉载 `700 ms`），全部采样窗口严格取 `20 ms`（`50 Hz` 工频周期）整数倍，配合 `V-I-V` 三明治时间中心插值对齐；
  - 统一折算至 **`2.500 A` 标准等效带载电压**（分辨率 `0.1 mV`）、`50 ms` 瞬态爆发内阻与 `700 ms` 持续极化内阻（分辨率 `0.1 mΩ`）；
  - 多重硬保护：反接立即拦截（`< -0.15 V`）、`> 1.95 V` 禁测 `14500` 锂电拦截、外圈电流针悬空断路检测、`1.10 s` 底层 `esp_timer` 硬件强制关断看门狗。
- **单机 `1.3"` OLED + 微信小程序双模运行**：
  - 机身 `BOOT` 微弹侧键：**单击**切换「单节实时读数 ↔ 本盒 Top1/Top2 红标锁车配对榜（含山姆原盒 `R行C列` 网格坐标，免记号笔写字）」，**双击**撤销重测上一节，**长按 `1.5 s`** 开启新一盒。

## 2. `ESP32-S3 SuperMini` 引脚分配（左右分治，零交叉走线）

| 侧边 | 引脚 | 连接目标 | 说明 |
| :---: | :--- | :--- | :--- |
| 右侧 | `GPIO 10 / 11 / 12 / 13` | `ADS1220` 的 `CS / MOSI / SCLK / MISO` | 原生硬件 `FSPI`（`SPI_MODE1`，24 位开尔文电压 + 芯片室温） |
| 右侧 | `GPIO 8 / 9` | `INA226 (R020)` + `1.3" SH1106 OLED` 的 `SDA / SCL` | `400 kHz` I2C（脉冲 1.2s 内暂停刷屏，独占总线采电流） |
| 左侧 | `GPIO 4` | `ADS1220 DRDY` | `1000 SPS` 数据就绪信号（跳过上方 `GPIO 3` Strapping 脚） |
| 左侧 | `GPIO 5` | `HW-517 #1 TRIG` | `2.2 Ω 10W` 破虚电轻载开关 |
| 左侧 | `GPIO 6` | `HW-517 #2 TRIG` | `0.5 Ω 10W` 实战重载并联开关 |
| 左侧 | `GPIO 7` | 有源蜂鸣器 `I/O` | 高电平触发盲操提示音 |
| 板载 | `GPIO 0` / `GPIO 48` | 板载 `BOOT` 键 / `WS2812 RGB` | 侧按微弹键 / 顶面多色状态导光孔 |

## 3. BLE v1 通信协议

- 广播名称：`Mini4WD-Batt-XXXX`
- Service UUID：`8d53dc3d-1db7-4cd3-868b-8a527460aa84`
- TX Notify：`8d53dc3e-1db7-4cd3-868b-8a527460aa84`（`4 包 × 20B` 帧头 `[0x42, 1, seq, idx]`，重组 `64B` 快照 + `CRC-32`）
- RX Write：`8d53dc3f-1db7-4cd3-868b-8a527460aa84`（`16B` 指令：`0=sync`、`1=resetBatch`、`2=undoLast`、`3=abort`、`4=setGrid`）

## 4. 本机单测与固件编译

```bash
# 1. 运行本机 C++17 核心计量状态机与协议帧单元测试
g++ -std=c++17 -Wall -Wextra -I include tests/test_batt_core.cpp -o test_batt_core.out && ./test_batt_core.out && rm -f test_batt_core.out

# 2. PlatformIO 编译 / 烧录 ESP32-S3 固件
pio run
pio run -t upload
```
