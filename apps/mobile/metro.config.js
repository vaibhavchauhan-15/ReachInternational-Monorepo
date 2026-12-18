const path = require('path');
const fs = require('fs');
const { getDefaultConfig } = require('expo/metro-config');
const { withNativeWind } = require('nativewind/metro');

const projectRoot = __dirname;
const monorepoRoot = path.resolve(projectRoot, '../..');

// --- Monorepo Environment Auto-Discovery ---
// Ensures EXPO_PUBLIC_* variables are available in process.env when Metro compiles Babel presets
const loadEnvFile = (envPath) => {
  if (!fs.existsSync(envPath)) return;
  try {
    const content = fs.readFileSync(envPath, 'utf8');
    for (const line of content.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const idx = trimmed.indexOf('=');
      if (idx !== -1) {
        const key = trimmed.slice(0, idx).trim();
        let val = trimmed.slice(idx + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        }
        if (!process.env[key]) {
          process.env[key] = val;
        }
      }
    }
  } catch {}
};

loadEnvFile(path.resolve(projectRoot, '.env.local'));
loadEnvFile(path.resolve(projectRoot, '.env'));
loadEnvFile(path.resolve(monorepoRoot, '.env.local'));
loadEnvFile(path.resolve(monorepoRoot, '.env'));
loadEnvFile(path.resolve(monorepoRoot, 'apps/web/.env.local'));
loadEnvFile(path.resolve(monorepoRoot, 'apps/web/.env'));

// Sync NEXT_PUBLIC to EXPO_PUBLIC if mobile variables are not explicitly defined
if (!process.env.EXPO_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_URL) {
  process.env.EXPO_PUBLIC_SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
}
if (!process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY && process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) {
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
}

// --- Metro Cache Self-Healing & Dependency Stamp Guard ---
// 1) On Windows / fast development restarts, if Metro or a node process is terminated mid-write,
//    partial or 0-byte cache files in OS temp cause V8 deserialization errors.
// 2) After `pnpm install` / SDK upgrades, `.pnpm` virtual-store hashes (e.g. `react-native-css-interop@0._...`)
//    change. Invalidate stale `metro-file-map-*` / `haste-map-*` caches whenever the workspace dependency
//    stamp changes so Metro never looks up SHA-1s against an outdated `.pnpm` snapshot.
// 3) Patch DiskCacheManager.read so any deserialization failure unlinks the corrupt file and rebuilds cleanly.
try {
  const os = require('os');
  const v8 = require('v8');
  const { isMainThread } = require('worker_threads');
  const tmpDir = os.tmpdir();
  const clearMetroFileMapCaches = () => {
    for (const entry of fs.readdirSync(tmpDir)) {
      if (entry.startsWith('metro-file-map-') || entry.startsWith('haste-map-')) {
        try { fs.unlinkSync(path.join(tmpDir, entry)); } catch {}
      }
    }
  };

  if (isMainThread && !process.env.JEST_WORKER_ID) {
    const stampPath = path.join(tmpDir, 'reach-mobile-metro-deps-stamp.json');
    const getRealDir = (pkgPath) => {
      try {
        return fs.realpathSync(pkgPath);
      } catch {
        return null;
      }
    };
    const modulesYamlPath = path.join(monorepoRoot, 'node_modules/.modules.yaml');
    let modulesYamlSig = null;
    try {
      const st = fs.statSync(modulesYamlPath);
      modulesYamlSig = `${st.mtimeMs}:${st.size}`;
    } catch {}
    const currentStamp = JSON.stringify({
      modulesYamlSig,
      cssInterop: getRealDir(path.join(projectRoot, 'node_modules/react-native-css-interop')),
      nativewind: getRealDir(path.join(projectRoot, 'node_modules/nativewind')),
      expo: getRealDir(path.join(projectRoot, 'node_modules/expo')),
    });

    let previousStamp = null;
    try {
      previousStamp = fs.readFileSync(stampPath, 'utf8');
    } catch {}

    if (previousStamp !== currentStamp) {
      clearMetroFileMapCaches();
      try {
        fs.writeFileSync(stampPath, currentStamp, 'utf8');
      } catch {}
    }
  }

  // Startup sweep for corrupt or 0-byte metro-file-map files
  for (const entry of fs.readdirSync(tmpDir)) {
    if (entry.startsWith('metro-file-map-') || entry.startsWith('haste-map-')) {
      const fullPath = path.join(tmpDir, entry);
      try {
        const stat = fs.statSync(fullPath);
        if (stat.isFile()) {
          if (stat.size < 64) {
            fs.unlinkSync(fullPath);
          } else {
            v8.deserialize(fs.readFileSync(fullPath));
          }
        }
      } catch {
        try { fs.unlinkSync(fullPath); } catch {}
      }
    }
  }

  // Runtime patch
  const patchDiskCacheManager = (DiskCacheManager) => {
    if (!DiskCacheManager?.prototype || DiskCacheManager.prototype._isPatched) return;
    const originalRead = DiskCacheManager.prototype.read;
    DiskCacheManager.prototype._isPatched = true;
    DiskCacheManager.prototype.read = async function () {
      try {
        return await originalRead.call(this);
      } catch {
        try {
          const cachePath = this.getCacheFilePath?.();
          if (cachePath) {
            await fs.promises.unlink(cachePath).catch(() => {});
          }
        } catch {}
        return null;
      }
    };
  };

  const expoCli = require.resolve('@expo/cli', {
    paths: [require.resolve('expo', { paths: [projectRoot] })],
  });
  try {
    const expoFileMap = require(require.resolve('@expo/metro-file-map', { paths: [expoCli] }));
    if (expoFileMap.DiskCacheManager) patchDiskCacheManager(expoFileMap.DiskCacheManager);
  } catch {}

  try {
    const metroPath = require.resolve('metro', { paths: [expoCli] });
    const metroFileMap = require(require.resolve('metro-file-map', { paths: [metroPath] }));
    if (metroFileMap.DiskCacheManager) patchDiskCacheManager(metroFileMap.DiskCacheManager);
  } catch {}
} catch {}

