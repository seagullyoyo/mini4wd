#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const SELF_PATH = "scripts/git-upload.mjs";

const SECRET_RULES = [
  { name: "API Key / Token", regex: /(?:AIza[0-9A-Za-z_-]{20,}|sk-[0-9A-Za-z]{20,}|gh[po]_[0-9A-Za-z]{20,}|AKIA[0-9A-Z]{16})/ },
  { name: "Private Key", regex: /BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY/ },
  { name: "WeChat AppID", regex: /\bwx[0-9a-f]{16}\b/i },
  { name: "Local User Path", regex: /\/Users\/[A-Za-z0-9._-]+\// },
];

const FORBIDDEN_FILES = [
  /(?:^|\/)\.env(?:\..+)?$/,
  /(?:^|\/)\.dev\.vars(?:\..+)?$/,
  /\.local\.(?:js|json|jsonc)$/,
  /\.(?:pem|key)$/,
];

function git(args, options = {}) {
  return execFileSync("git", args, {
    encoding: "utf8",
    stdio: options.inherit ? "inherit" : ["ignore", "pipe", "pipe"],
  });
}

function defaultCommitMessage() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `Update ${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

function getChangedFiles() {
  const out = git(["-c", "core.quotepath=false", "status", "--porcelain", "-uall", "-z"]);
  const entries = out.split("\0");
  const files = [];
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (!entry) continue;
    const status = entry.slice(0, 2);
    const filePath = entry.slice(3);
    if (status[0] === "R" || status[0] === "C") {
      i += 1; // skip original path in -z output
    }
    if (status.includes("D")) continue;
    if (filePath) files.push(filePath);
  }
  return files;
}

function scanSecrets(files) {
  const findings = [];
  for (const rel of files) {
    if (rel === SELF_PATH || rel.endsWith(".env.example")) continue;
    if (FORBIDDEN_FILES.some((re) => re.test(rel))) {
      findings.push(`${rel}: 疑似本地/密钥配置文件`);
      continue;
    }
    const full = path.resolve(process.cwd(), rel);
    if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) continue;
    if (fs.statSync(full).size > 2 * 1024 * 1024) continue;
    const buf = fs.readFileSync(full);
    if (buf.includes(0)) continue; // skip binary files
    const lines = buf.toString("utf8").split("\n");
    lines.forEach((text, index) => {
      for (const rule of SECRET_RULES) {
        if (rule.regex.test(text)) {
          findings.push(`${rel}:${index + 1} [${rule.name}]`);
        }
      }
    });
  }
  return findings;
}

function hasUpstream() {
  try {
    git(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]);
    return true;
  } catch {
    return false;
  }
}

function unpushedCount() {
  if (!hasUpstream()) return 1;
  try {
    return Number(git(["rev-list", "--count", "@{u}..HEAD"]).trim()) || 0;
  } catch {
    return 0;
  }
}

function main() {
  const rawArgs = process.argv.slice(2);
  const dryRun = rawArgs.includes("--dry-run");
  const skipCheck = rawArgs.includes("--skip-check");
  const msgParts = rawArgs.filter((arg) => arg !== "--dry-run" && arg !== "--skip-check");
  const message = msgParts.join(" ").trim() || defaultCommitMessage();

  const status = git(["status", "--porcelain"]).trim();
  const branch = git(["rev-parse", "--abbrev-ref", "HEAD"]).trim();

  if (!status) {
    const ahead = unpushedCount();
    if (ahead === 0) {
      console.log("工作区干净，且没有未推送的提交。");
      return;
    }
    console.log(`工作区干净，发现 ${ahead} 个本地提交待推送到 ${branch}…`);
    if (!dryRun) {
      git(hasUpstream() ? ["push"] : ["push", "-u", "origin", branch], { inherit: true });
    }
    console.log("推送完成。");
    return;
  }

  if (!skipCheck) {
    const files = getChangedFiles();
    const findings = scanSecrets(files);
    if (findings.length > 0) {
      const limit = 25;
      console.error("检测到疑似敏感信息，已中止上传：");
      for (const item of findings.slice(0, limit)) console.error("  - " + item);
      if (findings.length > limit) {
        console.error(`  … 还有 ${findings.length - limit} 处未展开`);
      }
      console.error("\n请先脱敏后再重试；如确认是误报，可附加 --skip-check 跳过检查。");
      process.exit(1);
    }
  }

  console.log(`分支：${branch}`);
  console.log(`提交信息：${message}`);
  console.log("改动概览：");
  console.log(git(["-c", "core.quotepath=false", "status", "--short"]).trimEnd());

  if (dryRun) {
    console.log("\n[dry-run] 敏感信息检查通过，未执行 add / commit / push。");
    return;
  }

  git(["add", "-A"], { inherit: true });
  git(["commit", "-m", message], { inherit: true });
  git(hasUpstream() ? ["push"] : ["push", "-u", "origin", branch], { inherit: true });
  console.log("\n已成功提交并推送到 GitHub。");
}

main();
