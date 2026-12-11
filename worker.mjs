import "./roadbook-schema.js";
import "./knowledge/roadbook/knowledge-bundle.js";

const MODEL = "gemini-3.1-flash-lite";
const MAX_BODY_BYTES = 7 * 1024 * 1024;
const MAX_IMAGE_BASE64_LENGTH = 6_800_000;
const PUBLIC_ASSETS = new Set([
  "/index.html",
  "/styles.css",
  "/app.js",
  "/pace-assist.js",
  "/roadbook.js",
  "/roadbook-storage.js",
  "/user-store.js",
  "/user-manager.js",
  "/demo-motors-50.json",
  "/ramp-simulator/vehicle-ramp-simulator.html",
  "/ramp-simulator/ramp-sim-core.js",
  "/ramp-simulator/ramp-sim-ui.js",
  "/corner-simulator/vehicle-corner-simulator.html",
  "/corner-simulator/corner-sim-core.js",
  "/corner-simulator/corner-sim-ui.js",
]);
const EMBEDDABLE_ASSETS = new Set([
  "/ramp-simulator/vehicle-ramp-simulator.html",
  "/corner-simulator/vehicle-corner-simulator.html",
]);

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
  });
}

function failure(message, status) {
  return jsonResponse({ error: message }, status);
}

function securityHeaders(source, { allowSameOriginFrame = false } = {}) {
  const headers = new Headers(source);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", allowSameOriginFrame ? "SAMEORIGIN" : "DENY");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  headers.set(
    "Content-Security-Policy",
    `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors ${allowSameOriginFrame ? "'self'" : "'none'"}`,
  );
  return headers;
}

function promptFor(body) {
  const markdown = globalThis.Mini4wdRoadbookKnowledge || [];
  const knowledge = markdown.map((file) => "\n\n<!-- " + file.name + " -->\n" + file.markdown).join("").slice(0, 24000);
  return [
    "你是迷你四驱车五轨赛道分析器。只分析跑道本身、跑道几何、起终点彩线和跑道上的难点文字；忽略作者排版、背景、网格、水印及装饰信息。",
    "",
    "固定规则：有彩色起点线时，蓝色通常为1道、白色为5道，其余按可见位置顺序；带黑白条纹的彩色线是终点，无黑白条纹的是起点。方向默认起点到终点，图中明确箭头优先。识别不清时把置信度调低并说明原因。",
    "",
    "自动分析只需：左弯、右弯、U形弯、起跳、最长直线段、最危险1至3段、可能插弯区域、低置信度区域。segments必须按从起点至终点的行驶顺序编号；坐标是整张原图归一化坐标(0至1)。label保留图上难点名称，rawName逐字保留可辨认的原文。laneOrder严格按1至5道依次输出5个字符串(如'1道 蓝色')，不可辨认的写'2道待确认'。轨道范围无法确认时laneStart/laneEnd为null，不得臆测。relativeLength是0至1的相对长度，最长直线为1；没有可靠比例时不能换算成米。只给可见证据支持的结果。路线必须引用有效segment id，轨道为1至5。防守路线优先少换道和容错；进攻路线优先短线/速度但说明风险。路线pathPoints应为按行驶顺序沿实际赛道中心/轨迹分布的归一化坐标，不要穿越赛道外空白区域。同时在track3d中按行驶顺序从起点至终点一节一节输出五轨跑道积木序列pieces（支持start、finish、straight、curve、digital_curve角弯、bank_30/bank_45/bank_60坡弯、mantou馒头、dragon_back龙脊、saddle_up_9/saddle_down_9/saddle_up_11/saddle_down_11/saddle_xl马鞍、ab/ba/big_ab/big_ba、wave_3d立体波浪、wave_2d平面波浪、lane_changer换道桥；fraction支持'1'、'3/4'、'1/2'、'1/4'，其中弯道/坡弯/角弯'1'=180°整组回环、'1/2'=90°直角弯、'1/4'=45°斜弯，dir填'left'/'right'/'none'）。不要生成虚构距离、赛道规则或无法从图中判断的物理结论。严格只输出指定JSON。",
    "",
    "用户补充：" + String(body.note || "无").slice(0, 1200),
    "",
    "用户已确认的修正：" + JSON.stringify(body.corrections || []).slice(0, 4000),
    "",
    "知识库 Markdown：" + knowledge,
  ].join("\n");
}

