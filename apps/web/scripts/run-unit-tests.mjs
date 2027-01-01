#!/usr/bin/env node
/**
 * Discovers and executes all Web non-E2E unit & security tests (`*.test.ts` and `*.test.mjs`)
 * under `apps/web`, excluding `e2e/`, build outputs, and `node_modules/`.
 */

import fs from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WEB_ROOT = path.resolve(__dirname, "..");

const SKIP_DIRS = new Set([
  "node_modules",
  ".next",
  ".open-next",
  ".turbo",
  "e2e",
  "playwright-report",
  "test-results",
  ".playwright-auth",
]);

function collectTestFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      collectTestFiles(path.join(dir, entry.name), out);
    } else if (/\.test\.(ts|tsx|mjs)$/.test(entry.name)) {
      out.push(path.join(dir, entry.name));
    }
  }
  return out;
}

const files = collectTestFiles(WEB_ROOT).sort();
if (files.length === 0) {
  console.error("No Web test files found.");
  process.exit(1);
}

const tsTests = files.filter((f) => /\.test\.tsx?$/.test(f));
const mjsTests = files.filter((f) => f.endsWith(".test.mjs"));
const loaderUrl = pathToFileURL(path.join(__dirname, "register-test-loader.mjs")).href;

console.log(`Running ${files.length} Web unit & security test suites (${tsTests.length} .test.ts, ${mjsTests.length} .test.mjs)...`);
const started = Date.now();
let failed = 0;

if (tsTests.length > 0) {
  const res = spawnSync(
    process.execPath,
    ["--experimental-strip-types", "--import", loaderUrl, "--test", ...tsTests],
    { cwd: WEB_ROOT, stdio: "inherit", env: { ...process.env, NODE_ENV: "test" } }
  );
  if (res.status !== 0) failed++;
}

for (const mjsFile of mjsTests) {
  const rel = path.relative(WEB_ROOT, mjsFile);
  console.log(`\n▶ ${rel}`);
  const res = spawnSync(process.execPath, [mjsFile], {
    cwd: WEB_ROOT,
    stdio: "inherit",
    env: { ...process.env, NODE_ENV: "test" },
  });
  if (res.status !== 0) failed++;
}

const durationSec = ((Date.now() - started) / 1000).toFixed(2);
if (failed > 0) {
  console.error(`\n❌ Web test suite failed (${failed} failing target(s)) in ${durationSec}s.`);
  process.exit(1);
}

console.log(`\n✅ All ${files.length} Web test suites passed in ${durationSec}s.`);
