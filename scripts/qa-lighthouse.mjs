#!/usr/bin/env node
/**
 * ReachInternational Lighthouse CI Runner
 *
 * Audits Web Core Web Vitals, Accessibility, Best Practices, and SEO against
 * `apps/web/lighthouserc.cjs`. Checks target reachability and Chrome/Chromium
 * availability before running; reports BLOCKED honestly if unavailable.
 */

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { validateDevAppBaseUrl, loadDevSupabaseEnv } from "./lib/load-dev-env.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

const STRICT = process.argv.includes("--strict");
const BASE_URL = validateDevAppBaseUrl(
  process.env.QA_BASE_URL || "http://localhost:3000",
  "QA_BASE_URL"
);
loadDevSupabaseEnv({ requireServiceKey: false, requireAnonKey: false, appBaseUrl: BASE_URL });

function findChromiumExecutable() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) {
    return process.env.CHROME_PATH;
  }

  const candidates = [];
  if (process.platform === "win32") {
    candidates.push(
      "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
      "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
      "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"
    );
    const pwDir = path.join(process.env.LOCALAPPDATA || "", "ms-playwright");
    if (fs.existsSync(pwDir)) {
      for (const entry of fs.readdirSync(pwDir)) {
        if (entry.startsWith("chromium-")) {
          candidates.push(path.join(pwDir, entry, "chrome-win64", "chrome.exe"));
          candidates.push(path.join(pwDir, entry, "chrome-win", "chrome.exe"));
        }
      }
    }
  } else {
    candidates.push("/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser");
  }

  return candidates.find((p) => fs.existsSync(p)) || null;
}

async function isServerReachable(url) {
  try {
    const res = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(3000) });
    return res.ok;
  } catch {
    return false;
  }
}

async function main() {
  console.log("================================================================");
  console.log("  REACHINTERNATIONAL — LIGHTHOUSE CI WEB PERFORMANCE & A11Y");
  console.log(`  Target URL: ${BASE_URL}`);
  console.log("================================================================\n");

  const reachable = await isServerReachable(BASE_URL);
  if (!reachable) {
    console.log(`⚠️  LIGHTHOUSE CI: BLOCKED (${BASE_URL}/api/health is not reachable).`);
    console.log("   Start apps/web first or pass QA_BASE_URL=<running-url>.");
    process.exit(STRICT ? 1 : 0);
  }

  const chromePath = findChromiumExecutable();
  if (!chromePath) {
    console.log("⚠️  LIGHTHOUSE CI: BLOCKED (No Chrome/Chromium executable found).");
    process.exit(STRICT ? 1 : 0);
  }

  console.log(`Using browser: ${chromePath}`);
  const env = { ...process.env, CHROME_PATH: chromePath, QA_BASE_URL: BASE_URL };

  const res = spawnSync(
    "pnpm",
    ["dlx", "@lhci/cli@0.15.1", "autorun", "--config=apps/web/lighthouserc.cjs"],
    {
      cwd: ROOT_DIR,
      env,
      shell: true,
      stdio: "inherit",
    }
  );

  if (res.status !== 0) {
    console.error("\n❌ Lighthouse CI failed or encountered assertions error.");
    process.exit(res.status ?? 1);
  }

  console.log("\n✅ Lighthouse CI PASS — Reports saved to reports/lighthouse/");
}

main().catch((err) => {
  console.error("❌ Lighthouse CI runner error:", err);
  process.exit(1);
});
