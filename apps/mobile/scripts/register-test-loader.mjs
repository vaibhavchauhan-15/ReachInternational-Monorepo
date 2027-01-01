/**
 * Node.js ESM Loader Hook for Mobile `__tests__` (`--import ./scripts/register-test-loader.mjs`).
 * Provides in-memory AsyncStorage, NetInfo, react-native, and supabase client stubs so unit tests
 * import real TypeScript modules cleanly in Node without React Native / Expo runtime compilation.
 */

import fs from "node:fs";
import { isBuiltin, registerHooks } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const MOBILE_ROOT = path.resolve(__dirname, "..");
const MONOREPO_ROOT = path.resolve(MOBILE_ROOT, "../..");

if (!globalThis.__MOBILE_TEST_STATE__) {
  globalThis.__MOBILE_TEST_STATE__ = {
    storageMap: new Map(),
    isConnected: false,
    isInternetReachable: false,
    rpcCalls: [],
    rpcError: null,
    insertError: null,
  };
}

const SOURCE_EXTENSIONS = [
  "",
  ".ts",
  ".tsx",
  ".mts",
  ".js",
  ".mjs",
  path.join("index.ts"),
  path.join("index.tsx"),
  path.join("index.js"),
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
      // ignore
    }
  }
  return null;
}

const VIRTUAL_STUBS = {
  "@react-native-async-storage/async-storage": `
    const s = () => globalThis.__MOBILE_TEST_STATE__.storageMap;
    export default {
      async getItem(key) { return s().has(key) ? s().get(key) : null; },
      async setItem(key, val) { s().set(key, String(val)); },
      async removeItem(key) { s().delete(key); },
    };
  `,
  "@react-native-community/netinfo": `
    export const NetInfoState = {};
    export default {
      addEventListener() { return () => {}; },
      async fetch() {
        const st = globalThis.__MOBILE_TEST_STATE__;
        return { isConnected: st.isConnected, isInternetReachable: st.isInternetReachable };
      },
    };
  `,
  "expo-constants": `
    export default {
      expoConfig: { version: "1.6.1" },
      manifest2: { extra: { expoClient: { version: "1.6.1" } } },
    };
  `,
  "expo-haptics": `
    export const ImpactFeedbackStyle = { Light: "Light", Medium: "Medium", Heavy: "Heavy" };
    export const NotificationFeedbackType = { Success: "Success", Error: "Error", Warning: "Warning" };
    export async function impactAsync() {}
    export async function selectionAsync() {}
    export async function notificationAsync() {}
  `,
  "@tanstack/react-query": `
    export const onlineManager = { setOnline() {}, setEventListener() { return () => {}; } };
    export function useMutation(opts) { return opts; }
    export function useQueryClient() { return { invalidateQueries() {}, cancelQueries() {}, getQueryData() {}, setQueryData() {} }; }
  `,
  "@tanstack/query-async-storage-persister": `
    export function createAsyncStoragePersister(opts) { return opts || {}; }
  `,
  "mobile-noop-ui": `
    export function showToast() {}
    export const haptics = { confirm() {}, reject() {}, select() {}, tap() {}, dragEnd() {} };
    export async function postNotification() {}
  `,
  "react-native": `
    export const Platform = { OS: "ios", select: (obj) => obj?.ios ?? obj?.default };
    export const AppState = {
      addEventListener() { return { remove() {} }; },
    };
  `,
  supabase: `
    const st = () => globalThis.__MOBILE_TEST_STATE__;
    export const supabase = {
      auth: {
        async getUser() { return { data: { user: { id: "op-test-1" } }, error: null }; },
        async getSession() { return { data: { session: { user: { id: "op-test-1" } } }, error: null }; },
      },
      async rpc(fnName, params) {
        st().rpcCalls.push({ fnName, params });
        if (st().rpcError) return { data: null, error: st().rpcError };
        return { data: { success: true }, error: null };
      },
      from() {
        return {
          insert() {
            return Promise.resolve({
              data: null,
              error: st().insertError || { message: "insert blocked in test" },
            });
          },
          update() {
            return { eq: () => Promise.resolve({ data: null, error: null }) };
          },
        };
      },
    };
  `,
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@react-native-async-storage/async-storage" ||
        specifier === "@react-native-community/netinfo" ||
        specifier === "react-native" ||
        specifier === "expo-constants" ||
        specifier === "expo-haptics" ||
        specifier === "@tanstack/react-query" ||
        specifier === "@tanstack/query-async-storage-persister") {
      return { url: `mobile-lib-stub://${encodeURIComponent(specifier)}`, shortCircuit: true };
    }

    if (
      (specifier === "../haptics" ||
        specifier === "../notifications/postNotification" ||
        specifier === "../../components/ui") &&
      context.parentURL?.startsWith("file:")
    ) {
      return { url: "mobile-lib-stub://mobile-noop-ui", shortCircuit: true };
    }

    if (
      (specifier === "../supabase" || specifier === "./supabase" || specifier === "@/lib/supabase") &&
      context.parentURL?.startsWith("file:")
    ) {
      return { url: "mobile-lib-stub://supabase", shortCircuit: true };
    }

    if (isBuiltin(specifier)) {
      return nextResolve(specifier, context);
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
      const resolved = resolveFileCandidate(path.resolve(parentDir, specifier));
      if (resolved) {
        return { url: resolved, shortCircuit: true };
      }
    }

    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith("mobile-lib-stub://")) {
      const key = decodeURIComponent(url.slice("mobile-lib-stub://".length));
      return { format: "module", source: VIRTUAL_STUBS[key], shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});
