"use strict";

const http = require("node:http");
const fsSync = require("node:fs");
const fs = require("node:fs/promises");
const path = require("node:path");
const { schema, validateAnalysis } = require("./roadbook-schema.js");

const ROOT = __dirname;
const PORT = Number(process.env.PORT || 4173);
const MAX_BODY = 7 * 1024 * 1024;
const PUBLIC_FILES = new Set([
  "/index.html", "/styles.css", "/app.js", "/pace-assist.js", "/roadbook.js",
  "/roadbook-storage.js", "/user-store.js", "/user-manager.js", "/demo-motors-50.json",
  "/ramp-simulator/vehicle-ramp-simulator.html", "/ramp-simulator/ramp-sim-core.js", "/ramp-simulator/ramp-sim-ui.js",
  "/corner-simulator/vehicle-corner-simulator.html", "/corner-simulator/corner-sim-core.js", "/corner-simulator/corner-sim-ui.js",
]);
const MIME = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp",
};

function readEnvFileKey(key) {
  if (process.env[key]) return String(process.env[key]).trim();
  for (const filename of [".env", ".dev.vars"]) {
    const filePath = path.join(ROOT, filename);
    try {
      if (!fsSync.existsSync(filePath)) continue;
      const lines = fsSync.readFileSync(filePath, "utf8").split(/\r?\n/);
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || line.startsWith("#")) continue;
        const eqIdx = line.indexOf("=");
        if (eqIdx <= 0) continue;
        const name = line.slice(0, eqIdx).trim();
        if (name !== key) continue;
        let value = line.slice(eqIdx + 1).trim();
        if ((value.startsWith("\"") && value.endsWith("\"")) || (value.startsWith("'") && value.endsWith("'"))) {
          value = value.slice(1, -1).trim();
        }
        if (value && value !== "your_google_ai_studio_api_key_here") return value;
      }
    } catch {
      // Ignore unreadable optional env files
    }
  }
  return "";
}

function resolveApiKey() {
  return readEnvFileKey("GEMINI_API_KEY");
}

function resolveModel() {
  return readEnvFileKey("GEMINI_MODEL") || "gemini-3.1-flash-lite";
}

function corsHeaders(request) {
  const origin = request.headers.origin || "";
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  };
  if (origin) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
    headers["Access-Control-Allow-Headers"] = "Content-Type";
  }
  return headers;
}

async function readBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY) throw Object.assign(new Error("图片数据过大，请压缩后重试（最大约 5 MB）。"), { status: 413 });
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw Object.assign(new Error("请求内容格式无效。"), { status: 400 });
  }
}

async function knowledgePrompt() {
  const directory = path.join(ROOT, "knowledge", "roadbook");
  const names = (await fs.readdir(directory)).filter((name) => name.endsWith(".md")).sort();
  return (await Promise.all(names.map(async (name) => `\n\n<!-- ${name} -->\n${await fs.readFile(path.join(directory, name), "utf8")}`))).join("");
}

