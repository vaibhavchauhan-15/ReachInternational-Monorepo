#!/usr/bin/env node
/**
 * Discovers and runs all Mobile `lib` `__tests__` unit suites (`*.test.ts`, `*.test.mjs`).
 */

import fs from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const MOBILE_ROOT = path.resolve(__dirname, "..");
const LIB_ROOT = path.join(MOBILE_ROOT, "lib");

function collectLibTests(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectLibTests(fullPath, out);
    } else if (/\.test\.(ts|tsx|mjs)$/.test(entry.name) && fullPath.includes("__tests__")) {
      out.push(fullPath);
    }
  }
  return out;
}

const files = collectLibTests(LIB_ROOT).sort();
if (files.length === 0) {
  console.error("No Mobile lib __tests__ files found.");
  process.exit(1);
}

const loaderUrl = pathToFileURL(path.join(__dirname, "register-test-loader.mjs")).href;
console.log(`Running ${files.length} Mobile lib unit test suites...`);
const started = Date.now();
let failed = 0;

for (const file of files) {
  const rel = path.relative(MOBILE_ROOT, file);
  console.log(`\n▶ ${rel}`);
  const src = fs.readFileSync(file, "utf8");
  const hasOwnHooks = src.includes("registerHooks(");
  const args = hasOwnHooks
    ? ["--experimental-strip-types", file]
    : ["--experimental-strip-types", "--import", loaderUrl, file];

  const res = spawnSync(process.execPath, args, {
    cwd: MOBILE_ROOT,
    stdio: "inherit",
    env: { ...process.env, NODE_ENV: "test" },
  });
  if (res.status !== 0) failed++;
}

const durationSec = ((Date.now() - started) / 1000).toFixed(2);
if (failed > 0) {
  console.error(`\n❌ Mobile lib unit tests failed (${failed} failing file(s)) in ${durationSec}s.`);
  process.exit(1);
}

console.log(`\n✅ All ${files.length} Mobile lib unit test suites passed in ${durationSec}s.`);
