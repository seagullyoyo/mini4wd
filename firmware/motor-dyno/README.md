# MINI4WD Dyno Studio（ESP32-S3 马达体检台固件）

本目录为 **R5 Dyno Studio（132×132×39 mm 一体化马达测速与体检台）** 的 ESP32-S3 蓝牙固件与 C++ 核心状态机。完整 3D 打印、物料与逐线装配说明请直接参阅 [BAMBU_PRINT_AND_WIRING_GUIDE.md](BAMBU_PRINT_AND_WIRING_GUIDE.md)。

## 1. 职责边界（固件 vs 微信小程序）

- **ESP32-S3 固件（`include/dyno_core.h` + `src/main.cpp`）**：仅负责高实时性物理量采集与执行器时序——`1 μs` 光电脉冲边沿计时与逐圈周期抖动（`revJitterRpm`）、`2 ms` 脉冲斩波时序（4×`450 ms ON / 150 ms OFF`）、断电 `25 ms` 消磁等待后的零电流反电动势采样（`magnetKeDeci`）、INA226 电压电流、LSM6DS3 高频震动 RMS（`steadyVibCg`）及 `25k → 5k RPM` 断电滑行线性插值计时（`coastMs`）。
- **微信小程序（`wechat-miniprogram/utils/motor-analytics.js`）**：作为唯一诊断与评分中心，统一计算百分制三项评分（转速差 / 转速抖 / 同心度）、单点与两点法动态内阻 $R_a$、输出轴功率与效率、品类磁通分级以及 12s 温漂/跳火检测，后续调优评分阈值无需重刷硬件固件。

## 2. ESP32-S3 SuperMini 引脚定义（与 `src/main.cpp` 一致）

| 引脚 | 连接目标 | 说明 |
|---|---|---|
| `GPIO 1` | `10 kΩ + 10 kΩ` 分压中点（接被测马达 `+` 与 `GND`） | 零电流滑行窗 ADC 采样反电动势 $V_{\text{bemf}}$，推算磁通系数 $K_e$（`mV/kRPM`） |
| `GPIO 4` | `TCRT5000 DO` | 红外反射光电测速中断输入（`kPulsesPerRev = 1`） |
| `GPIO 5` | `MOS #1 PWM/TRIG` | 被测马达主回路电子开关（支持 `12s` 连续空载与 `4×脉冲` 斩波） |
| `GPIO 6` | `MOS #2 PWM/TRIG` | 对拖刹车马达 `20 kHz` PWM 电子负载（`0–3s` 中载 `55%` / `3–6s` 重载 `100%`） |
| `GPIO 8 / 9` | `INA226` + `LSM6DS3` 的 `SDA / SCL` | `400 kHz` I2C 总线（电流电压 + 轴系三轴震动加速度） |
| `GPIO 0` | 板载 `BOOT` 键 | 短按启动 `12s 空载 + 滑行`；运行中短按急停 |

## 3. BLE v3 通信协议

- 广播名称：`Mini4WD-Dyno-XXXX`
- Service UUID：`8d53dc2d-1db7-4cd3-868b-8a527460aa84`
- TX Notify：`8d53dc2e-1db7-4cd3-868b-8a527460aa84`（`4 包 × 20B` 分片帧头 `[0x44, 3, seq, idx]`，重组为 `64B` 快照 + `CRC-32`；运行期 `10 Hz` 推送，待命 `1 Hz` 心跳）
- RX Write：`8d53dc2f-1db7-4cd3-868b-8a527460aa84`（`16B` 指令：`0=sync`、`2=stop`、`3=reset`、`4=startUnloaded`［一次自动跑完 4×脉冲启停 + 连续稳速 + 断电滑行测磁］、`5=startLoaded`［0–3s 中载 + 3–6s 重载］）

## 4. 本地单测与固件编译

```bash
# 1. 运行本机 C++17 核心状态机与协议帧单测
g++ -std=c++17 -Wall -Wextra -I include tests/test_dyno_core.cpp -o test_dyno_core.out && ./test_dyno_core.out && rm -f test_dyno_core.out

# 2. PlatformIO 编译 / 烧录 ESP32-S3 固件
pio run
pio run -t upload
```
