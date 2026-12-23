import fs from "node:fs";
import path from "node:path";
import type { Browser, BrowserContext } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import {
  AUTH_STATE_DIR,
  CANONICAL_DEV_ACCOUNTS,
  getDevSupabaseConfig,
  type CanonicalQaRole,
} from "./env";

const MAX_STATE_AGE_MS = 20 * 60 * 1000;

export function hasDevPublicSupabaseConfig(): boolean {
  const { url, publishableKey } = getDevSupabaseConfig();
  return Boolean(url && publishableKey);
}

export function hasDevAdminCredentials(): boolean {
  const { url, secretKey } = getDevSupabaseConfig();
  return Boolean(url && secretKey);
}

export async function ensureRoleStorageState(
  browser: Browser,
  role: CanonicalQaRole
): Promise<string> {
  if (!fs.existsSync(AUTH_STATE_DIR)) {
    fs.mkdirSync(AUTH_STATE_DIR, { recursive: true });
  }

  const statePath = path.join(AUTH_STATE_DIR, `${role}.json`);
  if (fs.existsSync(statePath)) {
    const stat = fs.statSync(statePath);
    if (Date.now() - stat.mtimeMs < MAX_STATE_AGE_MS) {
      return statePath;
    }
  }

  const { url, secretKey } = getDevSupabaseConfig();
  if (!url || !secretKey) {
    throw new Error(
      "Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SECRET_KEY for Dev Playwright auth."
    );
  }

  const admin = createClient(url, secretKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const email = CANONICAL_DEV_ACCOUNTS[role];
  const { data, error } = await admin.auth.admin.generateLink({
    type: "magiclink",
    email,
  });

  const hashedToken = data?.properties?.hashed_token;
  if (error || !hashedToken) {
    throw new Error(
      `Failed to generate Dev magiclink for ${role} (${email}): ${error?.message || "missing hashed_token"}`
    );
  }

  const baseURL = process.env.QA_BASE_URL || "http://localhost:3000";
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();

  try {
    const callbackUrl = `/api/auth/callback?token_hash=${encodeURIComponent(hashedToken)}&type=magiclink&next=/dashboard`;
    await page.goto(callbackUrl, { waitUntil: "domcontentloaded" });
    await page.waitForURL((u) => !u.pathname.startsWith("/login"), {
      timeout: 20_000,
    });

    if (new URL(page.url()).pathname.startsWith("/login")) {
      throw new Error(`Authentication callback redirected back to /login for ${role}`);
    }

    await context.storageState({ path: statePath });
    return statePath;
  } finally {
    await context.close();
  }
}

export async function createAuthenticatedContext(
  browser: Browser,
  role: CanonicalQaRole,
  opts?: {
    viewport?: { width: number; height: number };
    theme?: "light" | "dark";
  }
): Promise<BrowserContext> {
  const storageState = await ensureRoleStorageState(browser, role);
  const baseURL = process.env.QA_BASE_URL || "http://localhost:3000";
  const theme = opts?.theme;

  const context = await browser.newContext({
    baseURL,
    storageState,
    viewport: opts?.viewport || { width: 1440, height: 900 },
    colorScheme: theme || "light",
  });

  if (theme) {
    await context.addInitScript((selectedTheme: "light" | "dark") => {
      try {
        localStorage.setItem("reachinternational-theme", selectedTheme);
      } catch {
        // Ignore storage errors
      }
    }, theme);
  }

  return context;
}
