const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const root = path.resolve(__dirname, "..");

let worker;
test("public Worker module loads with the shared roadbook schema and rules bundle", async () => {
  ({ default: worker } = await import("../worker.mjs"));
  assert.ok(globalThis.Mini4wdRoadbookSchema.schema);
  assert.equal(globalThis.Mini4wdRoadbookKnowledge.length, 1);
  assert.equal(globalThis.Mini4wdRoadbookKnowledge[0].name, "system-rules.md");
});

test("public status reveals model availability but never a credential", async () => {
  const response = await worker.fetch(
    new Request("https://mini4wd-kit.example/api/roadbook/status"),
    {},
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    configured: false,
    model: "gemini-3.1-flash-lite",
    paidFallback: false,
    hosted: true,
  });
});

test("public analysis requires same-origin JSON and rejects missing API credentials", async () => {
  const url = "https://mini4wd-kit.example/api/roadbook/analyze";
  const wrongOrigin = await worker.fetch(new Request(url, {
    method: "POST",
    headers: { Origin: "https://attacker.example", "Content-Type": "application/json" },
    body: "{}",
  }), {});
  assert.equal(wrongOrigin.status, 403);

  const wrongType = await worker.fetch(new Request(url, {
    method: "POST",
    headers: { Origin: "https://mini4wd-kit.example", "Content-Type": "text/plain" },
    body: "{}",
  }), {});
  assert.equal(wrongType.status, 415);

  const noKey = await worker.fetch(new Request(url, {
    method: "POST",
    headers: { Origin: "https://mini4wd-kit.example", "Content-Type": "application/json" },
    body: "{}",
  }), {});
  assert.equal(noKey.status, 503);
});

test("public analysis rate limits requests before sending them to Gemini", async () => {
  const limiter = { limit: async () => ({ success: false }) };
  const response = await worker.fetch(new Request("https://mini4wd-kit.example/api/roadbook/analyze", {
    method: "POST",
    headers: { Origin: "https://mini4wd-kit.example", "Content-Type": "application/json", "CF-Connecting-IP": "192.0.2.1" },
    body: "{}",
  }), {
    GEMINI_API_KEY: "test-key",
    ROADBOOK_IP_LIMITER: limiter,
    ROADBOOK_REGION_LIMITER: { limit: async () => ({ success: true }) },
  });
  assert.equal(response.status, 429);
});

test("public Worker serves only allowlisted assets and hides prompt knowledge URLs", async () => {
  const env = {
    ASSETS: { fetch: async (request) => new Response("ok:" + new URL(request.url).pathname) },
  };
  const page = await worker.fetch(new Request("https://mini4wd-kit.example/"), env);
  assert.equal(page.status, 200);
  assert.equal(await page.text(), "ok:/");
  assert.equal(page.headers.get("X-Frame-Options"), "DENY");
  assert.match(page.headers.get("Content-Security-Policy"), /frame-ancestors 'none'/);

  for (const simPath of ["/ramp-simulator/vehicle-ramp-simulator.html", "/corner-simulator/vehicle-corner-simulator.html"]) {
    const simHtml = await worker.fetch(new Request("https://mini4wd-kit.example" + simPath), env);
    assert.equal(simHtml.status, 200);
    assert.equal(simHtml.headers.get("X-Frame-Options"), "SAMEORIGIN");
    assert.match(simHtml.headers.get("Content-Security-Policy"), /frame-ancestors 'self'/);
  }
  for (const scriptPath of [
    "/ramp-simulator/ramp-sim-core.js", "/ramp-simulator/ramp-sim-ui.js",
    "/corner-simulator/corner-sim-core.js", "/corner-simulator/corner-sim-ui.js",
  ]) {
    const scriptRes = await worker.fetch(new Request("https://mini4wd-kit.example" + scriptPath), env);
    assert.equal(scriptRes.status, 200);
  }

  const prompt = await worker.fetch(new Request("https://mini4wd-kit.example/knowledge/roadbook/knowledge-bundle.js"), env);
  assert.equal(prompt.status, 404);
  const source = await worker.fetch(new Request("https://mini4wd-kit.example/server.js"), env);
  assert.equal(source.status, 404);
});

test("Cloudflare config routes the app through a rate-limited Worker and excludes private files from assets", () => {
  const config = JSON.parse(fs.readFileSync(path.join(root, "wrangler.jsonc"), "utf8"));
  const assetIgnore = fs.readFileSync(path.join(root, ".assetsignore"), "utf8");
  assert.equal(config.main, "worker.mjs");
  assert.equal(config.assets.run_worker_first, true);
  assert.deepEqual(config.ratelimits.map(({ name }) => name), ["ROADBOOK_IP_LIMITER", "ROADBOOK_REGION_LIMITER"]);
  for (const file of ["server.js", "worker.mjs", "knowledge", "tests", "README.md"]) {
    assert.match(assetIgnore, new RegExp("^\\*", "m"), "asset upload starts from a deny-all list");
    assert.equal(config.assets.directory, ".");
    assert.doesNotMatch(assetIgnore, new RegExp("^!" + file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?:/|$)", "m"));
  }
});
