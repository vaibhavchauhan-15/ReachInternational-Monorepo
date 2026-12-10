#!/usr/bin/env node
/**
 * ReachInternational Automated pgTAP & RLS Verification Runner
 *
 * Executes `supabase/tests/critical_business_rules.test.sql` against the
 * Development Supabase project (`vlmxciuogczumumrwyot`) inside an atomic
 * rolled-back PL/pgSQL subtransaction block so zero test rows persist.
 *
 * Usage:
 *   node supabase/tests/run_pgtap_suite.mjs
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "../..");

const DEV_PROJECT_REF = "vlmxciuogczumumrwyot";
const PROD_PROJECT_REF = "dhbbgfzbyatzvqafnsqp";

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
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

loadEnvFile(path.join(ROOT_DIR, ".env.local"));
loadEnvFile(path.join(ROOT_DIR, ".env"));
loadEnvFile(path.join(ROOT_DIR, "apps/web/.env.local"));
loadEnvFile(path.join(ROOT_DIR, "apps/web/.env"));

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || "";
const accessToken = process.env.SUPABASE_ACCESS_TOKEN || "";

if (supabaseUrl.includes(PROD_PROJECT_REF)) {
  console.error(
    `❌ FATAL: Refusing to run pgTAP suite against Production (${PROD_PROJECT_REF}).`
  );
  process.exit(1);
}

if (!accessToken) {
  console.error(
    "❌ FATAL: Missing SUPABASE_ACCESS_TOKEN in environment or .env.local / apps/web/.env.local."
  );
  process.exit(1);
}

/**
 * Splits a SQL script into top-level semicolon-terminated statements while
 * respecting single-quoted strings, line comments (--), and dollar-quoted blocks ($tag$...$tag$).
 */
function splitSqlStatements(sql) {
  const statements = [];
  let current = "";
  let i = 0;
  let inSingleQuote = false;
  let dollarTag = null;

  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (!inSingleQuote && !dollarTag && ch === "-" && next === "-") {
      const nl = sql.indexOf("\n", i);
      if (nl === -1) break;
      i = nl + 1;
      continue;
    }

    if (!dollarTag && ch === "'") {
      current += ch;
      if (inSingleQuote && next === "'") {
        current += next;
        i += 2;
        continue;
      }
      inSingleQuote = !inSingleQuote;
      i++;
      continue;
    }

    if (!inSingleQuote && ch === "$") {
      const rest = sql.slice(i);
      const match = rest.match(/^\$([A-Za-z_][A-Za-z0-9_]*)?\$/);
      if (match) {
        const tag = match[0];
        if (!dollarTag) {
          dollarTag = tag;
        } else if (dollarTag === tag) {
          dollarTag = null;
        }
        current += tag;
        i += tag.length;
        continue;
      }
    }

    if (!inSingleQuote && !dollarTag && ch === ";") {
      const trimmed = current.trim();
      if (trimmed) statements.push(trimmed);
      current = "";
      i++;
      continue;
    }

    current += ch;
    i++;
  }

  const tail = current.trim();
  if (tail) statements.push(tail);
  return statements;
}

function buildTransactedTapWrapper(sql) {
  const statements = splitSqlStatements(sql).filter((stmt) => {
    const upper = stmt.trim().toUpperCase();
    return upper !== "BEGIN" && upper !== "ROLLBACK" && upper !== "COMMIT";
  });

  const blocks = [];
  for (const stmt of statements) {
    const trimmed = stmt.trim();
    if (/^DO\s+\$\$/i.test(trimmed)) {
      const inner = trimmed.replace(/^DO\s+\$\$/i, "").replace(/\$\$$/, "").trim();
      blocks.push(
        `  PERFORM 1;\n  ${inner.startsWith("DECLARE") ? inner : `BEGIN\n${inner}\n  END;`}`
      );
    } else if (/^SELECT\b/i.test(trimmed)) {
      // Remove optional trailing WHERE false placeholders
      if (/WHERE\s+false\s*$/i.test(trimmed)) {
        continue;
      }
      blocks.push(
        `  FOR _line IN ${trimmed} LOOP\n    _tap := array_append(_tap, _line::text);\n  END LOOP;`
      );
    } else {
      blocks.push(`  ${trimmed};`);
    }
  }

  return `
CREATE OR REPLACE FUNCTION pg_temp.run_reach_pgtap()
RETURNS TABLE(tap text)
LANGUAGE plpgsql
AS $fn$
DECLARE
  _tap text[] := ARRAY[]::text[];
  _line text;
BEGIN
  BEGIN
${blocks.join("\n")}
    RAISE EXCEPTION USING ERRCODE = 'P9999', MESSAGE = 'ROLLBACK_PGTAP';
  EXCEPTION WHEN SQLSTATE 'P9999' THEN
    -- Intentional rollback of all test mutations & role switches
    NULL;
  END;

  RETURN QUERY SELECT unnest(_tap);
END;
$fn$;

SELECT tap FROM pg_temp.run_reach_pgtap();
`;
}

async function run() {
  const sqlPath = path.join(__dirname, "critical_business_rules.test.sql");
  const rawSql = fs.readFileSync(sqlPath, "utf8");
  const query = buildTransactedTapWrapper(rawSql);

  console.log("================================================================");
  console.log("  REACHINTERNATIONAL — pgTAP & RLS DATABASE VERIFICATION");
  console.log(`  Target Dev Project: ${DEV_PROJECT_REF}`);
  console.log("================================================================\n");

  const resp = await fetch(
    `https://api.supabase.com/v1/projects/${DEV_PROJECT_REF}/database/query`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ query }),
    }
  );

  const payload = await resp.json();
  if (!resp.ok || !Array.isArray(payload)) {
    console.error("❌ pgTAP execution failed:", JSON.stringify(payload, null, 2));
    process.exit(1);
  }

  const lines = payload.map((row) => String(row.tap ?? ""));
  let planned = 0;
  let okCount = 0;
  let failCount = 0;

  for (const line of lines) {
    console.log(`  ${line}`);
    const planMatch = line.match(/^1\.\.(\d+)/);
    if (planMatch) planned = Number(planMatch[1]);
    if (line.startsWith("ok ")) okCount++;
    if (line.startsWith("not ok ")) failCount++;
  }

  console.log("\n----------------------------------------------------------------");
  console.log(
    `  pgTAP Summary: planned=${planned}, passed=${okCount}, failed=${failCount}`
  );
  console.log("----------------------------------------------------------------\n");

  if (planned === 0 || failCount > 0 || okCount !== planned) {
    console.error("❌ pgTAP verification FAILED.");
    process.exit(1);
  }

  console.log("✅ pgTAP & RLS Database Suite: 100% PASS (rolled back cleanly).");
}

run().catch((err) => {
  console.error("❌ Unhandled error in run_pgtap_suite.mjs:", err);
  process.exit(1);
});
