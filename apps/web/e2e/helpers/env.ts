import fs from "node:fs";
import path from "node:path";

const WEB_ROOT = path.resolve(__dirname, "../..");
const MONOREPO_ROOT = path.resolve(WEB_ROOT, "../..");

export const DEV_PROJECT_REF = "vlmxciuogczumumrwyot";
export const PROD_PROJECT_REF = "dhbbgfzbyatzvqafnsqp";

function loadEnvFile(filePath: string) {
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

export function loadQaEnv() {
  loadEnvFile(path.join(WEB_ROOT, ".env.local"));
  loadEnvFile(path.join(WEB_ROOT, ".env"));
  loadEnvFile(path.join(MONOREPO_ROOT, ".env.local"));
  loadEnvFile(path.join(MONOREPO_ROOT, ".env"));

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
  if (url.includes(PROD_PROJECT_REF)) {
    throw new Error(
      `FATAL: Refusing to run Playwright QA against Production Supabase (${PROD_PROJECT_REF}).`
    );
  }
}

export function getDevSupabaseConfig() {
  loadQaEnv();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
  const publishableKey =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    "";
  const secretKey =
    process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  return { url, publishableKey, secretKey };
}

export type CanonicalQaRole =
  | "super_admin"
  | "admin"
  | "manager"
  | "supervisor"
  | "hr"
  | "operator";

export const CANONICAL_DEV_ACCOUNTS: Record<CanonicalQaRole, string> = {
  super_admin: "superadmin@reachinternational.co.in",
  admin: "admin@reachinternational.co.in",
  manager: "manager@reachinternational.co.in",
  supervisor: "supervisor@reachinternational.co.in",
  hr: "hr@reachinternational.co.in",
  operator: "amit.verma@reachinternational.co.in",
};

export const AUTH_STATE_DIR = path.join(WEB_ROOT, ".playwright-auth");