async function readRequestBody(request) {
  const declaredLength = Number(request.headers.get("content-length") || 0);
  if (declaredLength > MAX_BODY_BYTES) throw { status: 413, message: "图片数据过大，请压缩后重试（最大约 5 MB）。" };
  const reader = request.body?.getReader();
  if (!reader) throw { status: 400, message: "请求内容为空。" };
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      throw { status: 413, message: "图片数据过大，请压缩后重试（最大约 5 MB）。" };
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw { status: 400, message: "请求内容格式无效。" };
  }
}

async function checkRateLimits(request, env) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const [perIp, regional] = await Promise.all([
    env.ROADBOOK_IP_LIMITER.limit({ key: ip }),
    env.ROADBOOK_REGION_LIMITER.limit({ key: "roadbook-analyze" }),
  ]);
  return perIp.success && regional.success;
}

async function analyze(request, env) {
  if (!env.GEMINI_API_KEY) return failure("AI 服务尚未配置。", 503);
  try {
    if (!(await checkRateLimits(request, env))) return failure("请求过于频繁，请稍后再试。", 429);
    const body = await readRequestBody(request);
    if (!body || !/^image\/(png|jpeg|webp)$/.test(body.mimeType || "") || typeof body.imageBase64 !== "string") {
      return failure("赛道图片格式无效，请使用 PNG、JPG 或 WebP。", 400);
    }
    if (
      body.imageBase64.length > MAX_IMAGE_BASE64_LENGTH ||
      body.imageBase64.length % 4 !== 0 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(body.imageBase64)
    ) {
      return failure("图片过大或编码无效，请选择较小的图片后重试。", 413);
    }
    const { schema, validateAnalysis } = globalThis.Mini4wdRoadbookSchema;
    const response = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/" + MODEL + ":generateContent",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
        body: JSON.stringify({
          contents: [{
            role: "user",
            parts: [
              { text: promptFor(body) },
              { inlineData: { mimeType: body.mimeType, data: body.imageBase64 } },
            ],
          }],
          generationConfig: {
            responseFormat: { text: { mimeType: "application/json", schema } },
            temperature: 0.2,
            maxOutputTokens: 8192,
          },
        }),
      },
    );
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 429 || payload.error?.status === "RESOURCE_EXHAUSTED") {
        return failure("Gemini 额度或频率限制已达到；没有切换到其他模型。请稍后再试。", 429);
      }
      return failure(payload.error?.message || "模型服务返回 " + response.status, response.status >= 500 ? 502 : 400);
    }
    const text = payload.candidates?.[0]?.content?.parts?.map((part) => part.text || "").join("");
    if (!text) return failure("模型没有返回分析内容，请稍后重试。", 502);
    let analysis;
    try {
      analysis = validateAnalysis(JSON.parse(text));
    } catch {
      return failure("模型返回的路书结构无效，请稍后重新分析。", 502);
    }
    return jsonResponse({ analysis, model: MODEL, usage: payload.usageMetadata || {} });
  } catch (error) {
    return failure(error?.message || "赛道分析失败，请稍后重试。", error?.status || 502);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/roadbook/status") {
      if (request.method !== "GET") return failure("Method not allowed.", 405);
      return jsonResponse({ configured: Boolean(env.GEMINI_API_KEY), model: MODEL, paidFallback: false, hosted: true });
    }
    if (url.pathname === "/api/roadbook/analyze") {
      if (request.method !== "POST") return failure("Method not allowed.", 405);
      const origin = request.headers.get("Origin");
      if (origin) {
        let originHost = "";
        try {
          originHost = new URL(origin).host;
        } catch {
          return failure("Cross-origin requests are not allowed.", 403);
        }
        if (originHost !== url.host && originHost !== "servicewechat.com") {
          return failure("Cross-origin requests are not allowed.", 403);
        }
      }
      if (request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
        return failure("Content-Type must be application/json.", 415);
      }
      return analyze(request, env);
    }
    if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/knowledge/")) {
      return failure("Not found.", 404);
    }
    if (request.method !== "GET" && request.method !== "HEAD") return failure("Method not allowed.", 405);
    const assetPath = url.pathname === "/" ? "/index.html" : url.pathname;
    if (!PUBLIC_ASSETS.has(assetPath)) return failure("Not found.", 404);
    const response = await env.ASSETS.fetch(request);
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: securityHeaders(response.headers, { allowSameOriginFrame: EMBEDDABLE_ASSETS.has(assetPath) }),
    });
  },
};
