/**
 * Shared Dev-DB Environment Loader for Node Integration & Security Test Scripts
 *
 * Loads env values from existing process.env first, then fills missing keys from:
 *   1. <repo>/.env.local
 *   2. <repo>/apps/web/.env.local
 *   3. <repo>/.env
 *
 * Strictly enforces Development-only execution: aborts if URL targets Production.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');

const DEV_PROJECT_REF = 'vlmxciuogczumumrwyot';
const PROD_PROJECT_REF = 'dhbbgfzbyatzvqafnsqp';
const DEFAULT_DEV_SUPABASE_URL = `https://${DEV_PROJECT_REF}.supabase.co`;

function parseDotEnvFile(filePath, envMap) {
  if (!fs.existsSync(filePath)) return;
  const raw = fs.readFileSync(filePath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    } else {
      const hashIdx = val.indexOf(' #');
      if (hashIdx !== -1) val = val.slice(0, hashIdx).trim();
    }
    if (!(key in envMap) && val !== '') {
      envMap[key] = val;
    }
  }
}

export function loadDevSupabaseEnv({
  requireServiceKey = true,
  requireAnonKey = false,
} = {}) {
  const fileEnv = {};
  for (const rel of ['.env.local', 'apps/web/.env.local', '.env']) {
    parseDotEnvFile(path.join(ROOT_DIR, rel), fileEnv);
  }

  const get = (key) => process.env[key] || fileEnv[key] || '';

  const supabaseUrl = get('NEXT_PUBLIC_SUPABASE_URL') || DEFAULT_DEV_SUPABASE_URL;
  if (supabaseUrl.includes(PROD_PROJECT_REF)) {
    throw new Error(
      `[loadDevSupabaseEnv] ABORT: NEXT_PUBLIC_SUPABASE_URL targets Production (${PROD_PROJECT_REF}). Test scripts may only target Development (${DEV_PROJECT_REF}).`
    );
  }

  const serviceKey = get('SUPABASE_SECRET_KEY') || get('SUPABASE_SERVICE_ROLE_KEY');
  const anonKey =
    get('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY') || get('NEXT_PUBLIC_SUPABASE_ANON_KEY');

  if (requireServiceKey && !serviceKey) {
    throw new Error(
      '[loadDevSupabaseEnv] Missing SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY) in environment or .env.local.'
    );
  }

  if (requireAnonKey && !anonKey) {
    throw new Error(
      '[loadDevSupabaseEnv] Missing NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY (or NEXT_PUBLIC_SUPABASE_ANON_KEY) in environment or .env.local.'
    );
  }

  return { supabaseUrl, serviceKey, anonKey };
}
