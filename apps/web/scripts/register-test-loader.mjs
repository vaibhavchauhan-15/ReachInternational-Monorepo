/**
 * Node.js ESM Loader Hook for Web Unit Tests (`--import ./scripts/register-test-loader.mjs`).
 * Resolves:
 *   - `server-only` (virtual no-op module for Node test execution only)
 *   - `@/*` path aliases inside `apps/web`
 *   - `@reachinternational/*` workspace package TypeScript sources
 *   - Extensionless relative `./` and `../` imports inside monorepo TS/JS modules
 */

import fs from "node:fs";
import { createRequire, isBuiltin, registerHooks } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WEB_ROOT = path.resolve(__dirname, "..");
const MONOREPO_ROOT = path.resolve(WEB_ROOT, "../..");
const webRequire = createRequire(path.join(WEB_ROOT, "package.json"));

const SOURCE_EXTENSIONS = [
  "",
  ".ts",
  ".tsx",
  ".mts",
  ".js",
  ".mjs",
  ".cjs",
  path.join("index.ts"),
  path.join("index.tsx"),
  path.join("index.js"),
  path.join("index.mjs"),
];

function resolveFileCandidate(basePath) {
  for (const ext of SOURCE_EXTENSIONS) {
    const candidate = ext.includes("index.")
      ? path.join(basePath, ext)
      : `${basePath}${ext}`;
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return pathToFileURL(candidate).href;
      }
    } catch {
      // ignore invalid path checks
    }
  }
  return null;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") {
      return {
        url: "web-test-stub://server-only",
        shortCircuit: true,
        format: "module",
      };
    }

    if (isBuiltin(specifier)) {
      return nextResolve(specifier, context);
    }

    if (specifier.startsWith("@/")) {
      const target = resolveFileCandidate(path.join(WEB_ROOT, specifier.slice(2)));
      if (target) {
        return { url: target, shortCircuit: true };
      }
    }

    if (specifier.startsWith("@reachinternational/")) {
      const relPkg = specifier.slice("@reachinternational/".length);
      const [pkgName, ...subParts] = relPkg.split("/");
      const pkgBase = path.join(MONOREPO_ROOT, "packages", pkgName, "src");
      const target =
        subParts.length > 0
          ? resolveFileCandidate(path.join(pkgBase, ...subParts))
          : resolveFileCandidate(path.join(pkgBase, "index.ts"));
      if (target) {
        return { url: target, shortCircuit: true };
      }
    }

    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      context.parentURL?.startsWith("file:") &&
      !context.parentURL.includes(`${path.sep}node_modules${path.sep}`) &&
      !context.parentURL.includes("/node_modules/")
    ) {
      const parentDir = path.dirname(fileURLToPath(context.parentURL));
      const target = resolveFileCandidate(path.resolve(parentDir, specifier));
      if (target) {
        return { url: target, shortCircuit: true };
      }
    }

    try {
      return nextResolve(specifier, context);
    } catch (err) {
      try {
        return {
          url: pathToFileURL(webRequire.resolve(specifier)).href,
          shortCircuit: true,
        };
      } catch {
        throw err;
      }
    }
  },
  load(url, context, nextLoad) {
    if (url === "web-test-stub://server-only") {
      return {
        format: "module",
        source: "export {};",
        shortCircuit: true,
      };
    }
    return nextLoad(url, context);
  },
});