async function analyze(body) {
  const apiKey = resolveApiKey();
  const model = resolveModel();
  if (!apiKey) throw Object.assign(new Error("本地服务尚未配置 GEMINI_API_KEY。请在项目根目录 .env 中写入 GEMINI_API_KEY 后重试。"), { status: 503 });
  if (!body || !/^image\/(png|jpeg|webp)$/.test(body.mimeType || "") || typeof body.imageBase64 !== "string") throw Object.assign(new Error("赛道图片格式无效，请使用 PNG、JPG 或 WebP。"), { status: 400 });
  if (body.imageBase64.length > 6_800_000) throw Object.assign(new Error("图片过大，请选择较小文件后重试。"), { status: 413 });

  const knowledge = await knowledgePrompt();
  const prompt = `你是迷你四驱车五轨赛道分析器。只分析跑道本身、跑道几何、起终点彩线和跑道上的难点文字；忽略作者排版、背景、网格、水印及装饰信息。\n\n固定规则：有彩色起点线时，蓝色通常为1道、白色为5道，其余按可见位置顺序；带黑白条纹的彩色线是终点，无黑白条纹的是起点。方向默认起点到终点，图中明确箭头优先。识别不清时把置信度调低并说明原因。\n\n自动分析只需：左弯、右弯、U形弯、起跳、最长直线段、最危险1至3段、可能插弯区域、低置信度区域。segments必须按从起点至终点的行驶顺序编号；坐标是整张原图归一化坐标(0至1)。label保留图上难点名称，rawName逐字保留可辨认的原文。laneOrder严格按1至5道依次输出5个字符串(如'1道 蓝色')，不可辨认的写'2道待确认'。轨道范围无法确认时laneStart/laneEnd为null，不得臆测。relativeLength是0至1的相对长度，最长直线为1；没有可靠比例时不能换算成米。只给可见证据支持的结果。路线必须引用有效segment id，轨道为1至5。防守路线优先少换道和容错；进攻路线优先短线/速度但说明风险。路线pathPoints应为按行驶顺序沿实际赛道中心/轨迹分布的归一化坐标，不要穿越赛道外空白区域。同时在track3d中按行驶顺序从起点至终点一节一节输出五轨跑道积木序列pieces（支持start、finish、straight、curve、digital_curve角弯、bank_30/bank_45/bank_60坡弯、mantou馒头、dragon_back龙脊、saddle_up_9/saddle_down_9/saddle_up_11/saddle_down_11/saddle_xl马鞍、ab/ba/big_ab/big_ba、wave_3d立体波浪、wave_2d平面波浪、lane_changer换道桥；fraction支持'1'、'3/4'、'1/2'、'1/4'，其中弯道/坡弯/角弯'1'=180°整组回环、'1/2'=90°直角弯、'1/4'=45°斜弯，dir填'left'/'right'/'none'）。不要生成虚构距离、赛道规则或无法从图中判断的物理结论。严格只输出指定JSON。\n\n用户补充：${String(body.note || "无").slice(0, 1200)}\n\n用户已确认的修正：${JSON.stringify(body.corrections || []).slice(0, 4000)}\n\n知识库 Markdown：${knowledge.slice(0, 24000)}`;

  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: prompt }, { inlineData: { mimeType: body.mimeType, data: body.imageBase64 } }] }],
      generationConfig: { responseFormat: { text: { mimeType: "application/json", schema } }, temperature: 0.2, maxOutputTokens: 8192 },
    }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 429 || payload.error?.status === "RESOURCE_EXHAUSTED") throw Object.assign(new Error("免费模型额度或频率限制已达到；没有切换到付费模型。请稍后再试。"), { status: 429 });
    throw Object.assign(new Error(payload.error?.message || `模型服务返回 ${response.status}`), { status: response.status >= 500 ? 502 : 400 });
  }
  const text = payload.candidates?.[0]?.content?.parts?.map((part) => part.text || "").join("");
  if (!text) throw Object.assign(new Error("模型没有返回分析内容，请稍后重试。"), { status: 502 });
  return { analysis: validateAnalysis(JSON.parse(text)), model, usage: payload.usageMetadata || {} };
}

async function serveFile(request, response, pathname) {
  const requested = pathname === "/" ? "/index.html" : decodeURIComponent(pathname);
  if (!PUBLIC_FILES.has(requested)) return false;
  const filePath = path.resolve(ROOT, `.${requested}`);
  if (!filePath.startsWith(`${ROOT}${path.sep}`)) return false;
  try {
    const stat = await fs.stat(filePath);
    if (!stat.isFile()) return false;
    const body = await fs.readFile(filePath);
    response.writeHead(200, { "Content-Type": MIME[path.extname(filePath).toLowerCase()] || "application/octet-stream", "Cache-Control": "no-store" });
    response.end(body);
    return true;
  } catch {
    return false;
  }
}

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);
  if (url.pathname.startsWith("/api/roadbook/") && request.method === "OPTIONS") {
    response.writeHead(204, corsHeaders(request));
    response.end();
    return;
  }
  if (url.pathname === "/api/roadbook/status" && request.method === "GET") {
    const apiKey = resolveApiKey();
    const model = resolveModel();
    response.writeHead(200, corsHeaders(request));
    response.end(JSON.stringify({ configured: Boolean(apiKey), model, paidFallback: false, hosted: false }));
    return;
  }
  if (url.pathname === "/api/roadbook/analyze" && request.method === "POST") {
    try {
      const result = await analyze(await readBody(request));
      response.writeHead(200, corsHeaders(request));
      response.end(JSON.stringify(result));
    } catch (error) {
      response.writeHead(error.status || 502, corsHeaders(request));
      response.end(JSON.stringify({ error: error.message || "赛道分析失败。" }));
    }
    return;
  }
  if (request.method === "GET" && await serveFile(request, response, url.pathname)) return;
  response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
  response.end("Not found");
});

if (require.main === module) {
  server.listen(PORT, "127.0.0.1", () => {
    const apiKey = resolveApiKey();
    const model = resolveModel();
    console.log(`MINI4WD KIT local server: http://127.0.0.1:${PORT}`);
    console.log(`Roadbook AI: ${apiKey ? `configured (${model})` : "not configured; add GEMINI_API_KEY to .env to enable image analysis"}`);
  });
}

module.exports = { readEnvFileKey, resolveApiKey, resolveModel, schema, server, validateAnalysis };
