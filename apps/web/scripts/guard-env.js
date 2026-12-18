const fs = require("fs");
const path = require("path");

const PROD_PROJECT_REF = "dhbbgfzbyatzvqafnsqp";
const DEV_PROJECT_REF = "vlmxciuogczumumrwyot";
const WEB_ROOT = path.resolve(__dirname, "..");

function isAuthorizedProdEnv() {
  return (
    process.env.GITHUB_ACTIONS === "true" ||
    process.env.NETLIFY === "true" ||
    process.env.VERCEL === "1" ||
    process.env.WORKERS_CI === "1" ||
    process.env.CLOUDFLARE === "1" ||
    process.env.ALLOW_PROD_ENV === "1"
  );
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

function findProductionArtifacts() {
  const chunksDir = path.join(WEB_ROOT, ".next", "static", "chunks");
  const files = collectFilesRecursive(chunksDir, [".js", ".mjs", ".cjs"]);
  const requiredFilesManifest = path.join(WEB_ROOT, ".next", "required-server-files.json");
  if (fs.existsSync(requiredFilesManifest)) {
    files.push(requiredFilesManifest);
  }

  for (const filePath of files) {
    const content = fs.readFileSync(filePath, "utf8");
    if (content.includes(PROD_PROJECT_REF)) {
      return path.relative(WEB_ROOT, filePath);
    }
  }
  return null;
}

/**
 * Prevents accidental local `next build` or `next start` execution against the
 * Production Supabase project (`dhbbgfzbyatzvqafnsqp`), which breaks seeded Dev
 * logins and risks mutating production state locally.
 */
function assertLocalNonProductionSupabase({ checkBuiltArtifacts = false, mode = "build" } = {}) {
  if (isAuthorizedProdEnv()) {
    return;
  }

  const processUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || "";
  if (processUrl.includes(PROD_PROJECT_REF)) {
    console.error(
      `\n❌ [Env Guard Error] Process environment targets Production Supabase (${PROD_PROJECT_REF}) during local 'next ${mode}'.\n` +
        `   Local builds and servers must target Development Supabase (${DEV_PROJECT_REF}).\n` +
        `   Unset NEXT_PUBLIC_SUPABASE_URL/SUPABASE_URL or set ALLOW_PROD_ENV=1 if intentional.\n`
    );
    process.exit(1);
  }

  const webEnvFiles = [".env.production.local", ".env.production", ".env.local", ".env"];
  for (const envName of webEnvFiles) {
    const envPath = path.join(WEB_ROOT, envName);
    if (!fs.existsSync(envPath)) continue;
    const raw = fs.readFileSync(envPath, "utf8");
    if (raw.includes(PROD_PROJECT_REF)) {
      console.error(
        `\n❌ [Env Guard Error] 'apps/web/${envName}' references Production Supabase (${PROD_PROJECT_REF}).\n` +
          `   Next.js 'next ${mode}' loads 'apps/web/.env.production*' before '.env.local', causing localhost login failures.\n` +
          `   Keep production credentials only in root '.env.production' or set ALLOW_PROD_ENV=1 if intentional.\n`
      );
      process.exit(1);
    }
  }

  if (checkBuiltArtifacts) {
    const prodArtifact = findProductionArtifacts();
    if (prodArtifact) {
      console.error(
        `\n❌ [Start Guard Error] Existing 'apps/web/.next' build (${prodArtifact}) was compiled against Production Supabase (${PROD_PROJECT_REF}).\n` +
          `   Starting it locally causes Dev credentials (superadmin@reachinternational.co.in / admin@reachinternational.co.in) to fail.\n` +
          `   Run 'pnpm --filter @reachinternational/web build' to rebuild cleanly against Development (${DEV_PROJECT_REF}),\n` +
          `   or run 'pnpm --filter @reachinternational/web dev' (set ALLOW_PROD_ENV=1 only if intentionally testing Production).\n`
      );
      process.exit(1);
    }
  }
}

module.exports = {
  assertLocalNonProductionSupabase,
};
