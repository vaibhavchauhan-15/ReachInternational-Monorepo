/**
 * Shared Environment & Target Safety Guard for ReachInternational Monorepo
 *
 * Strictly enforces Development-only defaults and explicit target validation:
 *   - Strict Dev allowlist: `vlmxciuogczumumrwyot`, `localhost`, `127.0.0.1`
 *     (exact hostname / project ref comparison — never substring checks).
 *   - Dev scripts load ONLY `<root>/.env.local` and `<root>/apps/web/.env.local`
 *     (never `.env` or `.env.production*`).
 *   - Checks all targets present (Supabase URLs, Management API project refs,
 *     Postgres database connection strings, JWT `ref` claims, and QA/monitor
 *     app base URLs) plus final `process.env`; aborts if any target is disallowed
 *     or if targets disagree.
 *   - Production-capable operational scripts must validate target consistency,
 *     default to dry-run where they would write, and require an exact CLI flag
 *     `--confirm-production=dhbbgfzbyatzvqafnsqp` (no env var override).
 */

import fs from 'node:fs';
import path from 'node:path';

export const DEV_PROJECT_REF = 'vlmxciuogczumumrwyot';
export const PROD_PROJECT_REF = 'dhbbgfzbyatzvqafnsqp';
export const DEFAULT_DEV_SUPABASE_URL = `https://${DEV_PROJECT_REF}.supabase.co`;
export const CONFIRM_PROD_FLAG_PREFIX = '--confirm-production=';

export const DEV_ENV_FILES = Object.freeze(['.env.local', 'apps/web/.env.local']);

const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1']);
const DEV_SUPABASE_HOST = `${DEV_PROJECT_REF}.supabase.co`;
const PROD_SUPABASE_HOST = `${PROD_PROJECT_REF}.supabase.co`;
const DEV_DB_HOST = `db.${DEV_PROJECT_REF}.supabase.co`;
const PROD_DB_HOST = `db.${PROD_PROJECT_REF}.supabase.co`;

const SUPABASE_URL_KEYS = [
  'NEXT_PUBLIC_SUPABASE_URL',
  'SUPABASE_URL',
  'EXPO_PUBLIC_SUPABASE_URL',
];
const MANAGEMENT_REF_KEYS = ['SUPABASE_PROJECT_REF', 'DEV_REF', 'DEV_PROJECT_REF'];
const DATABASE_URL_KEYS = [
  'DATABASE_URL',
  'POSTGRES_URL',
  'POSTGRES_PRISMA_URL',
  'POSTGRES_URL_NON_POOLING',
  'DIRECT_URL',
  'SUPABASE_DB_URL',
];
const JWT_KEY_ENV_KEYS = [
  'SUPABASE_SECRET_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'SUPABASE_SERVICE_KEY',
  'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
  'NEXT_PUBLIC_SUPABASE_ANON_KEY',
  'EXPO_PUBLIC_SUPABASE_ANON_KEY',
];
const APP_BASE_URL_KEYS = ['QA_BASE_URL', 'MONITOR_BASE_URL'];

function findMonorepoRoot(startDir) {
  let current = path.resolve(startDir || process.cwd());
  while (true) {
    if (
      fs.existsSync(path.join(current, 'pnpm-workspace.yaml')) &&
      fs.existsSync(path.join(current, 'scripts/lib/load-dev-env.mjs'))
    ) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      return path.resolve(startDir || process.cwd());
    }
    current = parent;
  }
}

export const MONOREPO_ROOT = findMonorepoRoot(
  typeof __dirname !== 'undefined' ? path.resolve(__dirname, '../..') : process.cwd()
);

function cleanString(value) {
  return typeof value === 'string' ? value.trim() : '';
}