const config = getDefaultConfig(projectRoot);

// 1. Preserve Expo's default monorepo watchFolders (`apps/*`, `packages/*`, `node_modules`)
//    WITHOUT adding `monorepoRoot` itself — adding `monorepoRoot` collapses Metro's non-overlapping
//    root list down to `../..`, which drops `apps/mobile` from TreeFS disk caches and disables
//    `@expo/metro-file-map` on-demand fallback for `.pnpm` packages.
config.watchFolders = Array.from(
  new Set([
    ...(config.watchFolders || []),
    path.resolve(projectRoot, 'node_modules'),
    path.resolve(monorepoRoot, 'node_modules'),
  ]),
);

// 2. Let Metro know where to resolve packages and in what order
config.resolver.nodeModulesPaths = Array.from(
  new Set([
    ...(config.resolver?.nodeModulesPaths || []),
    path.resolve(projectRoot, 'node_modules'),
    path.resolve(monorepoRoot, 'node_modules'),
  ]),
);

const originalResolveRequest = config.resolver?.resolveRequest;

const existingBlockList = Array.isArray(config.resolver?.blockList)
  ? config.resolver.blockList
  : config.resolver?.blockList
  ? [config.resolver.blockList]
  : [];

const runDefaultResolver = (context, moduleName, platform) =>
  originalResolveRequest
    ? originalResolveRequest(context, moduleName, platform)
    : context.resolveRequest(context, moduleName, platform);

const isIndexedInMetro = (context, filePath) => {
  if (typeof context.fileSystemLookup !== 'function') return true;
  try {
    const lookup = context.fileSystemLookup(filePath);
    return Boolean(lookup && lookup.exists && lookup.type === 'f');
  } catch {
    return false;
  }
};

const tryMetroResolveFromOrigin = (context, moduleName, platform, originFile) => {
  try {
    return runDefaultResolver(
      {
        ...context,
        originModulePath: originFile,
        disableHierarchicalLookup: false,
      },
      moduleName,
      platform,
    );
  } catch {
    return null;
  }
};

