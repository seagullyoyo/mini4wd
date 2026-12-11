# MINI4WD KIT

面向迷你四驱车玩家的综合调车工具箱，包含 **Web 端工具箱**、**原生微信小程序**、**坡道/弯道几何模拟器**，以及配套的 **ESP32-S3 蓝牙硬件固件**（五圈秒表与马达测速台）。

---

## 目录结构

| 目录 / 文件 | 说明 |
| --- | --- |
| `index.html`、`app.js`、`pace-assist.js`、`roadbook*.js`、`user-*.js` | Web 端主应用（零构建静态页，浏览器本地持久化） |
| [`ramp-simulator/`](ramp-simulator/) | 蛙腿 · 坡道接触模拟器（独立页 & Web 端 `05` 标签页） |
| [`corner-simulator/`](corner-simulator/) | 导轮 · 弯道触壁模拟器（独立页 & Web 端 `06` 标签页） |
| [`wechat-miniprogram/`](wechat-miniprogram/) | 原生微信小程序并行版（详见 [小程序 README](wechat-miniprogram/README.md)） |
| [`firmware/sticks3-five-lap/`](firmware/sticks3-five-lap/) | M5Stack StickS3 五圈 BLE 秒表固件与烧录脚本（详见 [StickS3 README](firmware/sticks3-five-lap/README.md)） |
| [`firmware/motor-dyno/`](firmware/motor-dyno/) | ESP32-S3 马达蓝牙测速台接线方案与固件（详见 [测速台 README](firmware/motor-dyno/README.md)） |
| [`firmware/battery-tester/`](firmware/battery-tester/) | ESP32-S3 便携干电池防飞车分选仪固件与拓竹外壳（详见 [分选仪 README](firmware/battery-tester/README.md)） |
| `knowledge/roadbook/`、`scripts/` | 赛道路书 AI 系统规则与打包脚本 |
| `server.js`、`worker.mjs`、`wrangler.jsonc` | 本地 Node AI 代理与 Cloudflare Worker 一体化部署配置 |
| `tests/` | 自动化测试套件（`npm test`） |

---

## Web 端功能

Web 端提供 6 个顶部标签页，切换标签不会清空马达页的筛选或推荐结果：

### 01 · 马达管理
- **档案与状态管理**：记录马达编号、昵称、空载/负载转速、电流、公式扭力比（`负载转速 ÷ 空载转速 × 100`）、使用次数、清洗建议、日期记录（购买 / 磨合 / 启用）、磨合方式与备注。支持按清洗状态筛选、搜索（`⌘ K`）和字段排序。
- **选马达推荐**：工具栏「选马达」弹窗支持按目标空载转速（±1000 RPM）、目标负载转速、扭力偏好（以车库已测中位数为界）和电流上限筛选推荐编号。
- **标定历史与趋势图**：点击马达编号查看标定历史并新增记录（保留历史不覆盖）。双轴图表按日期展示空载/负载转速（左轴 20,000–40,000 RPM）与电流（右轴 0–1.0 A）；至少有 3 次历史后，偏离此前最多 5 次有效读数中位数超过 2,500 RPM 且超过 10% 的读数会自动标记为疑似异常并默认排除于图表，原始记录仍保留且可手动恢复。
- **清洗与使用次数**：默认每 10 次使用提示清洗；标记清洗会以当前次数作为新周期起点，累计次数不变。使用次数支持直接编辑与加减（最少为 0）。
- **本地多用户与备份**：顶部用户入口支持新增、切换用户与修改昵称，各用户的马达编号、档案与清洗记录相互独立（通过 `user-store.js` 的 `readTool` / `writeTool` 分区存储，不含账号认证或云端同步）。支持右上角 JSON 导出 / 导入，也可导入 `demo-motors-50.json` 试用 50 颗演示马达（含预置标定样本）并一键「移除演示数据」。

### 02 · 配速辅助
- **理论轮速计算器**：支持中置双轴（MS / MA / ME）与单轴传动预设，也支持手动输入实际齿比；根据马达转速、实际齿比与轮胎直径即时计算理论轮速（km/h）、车轮转速（RPM）与每分钟行驶距离（m/min，无传动损耗模型）。
- **中置常用速查表**：提供 3.5:1、标称 3.7:1（实际 3.667:1）、标称 4:1（实际 4.050:1）常见轮径与转速速查表，点击单元格即可回填计算器。

### 03 · 赛道路书
- **AI 赛道图分析**：支持粘贴、拖入或选择 PNG / JPG / WebP 赛道图（浏览器内缩放并存入当前用户 IndexedDB），通过 Google Gemini Flash-Lite 识别跑道走向、道序、弯道/起跳/直道统计、关键风险、插弯关注区与低置信度区域，并生成**防守**与**进攻**两套路线方案。
- **独立标注图层与校对**：识别结果覆盖在原图独立 SVG 图层上，支持路线切换、画布缩放适配、点击分段定位、手动校正名称和类型，以及保存到本地路书库或导出 JSON 报告。

### 04 · 慢动作分析
- Web 端目前为规划中占位页；面向手机相册录像的本地逐帧追踪「精彩回放」功能已在微信小程序端上线。

