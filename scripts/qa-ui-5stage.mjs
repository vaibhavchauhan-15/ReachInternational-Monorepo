#!/usr/bin/env node
/**
 * ReachInternational 5-Stage Post-Change UI/UX, Accessibility & UX Audit Runner
 *
 * Risk-tiered orchestrator enforcing `.agents/rules/post_change_5_stage_ui_qa.md`:
 *   Stage 1: Code-Level & Build Integrity (typecheck, lint, typography, haptics, parity, unit/mobile)
 *   Stage 2: Browser Automation (Playwright interactive & responsive across Mobile/Tablet/Desktop × Light/Dark)
 *   Stage 3: Visual Audit (Screenshot capture + geometry/DESIGN.md check; pixel baselines in --mode=full)
 *   Stage 4: Real Mobile Device / Android Emulator (Mobile Phone & Tablet Maestro + adb logcat)
 *   Stage 5: Accessibility & UX Audit (@axe-core/playwright, keyboard/focus-trap, Lighthouse CI on public/full)
 *
 * Usage:
 *   node scripts/qa-ui-5stage.mjs [--mode=fast|full] [--routes=/login,/operations]
 *                                  [--base-url=http://localhost:3000] [--web-only|--mobile-only]
 *                                  [--with-lighthouse] [--report=reports/qa-ui-latest.md]
 */

import fs from "node:fs";
import path from "node:path";
import { execSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

const args = process.argv.slice(2);
function getArgValue(prefix, fallback = null) {
  const match = args.find((a) => a.startsWith(`${prefix}=`));
  return match ? match.slice(prefix.length + 1) : fallback;
}

const MODE = getArgValue("--mode", "fast");
if (!["fast", "full"].includes(MODE)) {
  console.error("❌ Invalid --mode. Must be 'fast' or 'full'.");
  process.exit(1);
}

const WEB_ONLY = args.includes("--web-only");
const MOBILE_ONLY = args.includes("--mobile-only");
if (WEB_ONLY && MOBILE_ONLY) {
  console.error("❌ Cannot combine --web-only and --mobile-only.");
  process.exit(1);
}

const WITH_LIGHTHOUSE = args.includes("--with-lighthouse") || MODE === "full";
const ROUTES_OVERRIDE = getArgValue("--routes", process.env.QA_ROUTES || "");
const BASE_URL = getArgValue("--base-url", process.env.QA_BASE_URL || "http://localhost:3000");
const REPORT_PATH = path.resolve(
  ROOT_DIR,
  getArgValue("--report", "reports/qa-ui-latest.md")
);

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, "utf8");
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const idx = trimmed.indexOf("=");
    if (idx === -1) continue;
    const key = trimmed.slice(0, idx).trim();
    let val = trimmed.slice(idx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
  }
}

loadEnvFile(path.join(ROOT_DIR, ".env.local"));
loadEnvFile(path.join(ROOT_DIR, ".env"));
loadEnvFile(path.join(ROOT_DIR, "apps/web/.env.local"));
loadEnvFile(path.join(ROOT_DIR, "apps/web/.env"));

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || "";
if (SUPABASE_URL.includes("dhbbgfzbyatzvqafnsqp")) {
  console.error("❌ FATAL: Refusing to run 5-Stage UI QA against Production Supabase (dhbbgfzbyatzvqafnsqp).");
  process.exit(1);
}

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

async function isServerRunning(url) {
  try {
    const res = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(2500) });
    return res.ok;
  } catch {
    return false;
  }
}

function detectPublicMarketingChange(changedFiles) {
  const publicMarkers = [
    "apps/web/app/(marketing)/",
    "apps/web/app/login/",
    "apps/web/app/signup/",
    "apps/web/components/marketing/",
    "apps/web/app/page.tsx",
  ];
  return changedFiles.some((f) => publicMarkers.some((m) => f.startsWith(m)));
}

const results = [];

function recordResult({ stage, domain, command, status, durationSec, summary }) {
  results.push({ stage, domain, command, status, durationSec, summary });
  const color =
    status === "PASS"
      ? "\x1b[32m"
      : status === "FAIL"
        ? "\x1b[31m"
        : status === "BLOCKED"
          ? "\x1b[33m"
          : "\x1b[36m";
  console.log(`${color}[${status}]\x1b[0m ${stage} · ${domain} (${durationSec}s) — ${summary}`);
}

