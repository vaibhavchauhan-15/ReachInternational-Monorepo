#!/usr/bin/env node
/**
 * ReachInternational OWASP ZAP Security Baseline Scanner
 *
 * Runs OWASP ZAP baseline scan via Docker against a local/staging URL
 * (`QA_BASE_URL`, default http://localhost:3000) using `.zap/rules.tsv`.
 * Never targets Production (`reachinternational.co.in` or `dhbbgfzbyatzvqafnsqp`).
 *
 * If Docker is unavailable locally, exits 0 with an explicit BLOCKED message
 * (pass `--strict` to exit 1). Runs automatically in CI `.github/workflows/qa-release.yml`.
 */

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

const STRICT = process.argv.includes("--strict");
const TARGET_URL = process.env.QA_BASE_URL || "http://localhost:3000";

if (
  TARGET_URL.includes("reachinternational.co.in") ||
  TARGET_URL.includes("dhbbgfzbyatzvqafnsqp")
) {
  console.error(`❌ FATAL: Refusing to run OWASP ZAP scan against Production target: ${TARGET_URL}`);
  process.exit(1);
}

function isDockerReady() {
  const probe = spawnSync("docker", ["info"], { encoding: "utf8", shell: false });
  return probe.status === 0;
}

async function isTargetReachable(url) {
  try {
    const res = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(3000) });
    return res.ok;
  } catch {
    return false;
  }
}

async function main() {
  console.log("================================================================");
  console.log("  REACHINTERNATIONAL — OWASP ZAP BASELINE SECURITY SCAN");
  console.log(`  Target: ${TARGET_URL}`);
  console.log("================================================================\n");

  const rulesPath = path.join(ROOT_DIR, ".zap/rules.tsv");
  if (!fs.existsSync(rulesPath)) {
    console.error(`❌ Missing ZAP rules file: ${rulesPath}`);
    process.exit(1);
  }
  console.log("✅ Verified .zap/rules.tsv policy configuration.");

  if (!isDockerReady()) {
    console.log(
      "⚠️  OWASP ZAP SCAN: BLOCKED (Docker daemon not available locally — runs automatically in CI .github/workflows/qa-release.yml)."
    );
    process.exit(STRICT ? 1 : 0);
  }

  const reachable = await isTargetReachable(TARGET_URL);
  if (!reachable) {
    console.log(`⚠️  OWASP ZAP SCAN: BLOCKED (${TARGET_URL}/api/health is not reachable).`);
    process.exit(STRICT ? 1 : 0);
  }

  const reportsDir = path.join(ROOT_DIR, "reports/zap");
  fs.mkdirSync(reportsDir, { recursive: true });

  const containerTarget = TARGET_URL.replace("localhost", "host.docker.internal").replace(
    "127.0.0.1",
    "host.docker.internal"
  );

  const res = spawnSync(
    "docker",
    [
      "run",
      "--rm",
      "--add-host=host.docker.internal:host-gateway",
      "-v",
      `${ROOT_DIR}:/zap/wrk:rw`,
      "-t",
      "ghcr.io/zaproxy/zaproxy:stable",
      "zap-baseline.py",
      "-t",
      containerTarget,
      "-c",
      ".zap/rules.tsv",
      "-r",
      "reports/zap/zap-baseline-report.html",
      "-J",
      "reports/zap/zap-baseline-report.json",
    ],
    { cwd: ROOT_DIR, stdio: "inherit" }
  );

  process.exit(res.status ?? 1);
}

main().catch((err) => {
  console.error("❌ OWASP ZAP runner error:", err);
  process.exit(1);
});
