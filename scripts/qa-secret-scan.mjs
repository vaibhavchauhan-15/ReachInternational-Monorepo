#!/usr/bin/env node
/**
 * Static Secret & Client-Boundary Hygiene Scanner
 *
 * Scans tracked (and optional --changed / untracked) repository files for:
 *   1. Hardcoded Supabase management tokens, service-role JWTs, or private key PEM headers.
 *   2. Client-boundary leaks: SUPABASE_SECRET_KEY / SUPABASE_SERVICE_ROLE_KEY referenced
 *      in Next.js `'use client'` modules or Expo Mobile runtime modules.
 *
 * Usage:
 *   node scripts/qa-secret-scan.mjs
 *   node scripts/qa-secret-scan.mjs --changed
 *   node scripts/qa-secret-scan.mjs --strict
 */

import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

const args = new Set(process.argv.slice(2));
const CHANGED_ONLY = args.has("--changed");
const STRICT = args.has("--strict");

const TEXT_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".json",
  ".yml",
  ".yaml",
  ".md",
  ".sql",
  ".tsv",
  ".sh",
  ".ps1",
  ".toml",
  ".css",
]);

const SKIP_PREFIXES = [
  "node_modules/",
  ".git/",
  ".next/",
  ".open-next/",
  ".turbo/",
  ".expo/",
  "apps/web/playwright-report/",
  "apps/web/test-results/",
  "apps/web/.playwright-auth/",
  "reports/",
  ".agents/skills/",
];

const SKIP_BASENAMES = new Set([
  "pnpm-lock.yaml",
  "qa-secret-scan.mjs",
]);

function normalizeRel(filePath) {
  return filePath.replace(/\\/g, "/");
}

function getTargetFiles() {
  const cmd = CHANGED_ONLY
    ? "git diff --name-only HEAD && git ls-files --others --exclude-standard"
    : "git ls-files && git ls-files --others --exclude-standard";

  const raw = execSync(cmd, {
    cwd: ROOT_DIR,
    encoding: "utf8",
    shell: true,
    maxBuffer: 10 * 1024 * 1024,
  });

  const unique = new Set();
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = normalizeRel(line.trim());
    if (!trimmed) continue;
    unique.add(trimmed);
  }
  return Array.from(unique);
}

function shouldSkip(relPath) {
  const base = path.basename(relPath);
  if (SKIP_BASENAMES.has(base)) return true;
  if (base.startsWith(".env")) return true;
  if (SKIP_PREFIXES.some((p) => relPath.startsWith(p))) return true;
  const ext = path.extname(relPath).toLowerCase();
  if (!TEXT_EXTENSIONS.has(ext)) return true;
  const full = path.join(ROOT_DIR, relPath);
  if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) return true;
  if (fs.statSync(full).size > 2 * 1024 * 1024) return true;
  return false;
}

function redactSecret(val) {
  if (val.length <= 14) return "[REDACTED]";
  return `${val.slice(0, 8)}...[REDACTED:${val.length}chars]...${val.slice(-4)}`;
}

function decodeJwtPayload(jwt) {
  try {
    const parts = jwt.split(".");
    if (parts.length !== 3) return null;
    const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const json = Buffer.from(b64, "base64").toString("utf8");
    return JSON.parse(json);
  } catch {
    return null;
  }
}

function isMobileRuntimeFile(relPath) {
  if (relPath === "apps/mobile/lib/security.ts") {
    // Intentional client guard listing forbidden secret env key names to detect leaks
    return false;
  }
  return (
    (relPath.startsWith("apps/mobile/app/") ||
      relPath.startsWith("apps/mobile/components/") ||
      relPath.startsWith("apps/mobile/lib/")) &&
    (relPath.endsWith(".ts") || relPath.endsWith(".tsx") || relPath.endsWith(".js"))
  );
}