export function parseDotEnvFile(filePath, envMap) {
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

export function parseJwtPayload(token) {
  const raw = cleanString(token);
  if (!raw) return null;
  const parts = raw.split('.');
  if (parts.length !== 3) return null;
  try {
    const json = Buffer.from(parts[1], 'base64url').toString('utf8');
    const parsed = JSON.parse(json);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function classifySupabaseHostname(hostname, allowProd) {
  const host = hostname.toLowerCase();
  if (host === DEV_SUPABASE_HOST) {
    return { targetKey: DEV_PROJECT_REF, projectRef: DEV_PROJECT_REF, kind: 'dev', hostname: host };
  }
  if (LOCAL_HOSTNAMES.has(host)) {
    return { targetKey: 'local', projectRef: 'local', kind: 'local', hostname: host };
  }
  if (allowProd && host === PROD_SUPABASE_HOST) {
    return { targetKey: PROD_PROJECT_REF, projectRef: PROD_PROJECT_REF, kind: 'prod', hostname: host };
  }
  return null;
}

export function validateTargetUrl(rawUrl, label = 'SUPABASE_URL', { allowProd = false } = {}) {
  const str = cleanString(rawUrl);
  if (!str) {
    throw new Error(`[safety-guard] ABORT: Missing ${label}.`);
  }
  let parsed;
  try {
    parsed = new URL(str);
  } catch {
    throw new Error(`[safety-guard] ABORT: Invalid URL in ${label}: "${str}".`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(
      `[safety-guard] ABORT: Invalid protocol "${parsed.protocol}" in ${label}.`
    );
  }
  const classified = classifySupabaseHostname(parsed.hostname, allowProd);
  if (!classified) {
    throw new Error(
      `[safety-guard] ABORT: Hostname "${parsed.hostname}" in ${label} is not in the allowed Dev list (${DEV_PROJECT_REF}, localhost, 127.0.0.1).`
    );
  }
  return classified;
}

export function validateDevTargetUrl(rawUrl, label = 'SUPABASE_URL') {
  return validateTargetUrl(rawUrl, label, { allowProd: false });
}

export function validateProjectRef(rawRef, label = 'SUPABASE_PROJECT_REF', { allowProd = false } = {}) {
  const ref = cleanString(rawRef);
  if (!ref) {
    throw new Error(`[safety-guard] ABORT: Missing ${label}.`);
  }
  if (ref === DEV_PROJECT_REF) {
    return { targetKey: DEV_PROJECT_REF, projectRef: DEV_PROJECT_REF, kind: 'dev' };
  }
  if (allowProd && ref === PROD_PROJECT_REF) {
    return { targetKey: PROD_PROJECT_REF, projectRef: PROD_PROJECT_REF, kind: 'prod' };
  }
  throw new Error(
    `[safety-guard] ABORT: Project ref "${ref}" in ${label} is not in the allowed Dev list (${DEV_PROJECT_REF}).`
  );
}

export function validateDevProjectRef(rawRef, label = 'SUPABASE_PROJECT_REF') {
  return validateProjectRef(rawRef, label, { allowProd: false });
}

function extractPoolerUserRef(username) {
  const user = cleanString(username);
  if (!user) return '';
  const dotIdx = user.indexOf('.');
  return dotIdx === -1 ? '' : user.slice(dotIdx + 1).trim();
}

export function validateDatabaseUrl(rawConnStr, label = 'DATABASE_URL', { allowProd = false } = {}) {
  const str = cleanString(rawConnStr);
  if (!str) {
    throw new Error(`[safety-guard] ABORT: Missing ${label}.`);
  }
  let parsed;
  try {
    parsed = new URL(str);
  } catch {
    throw new Error(`[safety-guard] ABORT: Invalid connection string in ${label}.`);
  }
  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new Error(
      `[safety-guard] ABORT: Unsupported protocol "${parsed.protocol}" in ${label}.`
    );
  }

  const host = parsed.hostname.toLowerCase();
  const username = decodeURIComponent(parsed.username || '');
  const userRef = extractPoolerUserRef(username);

  if (LOCAL_HOSTNAMES.has(host)) {
    if (userRef && userRef !== 'local') {
      throw new Error(
        `[safety-guard] ABORT: Local ${label} user specifies unexpected tenant ref "${userRef}".`
      );
    }
    return { targetKey: 'local', projectRef: 'local', kind: 'local', hostname: host };
  }

  if (host === DEV_DB_HOST) {
    if (userRef && userRef !== DEV_PROJECT_REF) {
      throw new Error(
        `[safety-guard] ABORT: ${label} hostname targets ${DEV_PROJECT_REF} but username targets "${userRef}".`
      );
    }
    return { targetKey: DEV_PROJECT_REF, projectRef: DEV_PROJECT_REF, kind: 'dev', hostname: host };
  }

  if (allowProd && host === PROD_DB_HOST) {
    if (userRef && userRef !== PROD_PROJECT_REF) {
      throw new Error(
        `[safety-guard] ABORT: ${label} hostname targets ${PROD_PROJECT_REF} but username targets "${userRef}".`
      );
    }
    return { targetKey: PROD_PROJECT_REF, projectRef: PROD_PROJECT_REF, kind: 'prod', hostname: host };
  }

  if (/^aws-\d+-[a-z0-9-]+\.pooler\.supabase\.com$/.test(host)) {
    if (!userRef) {
      throw new Error(
        `[safety-guard] ABORT: Pooler ${label} must include project ref in username (postgres.<ref>).`
      );
    }
    return validateProjectRef(userRef, `${label} pooler user`, { allowProd });
  }

  throw new Error(
    `[safety-guard] ABORT: Database host "${host}" in ${label} is not in the allowed Dev list (${DEV_PROJECT_REF}, localhost, 127.0.0.1).`
  );
}

export function validateDevDatabaseUrl(rawConnStr, label = 'DATABASE_URL') {
  return validateDatabaseUrl(rawConnStr, label, { allowProd: false });
}

export function validateDevAppBaseUrl(rawUrl, label = 'QA_BASE_URL') {
  const str = cleanString(rawUrl);
  if (!str) {
    throw new Error(`[safety-guard] ABORT: Missing ${label}.`);
  }
  let parsed;
  try {
    parsed = new URL(str);
  } catch {
    throw new Error(`[safety-guard] ABORT: Invalid URL in ${label}: "${str}".`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(
      `[safety-guard] ABORT: Invalid protocol "${parsed.protocol}" in ${label}.`
    );
  }
  const host = parsed.hostname.toLowerCase();
  if (!LOCAL_HOSTNAMES.has(host)) {
    throw new Error(
      `[safety-guard] ABORT: Refusing non-local target host "${host}" in ${label}. Allowed hosts: localhost, 127.0.0.1.`
    );
  }
  return str;
}

export function assertSafeBaseUrl(rawUrl, label = 'QA_BASE_URL') {
  return validateDevAppBaseUrl(rawUrl, label);
}

export function validateManagementApiUrl(rawUrl, label = 'MANAGEMENT_API_URL', { allowProd = false } = {}) {
  const str = cleanString(rawUrl);
  let parsed;
  try {
    parsed = new URL(str);
  } catch {
    throw new Error(`[safety-guard] ABORT: Invalid Management API URL in ${label}.`);
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== 'api.supabase.com') {
    throw new Error(
      `[safety-guard] ABORT: Unexpected Management API host "${host}" in ${label}.`
    );
  }
  const match = parsed.pathname.match(/^\/v1\/projects\/([^/]+)(?:\/|$)/);
  if (!match) {
    throw new Error(`[safety-guard] ABORT: Missing project ref in ${label}: "${str}".`);
  }
  return validateProjectRef(match[1], label, { allowProd });
}

function validateJwtKeyTarget(rawToken, label, { allowProd = false } = {}) {
  const payload = parseJwtPayload(rawToken);
  if (!payload || typeof payload.ref !== 'string' || !payload.ref.trim()) {
    return null;
  }
  const ref = payload.ref.trim();
  if (ref === 'supabase-demo' || ref === 'local') {
    return { targetKey: 'local', projectRef: 'local', kind: 'local' };
  }
  return validateProjectRef(ref, `${label} JWT ref`, { allowProd });
}

function collectAndValidateTargets(sourceEnv, sourceName, { allowProd = false, extraTargets = [] } = {}) {
  const found = [];

  for (const key of SUPABASE_URL_KEYS) {
    const val = cleanString(sourceEnv?.[key]);
    if (val) {
      found.push({
        source: `${sourceName}:${key}`,
        ...validateTargetUrl(val, `${sourceName}:${key}`, { allowProd }),
      });
    }
  }

  for (const key of MANAGEMENT_REF_KEYS) {
    const val = cleanString(sourceEnv?.[key]);
    if (val) {
      found.push({
        source: `${sourceName}:${key}`,
        ...validateProjectRef(val, `${sourceName}:${key}`, { allowProd }),
      });
    }
  }

  for (const key of DATABASE_URL_KEYS) {
    const val = cleanString(sourceEnv?.[key]);
    if (val) {
      found.push({
        source: `${sourceName}:${key}`,
        ...validateDatabaseUrl(val, `${sourceName}:${key}`, { allowProd }),
      });
    }
  }

  for (const key of JWT_KEY_ENV_KEYS) {
    const val = cleanString(sourceEnv?.[key]);
    if (val) {
      const jwtTarget = validateJwtKeyTarget(val, `${sourceName}:${key}`, { allowProd });
      if (jwtTarget) {
        found.push({ source: `${sourceName}:${key}`, ...jwtTarget });
      }
    }
  }

  for (const key of APP_BASE_URL_KEYS) {
    const val = cleanString(sourceEnv?.[key]);
    if (val) {
      validateDevAppBaseUrl(val, `${sourceName}:${key}`);
    }
  }

  for (const extra of extraTargets) {
    if (!extra || !cleanString(extra.value)) continue;
    const label = extra.label || 'extraTarget';
    const val = cleanString(extra.value);
    if (extra.type === 'url') {
      found.push({ source: label, ...validateTargetUrl(val, label, { allowProd }) });
    } else if (extra.type === 'ref') {
      found.push({ source: label, ...validateProjectRef(val, label, { allowProd }) });
    } else if (extra.type === 'db') {
      found.push({ source: label, ...validateDatabaseUrl(val, label, { allowProd }) });
    } else if (extra.type === 'mgmt-url') {
      found.push({ source: label, ...validateManagementApiUrl(val, label, { allowProd }) });
    } else if (extra.type === 'app-url') {
      validateDevAppBaseUrl(val, label);
    } else {
      throw new Error(`[safety-guard] ABORT: Unknown extra target type "${extra.type}" for ${label}.`);
    }
  }

  return found;
}

function assertSingleAgreedTarget(observations) {
  if (observations.length === 0) return null;
  const distinctKeys = [...new Set(observations.map((o) => o.targetKey))];
  if (distinctKeys.length > 1) {
    const summary = observations.map((o) => `${o.source}=${o.targetKey}`).join(', ');
    throw new Error(
      `[safety-guard] ABORT: Target values disagree (${summary}). Refusing ambiguous execution.`
    );
  }
  return observations[0];
}

export function assertDevEnvSafe({
  env = {},
  processEnv = process.env,
  extraTargets = [],
  appBaseUrl = '',
} = {}) {
  const procTargets = collectAndValidateTargets(processEnv, 'process.env', {
    allowProd: false,
    extraTargets,
  });
  const envTargets = collectAndValidateTargets(env, 'env', { allowProd: false });
  if (cleanString(appBaseUrl)) {
    validateDevAppBaseUrl(appBaseUrl, 'appBaseUrl');
  }
  return assertSingleAgreedTarget([...procTargets, ...envTargets]);
}

export function assertSafeClientTarget(clientOrUrl, label = 'Supabase client') {
  const rawUrl =
    typeof clientOrUrl === 'string'
      ? clientOrUrl
      : clientOrUrl?.supabaseUrl || clientOrUrl?.rest?.url || '';
  if (!cleanString(rawUrl)) {
    throw new Error(
      `[safety-guard] ABORT: Missing Supabase URL on ${label}. Refusing unverified client target.`
    );
  }
  return validateDevTargetUrl(rawUrl, label);
}

function loadOnlyAllowedFiles(rootDir, relativeFiles) {
  const fileEnv = {};
  for (const rel of relativeFiles) {
    parseDotEnvFile(path.join(rootDir, rel), fileEnv);
  }
  return fileEnv;
}

function mergeEnvPreferProcess(processEnv, fileEnv) {
  const merged = { ...fileEnv };
  for (const [k, v] of Object.entries(processEnv || {})) {
    if (cleanString(v) !== '') {
      merged[k] = v;
    }
  }
  return merged;
}

export function loadDevSupabaseEnv({
  requireServiceKey = true,
  requireAnonKey = false,
  requireManagementToken = false,
  allowMissingCredentials = false,
  applyToProcessEnv = false,
  appBaseUrl = '',
  extraTargets = [],
  rootDir = MONOREPO_ROOT,
  processEnv = process.env,
} = {}) {
  // Dev scripts MUST load only .env.local and apps/web/.env.local (never .env).
  const fileEnv = loadOnlyAllowedFiles(rootDir, DEV_ENV_FILES);
  const merged = mergeEnvPreferProcess(processEnv, fileEnv);

  const agreed = assertDevEnvSafe({
    env: merged,
    processEnv,
    extraTargets,
    appBaseUrl,
  });

  const explicitUrl =
    cleanString(merged.NEXT_PUBLIC_SUPABASE_URL) ||
    cleanString(merged.SUPABASE_URL) ||
    cleanString(merged.EXPO_PUBLIC_SUPABASE_URL);

  const explicitRef =
    cleanString(merged.SUPABASE_PROJECT_REF) ||
    cleanString(merged.DEV_REF) ||
    cleanString(merged.DEV_PROJECT_REF);

  const supabaseUrl =
    explicitUrl ||
    (agreed?.kind === 'local' ? 'http://127.0.0.1:54321' : DEFAULT_DEV_SUPABASE_URL);

  const resolvedUrlMeta = validateDevTargetUrl(supabaseUrl, 'resolved supabaseUrl');
  const projectRef = explicitRef || resolvedUrlMeta.projectRef;
  if (resolvedUrlMeta.kind === 'dev') {
    validateDevProjectRef(projectRef, 'resolved projectRef');
  }

  const serviceKey =
    cleanString(merged.SUPABASE_SECRET_KEY) ||
    cleanString(merged.SUPABASE_SERVICE_ROLE_KEY) ||
    cleanString(merged.SUPABASE_SERVICE_KEY);

  const anonKey =
    cleanString(merged.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) ||
    cleanString(merged.NEXT_PUBLIC_SUPABASE_ANON_KEY) ||
    cleanString(merged.EXPO_PUBLIC_SUPABASE_ANON_KEY);

  const accessToken = cleanString(merged.SUPABASE_ACCESS_TOKEN);

  if (requireServiceKey && !serviceKey) {
    if (allowMissingCredentials) {
      return {
        skipped: true,
        missing: 'SUPABASE_SECRET_KEY',
        supabaseUrl,
        serviceKey,
        anonKey,
        accessToken,
        projectRef,
        targetKind: resolvedUrlMeta.kind,
        env: merged,
      };
    }
    throw new Error(
      '[loadDevSupabaseEnv] Missing SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY) in environment or .env.local.'
    );
  }

  if (requireAnonKey && !anonKey) {
    if (allowMissingCredentials) {
      return {
        skipped: true,
        missing: 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
        supabaseUrl,
        serviceKey,
        anonKey,
        accessToken,
        projectRef,
        targetKind: resolvedUrlMeta.kind,
        env: merged,
      };
    }
    throw new Error(
      '[loadDevSupabaseEnv] Missing NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY (or NEXT_PUBLIC_SUPABASE_ANON_KEY) in environment or .env.local.'
    );
  }

  if (requireManagementToken && !accessToken) {
    if (allowMissingCredentials) {
      return {
        skipped: true,
        missing: 'SUPABASE_ACCESS_TOKEN',
        supabaseUrl,
        serviceKey,
        anonKey,
        accessToken,
        projectRef,
        targetKind: resolvedUrlMeta.kind,
        env: merged,
      };
    }
    throw new Error(
      '[loadDevSupabaseEnv] Missing SUPABASE_ACCESS_TOKEN in environment or .env.local.'
    );
  }

  if (applyToProcessEnv && processEnv) {
    for (const [k, v] of Object.entries(merged)) {
      if (!cleanString(processEnv[k]) && cleanString(v)) {
        processEnv[k] = v;
      }
    }
  }

  // Re-verify final process.env right before handing credentials back to caller.
  assertDevEnvSafe({
    env: { ...merged, NEXT_PUBLIC_SUPABASE_URL: supabaseUrl },
    processEnv,
    extraTargets,
    appBaseUrl,
  });

  return {
    skipped: false,
    supabaseUrl,
    serviceKey,
    anonKey,
    accessToken,
    projectRef,
    targetKind: resolvedUrlMeta.kind,
    env: merged,
  };
}

export function loadDevManagementEnv({
  requireManagementToken = true,
  allowMissingCredentials = false,
  applyToProcessEnv = false,
  extraTargets = [],
  rootDir = MONOREPO_ROOT,
  processEnv = process.env,
} = {}) {
  const result = loadDevSupabaseEnv({
    requireServiceKey: false,
    requireAnonKey: false,
    requireManagementToken,
    allowMissingCredentials,
    applyToProcessEnv,
    extraTargets,
    rootDir,
    processEnv,
  });
  validateDevProjectRef(result.projectRef, 'Management API projectRef');
  return result;
}

export function extractConfirmProductionFlag(argv = process.argv.slice(2)) {
  const matches = argv.filter((arg) => typeof arg === 'string' && arg.startsWith(CONFIRM_PROD_FLAG_PREFIX));
  if (matches.length === 0) return '';
  if (matches.length > 1) {
    throw new Error('[safety-guard] ABORT: Duplicate --confirm-production flags provided.');
  }
  return matches[0].slice(CONFIRM_PROD_FLAG_PREFIX.length).trim();
}

export function assertProductionConfirmation({
  targetRef,
  writeRequested,
  argv = process.argv.slice(2),
} = {}) {
  const confirmValue = extractConfirmProductionFlag(argv);

  if (confirmValue) {
    if (confirmValue !== targetRef) {
      throw new Error(
        `[safety-guard] ABORT: --confirm-production=${confirmValue} does not match actual target "${targetRef}".`
      );
    }
    if (targetRef !== PROD_PROJECT_REF) {
      throw new Error(
        `[safety-guard] ABORT: --confirm-production is only valid when targeting Production (${PROD_PROJECT_REF}), got "${targetRef}".`
      );
    }
  }

  if (writeRequested && targetRef === PROD_PROJECT_REF) {
    if (confirmValue !== PROD_PROJECT_REF) {
      throw new Error(
        `[safety-guard] ABORT: Refusing to write to Production (${PROD_PROJECT_REF}) without explicit CLI flag ${CONFIRM_PROD_FLAG_PREFIX}${PROD_PROJECT_REF} (environment variable overrides are disabled).`
      );
    }
  }
}

export function loadProductionCapableEnv({
  argv = process.argv.slice(2),
  envFiles = DEV_ENV_FILES,
  requireServiceKey = false,
  requireManagementToken = false,
  writeRequested = false,
  defaultTargetRef = DEV_PROJECT_REF,
  extraTargets = [],
  rootDir = MONOREPO_ROOT,
  processEnv = process.env,
} = {}) {
  const fileEnv = loadOnlyAllowedFiles(rootDir, envFiles);
  const merged = mergeEnvPreferProcess(processEnv, fileEnv);

  const procTargets = collectAndValidateTargets(processEnv, 'process.env', {
    allowProd: true,
    extraTargets,
  });
  const envTargets = collectAndValidateTargets(merged, 'env', { allowProd: true });
  const agreed = assertSingleAgreedTarget([...procTargets, ...envTargets]);

  const explicitUrl =
    cleanString(merged.NEXT_PUBLIC_SUPABASE_URL) ||
    cleanString(merged.SUPABASE_URL) ||
    cleanString(merged.EXPO_PUBLIC_SUPABASE_URL);

  const explicitRef =
    cleanString(merged.SUPABASE_PROJECT_REF) ||
    cleanString(merged.DEV_REF) ||
    cleanString(merged.DEV_PROJECT_REF);

  const targetRef = explicitRef || agreed?.projectRef || defaultTargetRef;
  validateProjectRef(targetRef, 'resolved targetRef', { allowProd: true });

  const supabaseUrl =
    explicitUrl ||
    (targetRef === 'local' ? 'http://127.0.0.1:54321' : `https://${targetRef}.supabase.co`);

  const urlMeta = validateTargetUrl(supabaseUrl, 'resolved supabaseUrl', { allowProd: true });
  if (urlMeta.projectRef !== targetRef) {
    throw new Error(
      `[safety-guard] ABORT: Resolved URL target (${urlMeta.projectRef}) disagrees with project ref (${targetRef}).`
    );
  }

  assertProductionConfirmation({
    targetRef,
    writeRequested,
    argv,
  });

  const serviceKey =
    cleanString(merged.SUPABASE_SECRET_KEY) ||
    cleanString(merged.SUPABASE_SERVICE_ROLE_KEY) ||
    cleanString(merged.SUPABASE_SERVICE_KEY);
  const accessToken = cleanString(merged.SUPABASE_ACCESS_TOKEN);

  if (requireServiceKey && !serviceKey) {
    throw new Error(
      '[loadProductionCapableEnv] Missing SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY).'
    );
  }
  if (requireManagementToken && !accessToken) {
    throw new Error('[loadProductionCapableEnv] Missing SUPABASE_ACCESS_TOKEN.');
  }

  return {
    supabaseUrl,
    serviceKey,
    accessToken,
    targetRef,
    isProduction: targetRef === PROD_PROJECT_REF,
    dryRun: !writeRequested,
    env: merged,
  };
}

function collectFilesRecursive(dirPath, extensions, out = []) {
  if (!fs.existsSync(dirPath)) return out;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      collectFilesRecursive(fullPath, extensions, out);
    } else if (extensions.some((ext) => entry.name.endsWith(ext))) {
      out.push(fullPath);
    }
  }
  return out;
}

/**
 * Validates that both Playwright tests and the Next.js webServer it starts
 * (via `.env*` on disk or `process.env`) point strictly to Dev/local.
 */
export function assertWebServerDevTarget({
  rootDir = MONOREPO_ROOT,
  webRoot = path.join(MONOREPO_ROOT, 'apps/web'),
  processEnv = process.env,
  baseURL = cleanString(processEnv?.QA_BASE_URL) || 'http://localhost:3000',
  checkBuiltArtifacts = false,
} = {}) {
  const safeBaseUrl = validateDevAppBaseUrl(baseURL, 'QA_BASE_URL');

  const relWebRoot = path.relative(rootDir, webRoot);
  const envFilesToLoad = [
    '.env.local',
    relWebRoot && !relWebRoot.startsWith('..') ? path.join(relWebRoot, '.env.local') : 'apps/web/.env.local',
  ];
  const fileEnv = loadOnlyAllowedFiles(rootDir, envFilesToLoad);
  const merged = mergeEnvPreferProcess(processEnv, fileEnv);

  // Next.js loads apps/web/.env* files automatically when booting dev/start.
  const nextJsEnvFiles = [
    '.env',
    '.env.development',
    '.env.development.local',
    '.env.production',
    '.env.production.local',
  ];
  const nextFileObservations = [];
  for (const rel of nextJsEnvFiles) {
    const candidatePath = path.join(webRoot, rel);
    if (!fs.existsSync(candidatePath)) continue;
    const perFile = {};
    parseDotEnvFile(candidatePath, perFile);
    nextFileObservations.push(
      ...collectAndValidateTargets(perFile, `apps/web/${rel}`, { allowProd: false })
    );
  }

  const agreed = assertDevEnvSafe({
    env: merged,
    processEnv,
    appBaseUrl: safeBaseUrl,
  });
  assertSingleAgreedTarget([
    ...(agreed ? [agreed] : []),
    ...nextFileObservations,
  ]);

  if (checkBuiltArtifacts) {
    const chunksDir = path.join(webRoot, '.next', 'static', 'chunks');
    const files = collectFilesRecursive(chunksDir, ['.js', '.mjs', '.cjs']);
    const manifestPath = path.join(webRoot, '.next', 'required-server-files.json');
    if (fs.existsSync(manifestPath)) files.push(manifestPath);

    for (const filePath of files) {
      const content = fs.readFileSync(filePath, 'utf8');
      if (content.includes(PROD_PROJECT_REF)) {
        throw new Error(
          `[safety-guard] ABORT: Built Next.js artifact (${path.relative(webRoot, filePath)}) contains Production Supabase (${PROD_PROJECT_REF}). Rebuild against Dev before running E2E.`
        );
      }
    }
  }

  const resolvedUrl =
    cleanString(merged.NEXT_PUBLIC_SUPABASE_URL) ||
    cleanString(merged.SUPABASE_URL) ||
    DEFAULT_DEV_SUPABASE_URL;
  validateDevTargetUrl(resolvedUrl, 'webServer NEXT_PUBLIC_SUPABASE_URL');

  const envForWebServer = {
    NEXT_PUBLIC_SUPABASE_URL: resolvedUrl,
  };
  for (const key of [
    'SUPABASE_URL',
    'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
    'NEXT_PUBLIC_SUPABASE_ANON_KEY',
    'SUPABASE_SECRET_KEY',
    'SUPABASE_SERVICE_ROLE_KEY',
    'CRON_SECRET',
    'NOTIFY_SECRET',
    'UPLOAD_SESSION_SECRET',
    'VAPID_PRIVATE_KEY',
    'NEXT_PUBLIC_VAPID_PUBLIC_KEY',
  ]) {
    if (cleanString(merged[key])) {
      envForWebServer[key] = cleanString(merged[key]);
    }
  }

  return {
    baseURL: safeBaseUrl,
    supabaseUrl: resolvedUrl,
    serviceKey: cleanString(merged.SUPABASE_SECRET_KEY) || cleanString(merged.SUPABASE_SERVICE_ROLE_KEY),
    anonKey:
      cleanString(merged.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) ||
      cleanString(merged.NEXT_PUBLIC_SUPABASE_ANON_KEY),
    envForWebServer,
  };
}