function runStep(stage, domain, command, extraEnv = {}, options = {}) {
  const start = Date.now();
  process.stdout.write(`\n▶ [${stage}] ${domain}: ${command}\n`);
  const res = spawnSync(command, {
    cwd: options.cwd || ROOT_DIR,
    shell: true,
    encoding: "utf8",
    env: { ...process.env, ...extraEnv },
    maxBuffer: 25 * 1024 * 1024,
  });
  const durationSec = ((Date.now() - start) / 1000).toFixed(2);
  const output = `${res.stdout || ""}\n${res.stderr || ""}`;

  if (res.status === 0) {
    if (/BLOCKED\s*\(/i.test(output) || /LIVE DEVICE EXECUTION: BLOCKED/i.test(output) || /LIGHTHOUSE CI: BLOCKED/i.test(output)) {
      const blockedLine =
        output
          .split(/\r?\n/)
          .find((l) => /BLOCKED/i.test(l))
          ?.replace(/^⚠️\s*/, "")
          .trim() || "Environment prerequisite unavailable";
      recordResult({ stage, domain, command, status: "BLOCKED", durationSec, summary: blockedLine.slice(0, 200) });
      return "BLOCKED";
    }
    const tail =
      output
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(-2)
        .join(" | ") || "Completed with exit 0";
    recordResult({ stage, domain, command, status: "PASS", durationSec, summary: tail.slice(0, 200) });
    return "PASS";
  }

  if (options.allowBlockedMatch && options.allowBlockedMatch.test(output)) {
    const blockedLine =
      output
        .split(/\r?\n/)
        .find((l) => options.allowBlockedMatch.test(l))
        ?.trim() || "Blocked by active dev lock/environment";
    recordResult({ stage, domain, command, status: "BLOCKED", durationSec, summary: blockedLine.slice(0, 200) });
    return "BLOCKED";
  }

  const errLines = output
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(-6)
    .join(" | ");
  console.error(output.slice(-2500));
  recordResult({
    stage,
    domain,
    command,
    status: "FAIL",
    durationSec,
    summary: `Exit ${res.status}: ${errLines.slice(0, 220)}`,
  });
  return "FAIL";
}

function writeReport(serverReused, hasPublicChange) {
  fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
  const now = new Date().toISOString();
  const hasFail = results.some((r) => r.status === "FAIL");
  const hasBlocked = results.some((r) => r.status === "BLOCKED");
  const overall = hasFail ? "FAIL" : hasBlocked ? "PARTIAL (PASS WITH BLOCKED CHECKS)" : "PASS";

  const rows = results
    .map(
      (r) =>
        `| ${r.stage} | ${r.domain} | \`${r.command}\` | **${r.status}** | ${r.durationSec}s | ${r.summary.replace(/\|/g, "\\|")} |`
    )
    .join("\n");

  const screenshotDir = path.join(ROOT_DIR, "reports/ui-qa-screenshots");
  const screenshots = fs.existsSync(screenshotDir)
    ? fs.readdirSync(screenshotDir).filter((f) => f.endsWith(".png"))
    : [];

  const md = `# ReachInternational 5-Stage UI/UX, Accessibility & UX Audit Report

- **Timestamp**: ${now}
- **Mode**: \`${MODE}\` (${MODE === "fast" ? "Fast UI Edit Loop" : "Full Feature / Release Gate"})
- **Target Web URL**: ${BASE_URL} (${serverReused ? "Reused live Dev server via QA_SKIP_WEBSERVER=1" : "Managed by Playwright webServer"})
- **Targeted Routes**: ${ROUTES_OVERRIDE || "Default public & operational routes"}
- **Supabase Environment**: Development (\`vlmxciuogczumumrwyot\`) — Production untouched
- **Overall Status**: **${overall}**

## 1. Stage-by-Stage Verification Results

| Stage | Domain | Command | Status | Duration | Evidence / Summary |
|---|---|---|---|---|---|
${rows}

## 2. Cross-Platform & Responsive Coverage
- **Web (\`apps/web\`)**: ${MOBILE_ONLY ? "NOT APPLICABLE (--mobile-only)" : MODE === "fast" ? "3-Tier Fast Matrix (375×812 Mobile, 768×1024 Tablet, 1440×900 Desktop + 320×568 Visual) × Light & Dark" : "Full 8-Viewport Matrix (320/375/430 Mobile, 768/1024 Tablet, 1366/1440/1920 Desktop) × Light & Dark + Cross-Browser"}
- **Android (\`apps/mobile\`)**: ${WEB_ONLY ? "NOT APPLICABLE (--web-only)" : "Phone (<=640px) & Tablet (641-1023px) breakpoint & typography/touch guards + Maestro YAML & live Android check when attached"}
- **iOS (\`apps/mobile\`)**: Static bundle/export & Node verifier only unless executed on macOS/iOS simulator or device
- **Lighthouse CI**: ${WITH_LIGHTHOUSE || hasPublicChange ? "Evaluated for public/release scope" : "Deferred (internal edit fast loop)"}
- **Visual Capture Screenshots**: ${screenshots.length} PNG(s) in \`reports/ui-qa-screenshots/\`
`;

  fs.writeFileSync(REPORT_PATH, md, "utf8");
  console.log(`\n📄 5-Stage UI QA report written to: ${path.relative(ROOT_DIR, REPORT_PATH)}`);
}

function summarizePlaywrightSpec(jsonReport, fileSubstring) {
  if (!jsonReport || !Array.isArray(jsonReport.suites)) return null;
  let passed = 0;
  let failed = 0;
  let skipped = 0;
  const failures = [];

  function walkSuite(suite) {
    const file = String(suite.file || "");
    const matchesFile = !fileSubstring || file.includes(fileSubstring);
    if (matchesFile && Array.isArray(suite.specs)) {
      for (const spec of suite.specs) {
        for (const testItem of spec.tests || []) {
          const outcome = testItem.status || "";
          if (outcome === "expected" || outcome === "passed") passed++;
          else if (outcome === "skipped") skipped++;
          else if (outcome === "unexpected" || outcome === "failed" || outcome === "flaky") {
            failed++;
            failures.push(spec.title);
          }
        }
      }
    }
    for (const child of suite.suites || []) walkSuite(child);
  }

  for (const s of jsonReport.suites) walkSuite(s);
  return { passed, failed, skipped, failures };
}

async function main() {
  console.log("================================================================");
  console.log(`  REACHINTERNATIONAL 5-STAGE UI/UX QA — MODE: ${MODE.toUpperCase()}`);
  console.log(`  Target URL: ${BASE_URL}${ROUTES_OVERRIDE ? ` | Routes: ${ROUTES_OVERRIDE}` : ""}`);
  console.log("================================================================");

  const changedFiles = getChangedFiles();
  const hasPublicChange = detectPublicMarketingChange(changedFiles);
  const serverReused = await isServerRunning(BASE_URL);
  const sharedPwEnv = {
    QA_BASE_URL: BASE_URL,
    ...(serverReused ? { QA_SKIP_WEBSERVER: "1" } : {}),
    ...(ROUTES_OVERRIDE ? { QA_ROUTES: ROUTES_OVERRIDE } : {}),
  };

  // ── STAGE 1: Code-Level & Build Integrity ───────────────────────────────────
  runStep(
    "Stage 1",
    "Secret & Client Boundary Scan",
    MODE === "fast" ? "node scripts/qa-secret-scan.mjs --changed --strict" : "node scripts/qa-secret-scan.mjs --strict"
  );
  runStep("Stage 1", "Monorepo TypeScript (7 workspaces)", "pnpm typecheck");

  if (!MOBILE_ONLY) {
    const changedWeb = changedFiles.filter(
      (f) => f.startsWith("apps/web/") && /\.(ts|tsx|js|mjs|cjs)$/.test(f)
    );
    if (MODE === "fast" && changedWeb.length > 0 && changedWeb.length <= 25) {
      const quoted = changedWeb.map((f) => `"${f.replace(/^apps\/web\//, "")}"`).join(" ");
      runStep("Stage 1", "Web ESLint (changed files)", `pnpm --filter @reachinternational/web exec eslint ${quoted}`);
    } else {
      runStep("Stage 1", "Web ESLint", "pnpm --filter @reachinternational/web lint");
    }
  }

  if (!WEB_ONLY) {
    runStep("Stage 1", "Mobile ESLint", "pnpm --filter @reachinternational/mobile lint");
    runStep("Stage 1", "Mobile Typography Guard", "node scripts/check-typography.mjs");
    runStep("Stage 1", "Mobile Touch & Haptics Guard", "node scripts/test-touch-haptics.mjs");
    runStep("Stage 1", "Mobile Unit & Invariant Suite", "node apps/mobile/test/index.mjs");
  }

  runStep("Stage 1", "Parity Rules & Skills Gate", "node scripts/test-parity-rules-and-skills.mjs");

  if (MODE === "full") {
    if (!MOBILE_ONLY) {
      runStep(
        "Stage 1",
        "Web Production Build",
        "pnpm --filter @reachinternational/web build",
        {},
        { allowBlockedMatch: /Build Guard Error/i }
      );
    }
    if (!WEB_ONLY) {
      runStep(
        "Stage 1",
        "Mobile Expo Bundle Export (Android & iOS)",
        "pnpm --filter @reachinternational/mobile exec expo export --platform android --platform ios --clear"
      );
    }
  }

  // ── STAGES 2, 3 & 5 (Web Browser, Visual Audit & Axe Accessibility) ─────────
  if (!MOBILE_ONLY) {
    const specs = [
      "e2e/04-responsive-and-themes.spec.ts",
      "e2e/07-visual-regression.spec.ts",
      "e2e/05-accessibility-axe.spec.ts",
    ];
    if (MODE === "full") {
      specs.unshift(
        "e2e/01-public-and-seo.spec.ts",
        "e2e/02-auth-and-rbac.spec.ts",
        "e2e/03-critical-workflows.spec.ts"
      );
    }

    const projectFlag = MODE === "full" ? "" : " --project=chromium";
    const pwCmd = `pnpm --filter @reachinternational/web exec playwright test ${specs.join(" ")}${projectFlag}`;

    const pwEnv = {
      ...sharedPwEnv,
      QA_VIEWPORT_TIER: MODE === "fast" ? "fast" : "all",
      QA_CAPTURE_SCREENSHOTS: "1",
      ...(MODE === "full" ? { QA_RUN_VISUAL: "1" } : {}),
    };

    const startPw = Date.now();
    process.stdout.write(`\n▶ [Stages 2/3/5] Running Playwright UI/Visual/A11y suite: ${pwCmd}\n`);
    const pwRes = spawnSync(pwCmd, {
      cwd: ROOT_DIR,
      shell: true,
      encoding: "utf8",
      env: { ...process.env, ...pwEnv },
      maxBuffer: 25 * 1024 * 1024,
    });
    const pwDuration = ((Date.now() - startPw) / 1000).toFixed(2);
    const pwOut = `${pwRes.stdout || ""}\n${pwRes.stderr || ""}`;
    if (pwRes.status !== 0) {
      console.error(pwOut.slice(-2500));
    }

    const jsonPath = path.join(ROOT_DIR, "apps/web/test-results/results.json");
    let jsonReport = null;
    if (fs.existsSync(jsonPath)) {
      try {
        jsonReport = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
      } catch {
        jsonReport = null;
      }
    }

    const s2 = summarizePlaywrightSpec(jsonReport, "04-responsive-and-themes");
    const s3 = summarizePlaywrightSpec(jsonReport, "07-visual-regression");
    const s5 = summarizePlaywrightSpec(jsonReport, "05-accessibility-axe");

    const mapStageStatus = (stats, label, stage, cmdLabel) => {
      if (!stats || (stats.passed === 0 && stats.failed === 0 && stats.skipped === 0)) {
        recordResult({
          stage,
          domain: label,
          command: cmdLabel,
          status: pwRes.status === 0 ? "PASS" : "FAIL",
          durationSec: pwDuration,
          summary: pwRes.status === 0 ? "Playwright completed cleanly" : `Exit ${pwRes.status}`,
        });
        return;
      }
      const status = stats.failed > 0 || (pwRes.status !== 0 && stats.passed === 0) ? "FAIL" : "PASS";
      const summary = `${stats.passed} passed, ${stats.skipped} skipped, ${stats.failed} failed${
        stats.failures.length ? ` (${stats.failures.slice(0, 2).join("; ")})` : ""
      }`;
      recordResult({ stage, domain: label, command: cmdLabel, status, durationSec: pwDuration, summary });
    };

    mapStageStatus(
      s2,
      MODE === "fast"
        ? "Web Responsive & Interactive (3-Tier × Light/Dark)"
        : "Web Responsive, Journeys & Cross-Browser (8-Viewport × Light/Dark)",
      "Stage 2",
      "playwright e2e/04-responsive-and-themes.spec.ts"
    );
    mapStageStatus(
      s3,
      MODE === "fast"
        ? "Visual Screenshot Capture & Geometry Audit"
        : "Visual Screenshot Audit & Pixel Baselines (@visual)",
      "Stage 3",
      "playwright e2e/07-visual-regression.spec.ts"
    );

    // ── STAGE 4: Real Mobile Device / Android Emulator ────────────────────────
    if (!WEB_ONLY) {
      runStep("Stage 4", "Mobile Maestro Static & Android Device Runner", "node scripts/qa-maestro.mjs");
    } else {
      recordResult({
        stage: "Stage 4",
        domain: "Mobile Maestro & Device Runner",
        command: "node scripts/qa-maestro.mjs",
        status: "NOT APPLICABLE",
        durationSec: "0.00",
        summary: "Skipped via --web-only flag.",
      });
    }

    mapStageStatus(
      s5,
      "WCAG 2.2 AA Accessibility (axe-core, Multi-Viewport & Keyboard)",
      "Stage 5",
      "playwright e2e/05-accessibility-axe.spec.ts"
    );

    if (WITH_LIGHTHOUSE) {
      runStep("Stage 5", "Lighthouse CI Performance, A11y & SEO", "node scripts/qa-lighthouse.mjs", {
        QA_BASE_URL: BASE_URL,
      });
    } else {
      recordResult({
        stage: "Stage 5",
        domain: "Lighthouse CI (Public Routes)",
        command: "node scripts/qa-lighthouse.mjs",
        status: "NOT APPLICABLE",
        durationSec: "0.00",
        summary: hasPublicChange
          ? "Deferred in fast loop (public routes modified — run `pnpm qa:ui -- --with-lighthouse` or `pnpm qa:ui:full` with server active)."
          : "Deferred in fast loop (runs automatically in --mode=full / qa:l3).",
      });
    }
  } else {
    recordResult({
      stage: "Stage 2",
      domain: "Web Browser Automation",
      command: "playwright e2e/04-responsive-and-themes.spec.ts",
      status: "NOT APPLICABLE",
      durationSec: "0.00",
      summary: "Skipped via --mobile-only flag.",
    });
    recordResult({
      stage: "Stage 3",
      domain: "Web Visual Screenshot Audit",
      command: "playwright e2e/07-visual-regression.spec.ts",
      status: "NOT APPLICABLE",
      durationSec: "0.00",
      summary: "Skipped via --mobile-only flag.",
    });
    runStep("Stage 4", "Mobile Maestro Static & Android Device Runner", "node scripts/qa-maestro.mjs");
    recordResult({
      stage: "Stage 5",
      domain: "Web Axe-Core & Lighthouse Audit",
      command: "playwright e2e/05-accessibility-axe.spec.ts",
      status: "NOT APPLICABLE",
      durationSec: "0.00",
      summary: "Skipped via --web-only/--mobile-only flag (mobile touch/haptics/UI-state parity verified in Stage 1).",
    });
  }

  writeReport(serverReused, hasPublicChange);

  const failed = results.filter((r) => r.status === "FAIL");
  if (failed.length > 0) {
    console.error(`\n❌ 5-Stage UI QA FAILED (${failed.length} failing check(s)).`);
    process.exit(1);
  }

  console.log("\n✅ 5-Stage UI QA completed with 0 failing checks.");
}

main().catch((err) => {
  console.error("❌ Unhandled 5-Stage UI QA error:", err);
  process.exit(1);
});