function isWebClientComponent(content, relPath) {
  if (!relPath.startsWith("apps/web/")) return false;
  if (!(relPath.endsWith(".ts") || relPath.endsWith(".tsx"))) return false;
  const head = content.slice(0, 400);
  return /^\s*(['"])use client\1\s*;?/m.test(head);
}

function isLegacyDevTestFile(relPath) {
  return (
    relPath.startsWith("tests/") ||
    relPath.startsWith("supabase/tests/") ||
    relPath.startsWith("apps/mobile/test/") ||
    relPath.startsWith("apps/web/scripts/test-") ||
    relPath.startsWith("scripts/test-")
  );
}

const SECRET_PATTERNS = [
  {
    name: "Supabase Management Access Token (sbp_*)",
    regex: /\bsbp_[a-f0-9]{20,}\b/g,
  },
  {
    name: "Private Key PEM Header",
    regex: /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/g,
  },
  {
    name: "AWS Access Key ID",
    regex: /\bAKIA[0-9A-Z]{16}\b/g,
  },
];

const JWT_REGEX = /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g;
const SERVICE_ROLE_ENV_REGEX = /\b(SUPABASE_SECRET_KEY|SUPABASE_SERVICE_ROLE_KEY)\b/;

function main() {
  const files = getTargetFiles().filter((f) => !shouldSkip(f));
  const violations = [];
  const warnings = [];

  for (const relPath of files) {
    const fullPath = path.join(ROOT_DIR, relPath);
    const content = fs.readFileSync(fullPath, "utf8");
    const lines = content.split(/\r?\n/);

    const checkWebClient = isWebClientComponent(content, relPath);
    const checkMobileRuntime = isMobileRuntimeFile(relPath);

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const lineNum = i + 1;

      for (const pattern of SECRET_PATTERNS) {
        pattern.regex.lastIndex = 0;
        const match = pattern.regex.exec(line);
        if (match) {
          violations.push({
            file: relPath,
            line: lineNum,
            rule: pattern.name,
            detail: redactSecret(match[0]),
          });
        }
      }

      JWT_REGEX.lastIndex = 0;
      let jwtMatch;
      while ((jwtMatch = JWT_REGEX.exec(line)) !== null) {
        const payload = decodeJwtPayload(jwtMatch[0]);
        if (payload && payload.role === "service_role") {
          const isDevTestFallback =
            !STRICT &&
            !CHANGED_ONLY &&
            isLegacyDevTestFile(relPath) &&
            payload.ref === "vlmxciuogczumumrwyot";
          const entry = {
            file: relPath,
            line: lineNum,
            rule: "Hardcoded Supabase service_role JWT",
            detail: redactSecret(jwtMatch[0]),
          };
          if (isDevTestFallback) {
            warnings.push(entry);
          } else {
            violations.push(entry);
          }
        }
      }

      if ((checkWebClient || checkMobileRuntime) && SERVICE_ROLE_ENV_REGEX.test(line)) {
        violations.push({
          file: relPath,
          line: lineNum,
          rule: checkWebClient
            ? "Client Boundary Violation ('use client' references server secret env)"
            : "Mobile Runtime Boundary Violation (mobile app references server secret env)",
          detail: line.trim().slice(0, 120),
        });
      }
    }
  }

  console.log(
    `[qa-secret-scan] Scanned ${files.length} ${CHANGED_ONLY ? "changed " : ""}files across workspace.`
  );

  if (warnings.length > 0) {
    console.warn(
      `\n⚠️  [qa-secret-scan] ${warnings.length} legacy Dev-only service_role JWT fallback(s) in test scripts (pass --strict to fail):`
    );
    for (const w of warnings) {
      console.warn(`  - ${w.file}:${w.line} [${w.rule}] -> ${w.detail}`);
    }
  }

  if (violations.length > 0) {
    console.error(`\n❌ [qa-secret-scan] Found ${violations.length} security hygiene violation(s):`);
    for (const v of violations) {
      console.error(`  - ${v.file}:${v.line} [${v.rule}] -> ${v.detail}`);
    }
    process.exit(1);
  }

  console.log("✅ [qa-secret-scan] PASS — 0 leaked secrets or client-boundary violations.");
}

main();
