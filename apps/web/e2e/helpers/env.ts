import path from "node:path";
import {
  DEV_PROJECT_REF,
  MONOREPO_ROOT,
  PROD_PROJECT_REF,
  loadDevSupabaseEnv,
} from "../../../../scripts/lib/load-dev-env.mjs";

const WEB_ROOT = path.join(MONOREPO_ROOT, "apps/web");

export { DEV_PROJECT_REF, PROD_PROJECT_REF };

export function loadQaEnv() {
  const baseURL = process.env.QA_BASE_URL || "http://localhost:3000";
  return loadDevSupabaseEnv({
    requireServiceKey: false,
    requireAnonKey: false,
    applyToProcessEnv: true,
    appBaseUrl: baseURL,
  });
}

export function getDevSupabaseConfig() {
  const loaded = loadQaEnv();
  return {
    url: loaded.supabaseUrl,
    publishableKey: loaded.anonKey,
    secretKey: loaded.serviceKey,
  };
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
