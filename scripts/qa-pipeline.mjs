#!/usr/bin/env node
/**
 * ReachInternational Automated QA & Regression Testing Pipeline (Levels 1, 2, 3)
 *
 * Risk-based orchestrator that reuses existing monorepo scripts and integrates
 * Playwright (E2E, 8-viewport responsive, Light/Dark themes, axe-core WCAG 2.2 AA,
 * security headers/API), pgTAP + RLS, Maestro, Lighthouse CI, OWASP ZAP, secret
 * scanning, and optional load testing.
 *
 * Usage:
 *   node scripts/qa-pipeline.mjs --level=1 [--changed]
 *   node scripts/qa-pipeline.mjs --level=2 [--base-url=http://localhost:3000] [--with-lighthouse]
 *   node scripts/qa-pipeline.mjs --level=3 [--with-load] [--skip-build] [--report=reports/qa-report-latest.md]
 */

import fs from "node:fs";
import path from "node:path";
import { execSync, spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { assertDevEnvSafe, loadDevSupabaseEnv } from "./lib/load-dev-env.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

const args = process.argv.slice(2);
function getArgValue(prefix, fallback = null) {
  const match = args.find((a) => a.startsWith(`${prefix}=`));
  return match ? match.slice(prefix.length + 1) : fallback;
}

const LEVEL = Number(getArgValue("--level", "1"));
if (![1, 2, 3].includes(LEVEL)) {
  console.error("❌ Invalid --level. Must be 1, 2, or 3.");
  process.exit(1);
}

const CHANGED_ONLY = args.includes("--changed");
const WITH_LIGHTHOUSE = args.includes("--with-lighthouse") || LEVEL === 3;
const WITH_LOAD = args.includes("--with-load");
const SKIP_BUILD = args.includes("--skip-build");
const BASE_URL = getArgValue("--base-url", process.env.QA_BASE_URL || "http://localhost:3000");
const REPORT_PATH = path.resolve(
  ROOT_DIR,
  getArgValue("--report", "reports/qa-report-latest.md")
);

// Always refuse Production targets in process.env / CLI args before anything runs,
// without mutating process.env during Level 1 offline Turbo runs.
assertDevEnvSafe({ processEnv: process.env, appBaseUrl: BASE_URL });

function getChangedFiles() {
  try {
    const raw = execSync(
      "git diff --name-only HEAD && git ls-files --others --exclude-standard",
      { cwd: ROOT_DIR, encoding: "utf8", shell: true }
    );
    return Array.from(
      new Set(
        raw
          .split(/\r?\n/)
          .map((s) => s.trim().replace(/\\/g, "/"))
          .filter(Boolean)
      )
    );
  } catch {
    return [];
  }
}

function analyzeImpact(files) {
  const impact = {
    web: files.some((f) => f.startsWith("apps/web/")),
    mobile: files.some((f) => f.startsWith("apps/mobile/")),
    permissions: files.some((f) => f.startsWith("packages/permissions/")),
    validation: files.some((f) => f.startsWith("packages/validation/")),
    utils: files.some((f) => f.startsWith("packages/utils/")),
    designTokens: files.some((f) => f.startsWith("packages/design-tokens/")),
    types: files.some((f) => f.startsWith("packages/types/")),
    supabase: files.some((f) => f.startsWith("supabase/")),
    rulesOrSecurity: files.some(
      (f) =>
        f.startsWith("security/") ||
        f.startsWith("rules/") ||
        f.startsWith(".agents/") ||
        f.startsWith("AI/RULES/") ||
        f === "AGENTS.md" ||
        f === "README.md"
    ),
    rootPkg: files.some((f) => f === "package.json" || f === "pnpm-lock.yaml"),
  };

  if (files.length === 0 || impact.rootPkg || impact.types) {
    impact.web = true;
    impact.mobile = true;
    impact.permissions = true;
    impact.validation = true;
    impact.utils = true;
    impact.designTokens = true;
    impact.rulesOrSecurity = true;
  }

  return impact;
}

const results = [];

function recordResult({ domain, command, status, durationSec, summary }) {
  results.push({ domain, command, status, durationSec, summary });
  const color =
    status === "PASS"
      ? "\x1b[32m"
      : status === "FAIL"
        ? "\x1b[31m"
        : status === "BLOCKED"
          ? "\x1b[33m"
          : "\x1b[36m";
  console.log(`${color}[${status}]\x1b[0m ${domain} (${durationSec}s) — ${summary}`);
}

function evaluateCommandOutcome(domain, command, status, output, durationSec, options = {}) {
  if (status === 0) {
    // Check if runner explicitly reported BLOCKED / NOT RUN honestly (case-sensitive sentinel)
    if (/(?:^|[^a-zA-Z0-9_])BLOCKED\s*\(/m.test(output) || /LIVE DEVICE EXECUTION:\s*BLOCKED/.test(output)) {
      const blockedLine =
        output
          .split(/\r?\n/)
          .find((l) => /BLOCKED\s*\(|LIVE DEVICE EXECUTION:\s*BLOCKED/.test(l))
          ?.replace(/^⚠️\s*/, "")
          .trim() || "Environment prerequisite unavailable";
      recordResult({
        domain,
        command,
        status: "BLOCKED",
        durationSec,
        summary: blockedLine,
      });
      return "BLOCKED";
    }

    const tail =
      output
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(-2)
        .join(" | ") || "Completed with exit 0";
    recordResult({ domain, command, status: "PASS", durationSec, summary: tail.slice(0, 180) });
    return "PASS";
  }

  if (options.allowBlockedMatch && options.allowBlockedMatch.test(output)) {
    const line =
      output
        .split(/\r?\n/)
        .find((l) => options.allowBlockedMatch.test(l))
        ?.trim() || "Blocked by active lock/environment";
    recordResult({ domain, command, status: "BLOCKED", durationSec, summary: line.slice(0, 180) });
    return "BLOCKED";
  }

  const errLines = output
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(-6)
    .join(" | ");
  console.error(`\n[${domain} FAILED output tail]\n${output.slice(-2500)}`);
  recordResult({
    domain,
    command,
    status: "FAIL",
    durationSec,
    summary: `Exit ${status}: ${errLines.slice(0, 220)}`,
  });
  return "FAIL";
}

function runCommandStep(domain, command, extraEnv = {}, options = {}) {
  const start = Date.now();
  process.stdout.write(`\n▶ ${domain}: ${command}\n`);
  const res = spawnSync(command, {
    cwd: ROOT_DIR,
    shell: true,
    encoding: "utf8",
    env: { ...process.env, ...extraEnv },
    maxBuffer: 20 * 1024 * 1024,
  });
  const durationSec = ((Date.now() - start) / 1000).toFixed(2);
  const output = `${res.stdout || ""}\n${res.stderr || ""}`;
  return evaluateCommandOutcome(domain, command, res.status, output, durationSec, options);
}

function runCommandStepAsync(domain, command, extraEnv = {}, options = {}) {
  return new Promise((resolve) => {
    const start = Date.now();
    process.stdout.write(`▶ [parallel] ${domain}: ${command}\n`);
    const child = spawn(command, {
      cwd: ROOT_DIR,
      shell: true,
      env: { ...process.env, ...extraEnv },
    });
    const chunks = [];
    child.stdout?.on("data", (d) => chunks.push(d));
    child.stderr?.on("data", (d) => chunks.push(d));
    child.on("close", (code) => {
      const durationSec = ((Date.now() - start) / 1000).toFixed(2);
      const output = Buffer.concat(chunks).toString("utf8");
      resolve(evaluateCommandOutcome(domain, command, code, output, durationSec, options));
    });
    child.on("error", (err) => {
      const durationSec = ((Date.now() - start) / 1000).toFixed(2);
      resolve(evaluateCommandOutcome(domain, command, 1, err.message, durationSec, options));
    });
  });
}

async function runParallelTasks(tasks, concurrency = 4) {
  let cursor = 0;
  async function worker() {
    while (cursor < tasks.length) {
      const task = tasks[cursor++];
      await runCommandStepAsync(task.domain, task.command, task.extraEnv || {}, task.options || {});
    }
  }
  const workers = Array.from({ length: Math.min(concurrency, tasks.length) }, () => worker());
  await Promise.all(workers);
}

function writeMarkdownReport(changedFiles, impact) {
  fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
  const now = new Date().toISOString();
  const hasFail = results.some((r) => r.status === "FAIL");
  const hasBlocked = results.some((r) => r.status === "BLOCKED");
  const overall = hasFail ? "FAIL" : hasBlocked ? "PARTIAL (PASS WITH BLOCKED CHECKS)" : "PASS";

  const rows = results
    .map(
      (r) =>
        `| ${r.domain} | \`${r.command}\` | **${r.status}** | ${r.durationSec}s | ${r.summary.replace(/\|/g, "\\|")} |`
    )
    .join("\n");

  const report = `# ReachInternational Automated QA & Regression Report

- **Timestamp**: ${now}
- **Pipeline Level**: Level ${LEVEL}
- **Target Web URL**: ${BASE_URL}
- **Supabase Environment**: ${LEVEL === 1 ? "None (Level 1 runs strictly offline)" : "Development (`vlmxciuogczumumrwyot`) — Production untouched"}
- **Overall Status**: **${overall}**

## 1. Scope & Change Impact
- **Changed Files Detected**: ${changedFiles.length}
- **Affected Domains**: ${Object.entries(impact)
    .filter(([, v]) => v)
    .map(([k]) => `\`${k}\``)
    .join(", ") || "none"}

## 2. Verification Matrix

| Domain | Command Executed | Status | Duration | Evidence / Summary |
|---|---|---|---|---|
${rows}

## 3. Responsive, Theme & Platform Coverage
- **Web Viewports (8 standard)**: 320×568, 375×812, 430×932, 768×1024, 1024×768, 1366×768, 1440×900, 1920×1080 (Light & Dark themes) — covered by Playwright \`04-responsive-and-themes.spec.ts\` in Level 2/3.
- **Native Mobile**: Node invariant battery (\`apps/mobile/test/run-tests.mjs\`), typography/touch guards, plus Maestro flows (\`apps/mobile/.maestro/\`) when device/emulator is attached.
- **iOS vs Android Separation**: Reported independently; never claim iOS passed unless executed on macOS/iOS simulator or device.
`;

  fs.writeFileSync(REPORT_PATH, report, "utf8");
  console.log(`\n📄 QA report written to: ${path.relative(ROOT_DIR, REPORT_PATH)}`);
}

async function main() {
  console.log("================================================================");
  console.log(`  REACHINTERNATIONAL QA & REGRESSION PIPELINE — LEVEL ${LEVEL}`);
  console.log(`  Target URL: ${BASE_URL}`);
  console.log("================================================================");

  if (LEVEL >= 2 || WITH_LIGHTHOUSE) {
    loadDevSupabaseEnv({
      requireServiceKey: false,
      requireAnonKey: false,
      applyToProcessEnv: true,
      appBaseUrl: BASE_URL,
    });
  }

  const changedFiles = getChangedFiles();
  const impact = analyzeImpact(changedFiles);

  // ── LEVEL 1: Mandatory Fast Offline Gate (target <= 2 min, ZERO Dev/Prod DB access) ──
  const l1Tasks = [
    {
      domain: "Secret & Client Boundary Scan",
      command: CHANGED_ONLY
        ? "node scripts/qa-secret-scan.mjs --changed --strict"
        : "node scripts/qa-secret-scan.mjs --strict",
    },
    {
      domain: "Monorepo TypeScript (7 workspaces)",
      command: "pnpm typecheck",
    },
    {
      domain: "Security Doc Link Integrity",
      command: "node scripts/verify-security-links.mjs",
    },
    {
      domain: "Parity Rules & Skills Gate",
      command: "node scripts/test-parity-rules-and-skills.mjs",
    },
  ];

  if (impact.web) {
    const changedWebTs = changedFiles.filter(
      (f) =>
        f.startsWith("apps/web/") &&
        /\.(ts|tsx|js|mjs|cjs)$/.test(f) &&
        fs.existsSync(path.join(ROOT_DIR, f))
    );
    if (!CHANGED_ONLY || changedWebTs.length > 0) {
      if (CHANGED_ONLY && changedWebTs.length <= 60) {
        const quoted = changedWebTs.map((f) => `"${f.replace(/^apps\/web\//, "")}"`).join(" ");
        l1Tasks.push({
          domain: "Web ESLint (changed files)",
          command: `pnpm --filter @reachinternational/web exec eslint ${quoted}`,
        });
      } else {
        l1Tasks.push({
          domain: "Web ESLint",
          command: "pnpm --filter @reachinternational/web lint",
        });
      }
    }
    l1Tasks.push({
      domain: "Web Unit & Security Tests",
      command: "pnpm --filter @reachinternational/web test",
    });
  }

  if (impact.mobile || impact.designTokens) {
    const changedMobileTs = changedFiles.filter(
      (f) =>
        f.startsWith("apps/mobile/") &&
        /\.(ts|tsx|js|mjs|cjs|jsx)$/.test(f) &&
        fs.existsSync(path.join(ROOT_DIR, f))
    );
    if (!CHANGED_ONLY || changedMobileTs.length > 0) {
      if (CHANGED_ONLY && changedMobileTs.length <= 60) {
        const quoted = changedMobileTs.map((f) => `"${f.replace(/^apps\/mobile\//, "")}"`).join(" ");
        l1Tasks.push({
          domain: "Mobile ESLint (changed files)",
          command: `pnpm --filter @reachinternational/mobile exec eslint ${quoted}`,
        });
      } else {
        l1Tasks.push({
          domain: "Mobile ESLint",
          command: "pnpm --filter @reachinternational/mobile lint",
        });
      }
    }
    l1Tasks.push(
      { domain: "Mobile Typography Guard", command: "node scripts/check-typography.mjs" },
      { domain: "Mobile Touch & Haptics Guard", command: "node scripts/test-touch-haptics.mjs" },
      { domain: "Mobile Unit & Core Suite", command: "pnpm --filter @reachinternational/mobile test" }
    );
  }

  if (impact.permissions) {
    l1Tasks.push({
      domain: "Permissions RBAC Tests",
      command: "pnpm --filter @reachinternational/permissions test",
    });
  }
  if (impact.validation) {
    l1Tasks.push({
      domain: "Validation Zod Tests",
      command: "pnpm --filter @reachinternational/validation test",
    });
  }
  if (impact.utils) {
    l1Tasks.push({
      domain: "Utils Business Logic Tests",
      command: "pnpm --filter @reachinternational/utils test",
    });
  }
  if (impact.designTokens) {
    l1Tasks.push({
      domain: "Design Tokens Tests",
      command: "pnpm --filter @reachinternational/design-tokens test",
    });
  }
  if (impact.supabase || impact.rulesOrSecurity) {
    l1Tasks.push(
      {
        domain: "Production Safety & Env Guard Tests",
        command: "node scripts/tests/test-production-safety-guards.mjs",
      },
      {
        domain: "Offline SQL Migration Contracts (319/320/Phase 6)",
        command:
          "node scripts/tests/test-phase3-migration-319-contract.mjs && node scripts/tests/test-phase4-migration-320-contract.mjs && node scripts/tests/test-phase6-migrations-and-overloads.mjs",
      }
    );
  }

  await runParallelTasks(l1Tasks, 4);

  // ── LEVEL 2: Before Merge / Feature Completion Gate ───────────────────────────
  if (LEVEL >= 2) {
    const hasDbSecret = Boolean(
      process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY
    );
    runCommandStep(
      "Monorepo Regression Suites",
      hasDbSecret ? "node scripts/run-all-tests.mjs" : "node scripts/run-all-tests.mjs --fast"
    );

    if (process.env.SUPABASE_ACCESS_TOKEN) {
      runCommandStep("Database pgTAP & RLS Suite", "node supabase/tests/run_pgtap_suite.mjs");
      runCommandStep("Dev DB Seed Integrity", "node supabase/verify_seed.mjs");
    } else {
      recordResult({
        domain: "Database pgTAP & RLS Suite",
        command: "node supabase/tests/run_pgtap_suite.mjs",
        status: "BLOCKED",
        durationSec: "0.00",
        summary: "SUPABASE_ACCESS_TOKEN not configured in environment.",
      });
    }

    if (!SKIP_BUILD) {
      runCommandStep(
        "Web Production Build",
        "pnpm --filter @reachinternational/web build",
        {},
        { allowBlockedMatch: /Build Guard Error/i }
      );
    }

    runCommandStep(
      "Web Playwright E2E, RBAC, 8-Viewport & Axe (Chromium)",
      "pnpm --filter @reachinternational/web exec playwright test e2e/01-public-and-seo.spec.ts e2e/02-auth-and-rbac.spec.ts e2e/03-critical-workflows.spec.ts e2e/04-responsive-and-themes.spec.ts e2e/05-accessibility-axe.spec.ts e2e/06-security-headers-and-api.spec.ts --project=chromium",
      { QA_BASE_URL: BASE_URL }
    );

    runCommandStep("Mobile Maestro E2E Validator/Runner", "node scripts/qa-maestro.mjs");
  }

  // ── LEVEL 3: Release Gate ────────────────────────────────────────────────────
  if (LEVEL === 3) {
    runCommandStep(
      "Web Playwright Cross-Browser (Chromium/Firefox/WebKit)",
      "pnpm --filter @reachinternational/web exec playwright test e2e/01-public-and-seo.spec.ts e2e/02-auth-and-rbac.spec.ts e2e/06-security-headers-and-api.spec.ts",
      { QA_BASE_URL: BASE_URL }
    );

    runCommandStep(
      "Web Visual Regression (@visual)",
      "pnpm --filter @reachinternational/web exec cross-env QA_RUN_VISUAL=1 playwright test e2e/07-visual-regression.spec.ts --project=chromium -g \"Release Pixel Baselines\"",
      { QA_BASE_URL: BASE_URL }
    );

    if (WITH_LIGHTHOUSE) {
      runCommandStep("Lighthouse CI Performance & A11y", "node scripts/qa-lighthouse.mjs", {
        QA_BASE_URL: BASE_URL,
      });
    }

    runCommandStep("OWASP ZAP Baseline Security Scan", "node scripts/qa-zap.mjs", {
      QA_BASE_URL: BASE_URL,
    });

    runCommandStep("Dependency Vulnerability Audit", "pnpm audit --audit-level=high");

    if (WITH_LOAD) {
      runCommandStep("Load Benchmark Harness", "node performance/load-test/scripts/run-load-benchmark.mjs");
    }
  } else if (WITH_LIGHTHOUSE) {
    runCommandStep("Lighthouse CI Performance & A11y", "node scripts/qa-lighthouse.mjs", {
      QA_BASE_URL: BASE_URL,
    });
  }

  writeMarkdownReport(changedFiles, impact);

  const failed = results.filter((r) => r.status === "FAIL");
  if (failed.length > 0) {
    console.error(`\n❌ QA Pipeline FAILED (${failed.length} failing gate(s)).`);
    process.exit(1);
  }

  console.log("\n✅ QA Pipeline completed with 0 failing gates.");
}

main().catch((err) => {
  console.error("❌ Unhandled QA pipeline error:", err);
  process.exit(1);
});