### 05 · 坡道模拟（蛙腿 · 坡道接触模拟）
- 位于 [`ramp-simulator/`](ramp-simulator/)，支持在标签页内使用或独立窗口打开。
- 按毫米 1:1 刚体几何模拟平地接凹圆弧坡道，支持连续调节坡面曲率（`κ = 0` 平地至大曲率）、主轮外径与车架轴距/离地间隙、前后常驻托板、前/腰/后可选蛙腿及梯形刹车海绵。
- 支持在画布上**直接拖动**已启用的蛙腿和刹车海绵、沿坡位置滑动/自动演示、**同坡 A/B 并排与叠图对比**，以及导出当前视图 SVG。

### 06 · 弯道导轮（导轮 · 弯道触壁模拟）
- 位于 [`corner-simulator/`](corner-simulator/)，支持在标签页内使用或独立窗口打开。
- 二维俯视刚体几何模拟 110 mm 净宽跑道过弯触壁姿态，内置五轨弯道预设（1–5 道中心线半径 R500–R960 mm）、连续曲率微调及左/右弯切换。
- 支持配置导轮前后距、前后主导轮总宽/外径以及多颗辅助导轮（画布拖动、方向键微调、可选左右对称联动），提供直道入弯到弯中稳态演示、**指定道次并排/叠图对比**及 SVG 导出。

---

## 微信小程序

原生微信小程序位于 [`wechat-miniprogram/`](wechat-miniprogram/)，可用微信开发者工具直接打开（根目录 `project.config.json` 已指向该目录）。主要能力包括：

- **马达管理**：按品类文件夹浏览，支持空载/负载转速与空载/负载电流记录（含旧版备注自动迁移）、自定义属性、长按切换清洗状态、多维度排序，以及带完整性校验的多用户 JSON 备份与恢复。
- **赛中工具**：底部大表盘五圈手动计时，并支持通过 BLE 连接 **StickS3 硬件秒表**实时控制与自动批量导入离线成绩。
- **配速辅助**：中置双轴与单轴齿轮组合理论轮速计算及速查表（另预留「传动诊断」入口）。
- **赛道路书**：手机选图连接已部署的 Cloudflare Worker 进行 AI 分析、标注校正与本地保存。
- **精彩回放**：基于微信原生视频组件 + 本地 `VideoDecoder` 的逐帧小车框选与轻量追踪（纯本机处理，不上传视频）。
- **BLE 马达测速台联动**：在新增/重新标定马达时连接 ESP32-S3 蓝牙测速台，一键采集空载/负载转速与电流并自动填表。

完整使用说明与服务端域名配置见 [wechat-miniprogram/README.md](wechat-miniprogram/README.md)。

---

## 配套硬件固件

- **StickS3 五圈秒表（v1.4.0）**：[`firmware/sticks3-five-lap/`](firmware/sticks3-five-lap/)
  适配 M5Stack StickS3（ESP32-S3），支持中文大号五圈卡片、A/B 键快速掐表与长按提前结束、两段式低功耗休眠（Light Sleep + 15 分钟自动关机）、按需 BLE 连接小程序，以及最多 50 场 NVS 离线缓存与 ACK 确认清理。
- **马达蓝牙测速台**：[`firmware/motor-dyno/`](firmware/motor-dyno/)
  基于 ESP32-S3 + TCRT5000 光电测速 + INA226 电流电压传感器，免焊适配正点原子 DP100 数控电源与 3.3Ω 对拖负载底座，支持空载/负载自动采样并通过 BLE 同步至微信小程序。

---

## 快速开始

### 1. 本地使用 Web 端
除赛道路书 AI 分析外，无需安装依赖或构建，直接用浏览器打开 `index.html` 即可使用马达管理、配速辅助、坡道模拟和弯道导轮模拟。

如需启用赛道路书 AI 分析，启动本地 Node 服务（无需安装第三方依赖，密钥仅从环境变量读取）：

```sh
GEMINI_API_KEY="你的 Google AI Studio 密钥" node server.js
```

启动后访问 `http://127.0.0.1:4173`。未配置密钥时仍可浏览和保存路书草稿，分析按钮会保持禁用。

> 图片在点击分析后会发送至 Google Gemini。Google 当前说明 Free Tier 提交内容可能用于改进产品，请勿上传敏感数据；额度与计费取决于密钥所属项目，如需严格避免产生费用请使用未启用计费的项目。模型说明见 [Gemini API 定价](https://ai.google.dev/gemini-api/docs/pricing) 与 [Structured Outputs](https://ai.google.dev/gemini-api/docs/generate-content/structured-output)。

### 2. 运行自动化测试

```sh
npm test
```

涵盖 Web 端马达管理、赛道路书、坡道/弯道模拟器、Cloudflare Worker、微信小程序核心工具以及硬件协议/状态机逻辑测试。

### 3. 部署为公开网站（Cloudflare Worker）

项目已配置 Cloudflare Worker，同一个 Worker 同时托管静态页面与 `/api/roadbook/analyze` 代理（静态资源与路由见 [Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/)，AI 接口内置每 IP 3 次/分钟与每边缘节点 24 次/分钟的 [Rate Limiting](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)）：

```sh
npm install
npx wrangler login
npm run deploy
npx wrangler secret put GEMINI_API_KEY
```

- `npm run deploy` 会先执行 `npm run build:roadbook-knowledge`，将 `knowledge/roadbook/` 中的 Markdown 规则打包进服务器端模块（知识库文件不公开暴露）。
- `GEMINI_API_KEY` 以 Worker Secret 加密保存，切勿写入代码或提交至 Git。
- 线上各访问者的数据仍保存在各自浏览器本地，从 `file://` 切换至线上网址时可通过右上角「导出 / 导入」迁移马达档案。
