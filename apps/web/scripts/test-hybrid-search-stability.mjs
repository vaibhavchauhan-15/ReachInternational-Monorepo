import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(__dirname, "..");
const mobileRoot = path.resolve(webRoot, "../mobile");

const webHook = fs.readFileSync(
  path.join(webRoot, "lib/hooks/useHybridSearch.ts"),
  "utf8"
);
const mobileHook = fs.readFileSync(
  path.join(mobileRoot, "lib/hooks/useHybridSearch.ts"),
  "utf8"
);
const logsTab = fs.readFileSync(
  path.join(webRoot, "components/operations/logs/OperationsLogsTab.tsx"),
  "utf8"
);

// 1. Web & Mobile defaults must be module-level constants (never new [] / arrow fn per render)
assert.match(webHook, /const EMPTY_POOL:\s*readonly never\[\]\s*=\s*\[\]/);
assert.match(webHook, /function defaultGetId\(|defaultGetHybridId/);
assert.match(webHook, /cachedPool\s*=\s*EMPTY_POOL/);
assert.match(webHook, /getId\s*=\s*(?:defaultGetId|defaultGetHybridId)/);

assert.match(mobileHook, /const EMPTY_POOL:\s*readonly never\[\]\s*=\s*\[\]/);
assert.match(mobileHook, /function defaultGetId\(|defaultGetHybridId/);
assert.match(mobileHook, /cachedPool\s*=\s*EMPTY_POOL/);
assert.match(mobileHook, /getId\s*=\s*(?:defaultGetId|defaultGetHybridId)/);

// 2. Web & Mobile seenPool effects must NOT depend on unstable getId and MUST bail out on Object.is equality
assert.match(webHook, /const getIdRef\s*=\s*useRef\(getId\)/);
assert.match(webHook, /next\.every\(\(item,\s*idx\)\s*=>\s*Object\.is\(item,\s*prev\[idx\]\)\)/);
assert.doesNotMatch(
  webHook,
  /setSeenPool\([\s\S]*?\},\s*\[baseItems,\s*serverItems,\s*getId\]\)/,
  "getId must never be in the seenPool useEffect dependency array"
);

assert.match(mobileHook, /const getIdRef\s*=\s*useRef\(getId\)/);
assert.match(
  mobileHook,
  /nextItems\.every\(\(item,\s*idx\)\s*=>\s*Object\.is\(item,\s*prev\.items\[idx\]\)\)/
);
assert.match(mobileHook, /filterKey\?:\s*string/);
assert.doesNotMatch(
  mobileHook,
  /setPoolState\([\s\S]*?\},\s*\[[^\]]*\bgetId\b[^\]]*\]\)/,
  "getId must never be in Mobile useHybridSearch useEffect dependency array"
);

// 2b. Mobile useUsersDirectory must memoize flatMap rows & reuse stable empty constants
const useUsersDirHook = fs.readFileSync(
  path.join(mobileRoot, "lib/hooks/useUsersDirectory.ts"),
  "utf8"
);
assert.match(useUsersDirHook, /const EMPTY_USER_ROWS\s*:\s*never\[\]\s*=\s*\[\]/);
assert.match(useUsersDirHook, /useMemo<UserDirectoryRow\[\]>/);

// 3. syncExternalQuery must not depend on baseItems (prevents spurious re-sync when data loads)
const syncMatch = webHook.match(/const syncExternalQuery = useCallback\([\s\S]*?\n\s*\);/);
assert.ok(syncMatch, "syncExternalQuery useCallback must exist");
assert.doesNotMatch(
  syncMatch[0],
  /\[[^\]]*\bbaseItems\b[^\]]*\]/,
  "syncExternalQuery must not include baseItems in its dependency array"
);

// 4. OperationsLogsTab uses stable getRunningLogId and prevInitialSearchRef
assert.match(logsTab, /const getRunningLogId\s*=\s*\(log:\s*MachineHourLog\)\s*=>\s*log\.id/);
assert.match(logsTab, /getId:\s*getRunningLogId/);
assert.match(logsTab, /prevInitialSearchRef/);

console.log("ALL HYBRID SEARCH STABILITY CHECKS PASSED (100%).");
