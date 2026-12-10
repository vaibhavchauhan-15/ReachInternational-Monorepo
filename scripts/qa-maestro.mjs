#!/usr/bin/env node
/**
 * ReachInternational Native Mobile Maestro E2E Runner & Static Validator
 *
 * 1. Always validates apps/mobile/.maestro/config.yaml and every referenced flow YAML:
 *    - appId matches com.reachinternational.app
 *    - zero hardcoded passwords or Supabase secret keys
 *    - required YAML frontmatter & step structure present
 * 2. Checks whether `maestro` CLI and a booted Android device (`adb`) or iOS simulator exist.
 *    - If available: runs `maestro test apps/mobile/.maestro`.
 *    - If unavailable: reports BLOCKED / NOT RUN honestly (never fabricates PASS).
 *      Pass `--strict` to exit 1 when Maestro or a device/emulator is absent.
 */

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");
const MAESTRO_DIR = path.join(ROOT_DIR, "apps/mobile/.maestro");

const STRICT = process.argv.includes("--strict");
const EXPECTED_APP_ID = "com.reachinternational.app";

function commandExists(cmd) {
  const probe = process.platform === "win32" ? "where" : "which";
  const res = spawnSync(probe, [cmd], { encoding: "utf8", shell: false });
  return res.status === 0;
}

function hasConnectedDevice() {
  if (commandExists("adb")) {
    const res = spawnSync("adb", ["devices"], { encoding: "utf8" });
    if (res.status === 0) {
      const lines = res.stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith("List of devices"));
      if (lines.some((l) => /\bdevice$/.test(l))) {
        return { platform: "android", detail: lines.join(", ") };
      }
    }
  }
  if (process.platform === "darwin" && commandExists("xcrun")) {
    const res = spawnSync("xcrun", ["simctl", "list", "devices", "booted"], {
      encoding: "utf8",
    });
    if (res.status === 0 && /\(Booted\)/.test(res.stdout)) {
      return { platform: "ios", detail: "Booted iOS Simulator" };
    }
  }
  return null;
}

function validateMaestroSuite() {
  const configPath = path.join(MAESTRO_DIR, "config.yaml");
  if (!fs.existsSync(configPath)) {
    throw new Error(`Missing Maestro config: ${configPath}`);
  }

  const configText = fs.readFileSync(configPath, "utf8");
  if (!configText.includes(`appId: ${EXPECTED_APP_ID}`)) {
    throw new Error(`config.yaml must specify appId: ${EXPECTED_APP_ID}`);
  }

  const flowMatches = Array.from(configText.matchAll(/-\s+"([^"]+\.yaml)"/g)).map(
    (m) => m[1]
  );
  if (flowMatches.length === 0) {
    throw new Error("config.yaml declares 0 flow files.");
  }

  for (const flowFile of flowMatches) {
    const fullPath = path.join(MAESTRO_DIR, flowFile);
    if (!fs.existsSync(fullPath)) {
      throw new Error(`Missing declared Maestro flow: ${flowFile}`);
    }
    const content = fs.readFileSync(fullPath, "utf8");
    if (!content.includes(`appId: ${EXPECTED_APP_ID}`)) {
      throw new Error(`${flowFile} missing appId: ${EXPECTED_APP_ID}`);
    }
    if (!content.includes("\n---\n") && !content.includes("\r\n---\r\n")) {
      throw new Error(`${flowFile} missing Maestro '---' flow separator`);
    }
    if (/Password@|SUPABASE_SECRET_KEY|service_role/i.test(content)) {
      throw new Error(`${flowFile} contains forbidden hardcoded credentials`);
    }
  }

  return flowMatches;
}

function main() {
  console.log("================================================================");
  console.log("  REACHINTERNATIONAL — NATIVE MOBILE MAESTRO E2E RUNNER");
  console.log("================================================================\n");

  const flows = validateMaestroSuite();
  console.log(
    `✅ Static Maestro Flow Validation PASS (${flows.length} flows verified for ${EXPECTED_APP_ID}):`
  );
  for (const f of flows) console.log(`   - ${f}`);

  const hasMaestro = commandExists("maestro");
  const device = hasConnectedDevice();

  if (!hasMaestro || !device) {
    const reasons = [];
    if (!hasMaestro) reasons.push("maestro CLI not installed on host PATH");
    if (!device) reasons.push("no booted Android emulator/device or iOS simulator detected");
    console.log(`\n⚠️  LIVE DEVICE EXECUTION: BLOCKED / NOT RUN (${reasons.join("; ")}).`);
    console.log(
      "   Note: Full Android emulator Maestro execution runs in GitHub Actions (.github/workflows/qa-release.yml)."
    );
    process.exit(STRICT ? 1 : 0);
  }

  console.log(`\n▶ Running Maestro on ${device.platform} (${device.detail})...`);
  const envArgs = [];
  if (process.env.MAESTRO_EMAIL) envArgs.push("-e", `MAESTRO_EMAIL=${process.env.MAESTRO_EMAIL}`);
  if (process.env.MAESTRO_PASSWORD)
    envArgs.push("-e", `MAESTRO_PASSWORD=${process.env.MAESTRO_PASSWORD}`);

  const run = spawnSync("maestro", ["test", MAESTRO_DIR, ...envArgs], {
    cwd: ROOT_DIR,
    stdio: "inherit",
  });

  process.exit(run.status ?? 1);
}

try {
  main();
} catch (err) {
  console.error(`❌ Maestro validation/run error: ${err.message}`);
  process.exit(1);
}