config.resolver = {
  ...config.resolver,
  blockList: [
    ...existingBlockList,
    /__tests__[\\/].*$/,
    /.*\.test\.[jt]sx?$/,
    /.*\.spec\.[jt]sx?$/,
    /run-tests\.mjs$/,
    /store-assets[\\/].*$/,
    /docs[\\/].*$/,
    /[\\/]apps[\\/]web[\\/]\.(?:next|open-next|playwright-auth)(?:[\\/]|$)/,
  ],
  resolveRequest: (context, moduleName, platform) => {
    // Intercept @expo-google-fonts/material-symbols to prevent bundling the unused 964KB MaterialSymbols_400Regular.ttf
    // ServiceCentric Mobile exclusively uses lucide-react-native for all iconography.
    if (moduleName.startsWith('@expo-google-fonts/material-symbols')) {
      return {
        filePath: path.resolve(__dirname, 'stubs/empty-material-symbols.js'),
        type: 'sourceFile',
      };
    }

    // Intercept agentation on native mobile platforms (iOS / Android) to prevent bundling web DOM feedback tools
    if (platform !== 'web' && moduleName === 'agentation') {
      return {
        filePath: path.resolve(__dirname, 'stubs/empty-agentation.js'),
        type: 'sourceFile',
      };
    }

    // Explicitly resolve agentation for Expo Web across pnpm monorepo symlinks
    if (platform === 'web' && moduleName === 'agentation') {
      const metroResolved = tryMetroResolveFromOrigin(
        context,
        moduleName,
        platform,
        path.join(projectRoot, 'package.json'),
      );
      if (metroResolved) return metroResolved;
      try {
        const resolved = require.resolve('agentation', {
          paths: [projectRoot, monorepoRoot],
        });
        if (isIndexedInMetro(context, resolved)) {
          return {
            filePath: resolved,
            type: 'sourceFile',
          };
        }
      } catch {
        // Fall through to default resolver
      }
    }

    // Guard: `zod` must always resolve to the Zod 4 copy installed in this workspace.
    // Zod 3 has no `z.guid()` (and Zod 3.25 dropped `.guid()`), so a stale Metro cache
    // or a leftover pnpm virtual-store entry can silently bundle Zod 3 and crash the
    // app at module scope (blank/red screen with no visible bundling error).
    if (moduleName === 'zod' || moduleName.startsWith('zod/')) {
      const resolved = runDefaultResolver(context, moduleName, platform);
      const resolvedPath = typeof resolved === 'string' ? resolved : resolved && resolved.filePath;
      if (typeof resolvedPath === 'string' && /[\\/]zod@3\./.test(resolvedPath)) {
        throw new Error(
          `[metro] zod resolved to Zod 3 (${resolvedPath}). This workspace requires Zod 4. ` +
          'Run `pnpm install` and restart the dev server with `pnpm --filter @reachinternational/mobile start:clean`.'
        );
      }
      return resolved;
    }

    // Primary resolution through Metro's own resolver (uses TreeFS, package exports, and react-native conditions).
    // Avoiding eager `require.resolve()` ensures Metro never receives an unindexed `.pnpm` realpath.
    try {
      return runDefaultResolver(context, moduleName, platform);
    } catch (resolutionError) {
      // Fallback 1: Retry through Metro's resolver anchored at projectRoot (or nativewind for css-interop)
      const projectFallback = tryMetroResolveFromOrigin(
        context,
        moduleName,
        platform,
        path.join(projectRoot, 'package.json'),
      );
      if (projectFallback) return projectFallback;

      if (moduleName === 'react-native-css-interop' || moduleName.startsWith('react-native-css-interop/')) {
        try {
          const nwPkg = require.resolve('nativewind/package.json', {
            paths: [projectRoot, monorepoRoot],
          });
          const nwFallback = tryMetroResolveFromOrigin(context, moduleName, platform, nwPkg);
          if (nwFallback) return nwFallback;
        } catch {}
      }

      // Fallback 2: Node resolution across pnpm symlinks, guarded by Metro TreeFS lookup
      try {
        const originDir = context.originModulePath ? path.dirname(context.originModulePath) : projectRoot;
        let resolved;
        try {
          resolved = require.resolve(moduleName, {
            paths: [originDir, projectRoot, monorepoRoot],
          });
        } catch (innerErr) {
          if (moduleName === 'react-native-css-interop' || moduleName.startsWith('react-native-css-interop/')) {
            const nwPkg = require.resolve('nativewind/package.json', {
              paths: [originDir, projectRoot, monorepoRoot],
            });
            resolved = require.resolve(moduleName, {
              paths: [path.dirname(nwPkg), originDir, projectRoot, monorepoRoot],
            });
          } else {
            throw innerErr;
          }
        }
        if (isIndexedInMetro(context, resolved)) {
          return {
            filePath: resolved,
            type: 'sourceFile',
          };
        }
      } catch {
        throw resolutionError;
      }
      throw resolutionError;
    }
  },
};

// Filter noisy Web / React Native Web deprecation and touch history warnings from Metro terminal output
const originalReporter = config.reporter;
if (originalReporter && typeof originalReporter.update === 'function') {
  const originalUpdate = originalReporter.update.bind(originalReporter);
  originalReporter.update = function (event) {
    if (event && event.type === 'client_log') {
      const dataStr = (event.data || []).map(String).join(' ');
      if (
        dataStr.includes('shadow*') ||
        dataStr.includes('Cannot record touch end without a touch start') ||
        dataStr.includes('Cannot record touch move without a touch start') ||
        dataStr.includes('Cannot find single active touch') ||
        dataStr.includes('Touch End:') ||
        dataStr.includes('Touch Bank:') ||
        dataStr.includes('style props are deprecated. Use "boxShadow"')
      ) {
        return;
      }
    }
    return originalUpdate(event);
  };
}

module.exports = withNativeWind(config, { input: './global.css', inlineRem: 16 });

