import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(__dirname, "..");
const mobileRoot = path.resolve(webRoot, "../mobile");

function readWeb(rel) {
  return fs.readFileSync(path.join(webRoot, rel), "utf8");
}

function readMobile(rel) {
  return fs.readFileSync(path.join(mobileRoot, rel), "utf8");
}

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`✔ [PASS] ${name}`);
}

check("Supabase clients on Web & Mobile enforce resilient fetch (timeouts + idempotent read retries)", () => {
  for (const rel of [
    "lib/supabase/admin.ts",
    "lib/supabase/server.ts",
    "lib/supabase/client.ts",
    "proxy.ts",
  ]) {
    const src = readWeb(rel);
    assert.match(src, /createResilientSupabaseFetch/, `${rel} must use createResilientSupabaseFetch`);
    assert.match(src, /fetch:\s*\w+ResilientFetch/, `${rel} must attach resilient fetch to global.fetch`);
  }
  const mobileSupabase = readMobile("lib/supabase.ts");
  assert.match(mobileSupabase, /createResilientSupabaseFetch/);
  assert.match(mobileSupabase, /fetch:\s*mobileResilientFetch/);
});

check("proxy.ts syncs refreshed auth cookies into downstream requestHeaders across all branches", () => {
  const proxySrc = readWeb("proxy.ts");
  assert.match(proxySrc, /function syncCookiesToRequestHeaders\(/);
  const calls = proxySrc.match(/syncCookiesToRequestHeaders\(request,\s*requestHeaders\)/g) || [];
  assert.ok(calls.length >= 2, "proxy.ts must sync refreshed cookies in both setAll and coalesced burst branch");
});

check("DAL & Operations/Directory unstable_cache wrappers never poison caches with errors or invoke cookies()", () => {
  const monitorSrc = readWeb("lib/data/operations/today-shift-monitor.ts");
  const cachedPageBlock = monitorSrc.slice(
    monitorSrc.indexOf("async function fetchTodayShiftMonitorPageFromDb"),
    monitorSrc.indexOf("const getCachedShiftMonitorPage")
  );
  assert.doesNotMatch(cachedPageBlock, /createSupabaseServerClient/, "fetchTodayShiftMonitorPageFromDb must not call createSupabaseServerClient inside unstable_cache");
  assert.match(monitorSrc, /throw new Error\(`Failed to load shift monitor page:/, "fetchTodayShiftMonitorPageFromDb must throw so unstable_cache never caches failures");
  assert.match(monitorSrc, /throw new Error\(`Failed to load shift monitor:/, "fetchTodayShiftLogMonitorFromDb must throw so unstable_cache never caches failures");

  const dalSrc = readWeb("lib/dal.ts");
  assert.match(dalSrc, /throw new Error\(`Failed to fetch user profile:/);

  const filtersSrc = readWeb("lib/data/operations/operations-filters.ts");
  assert.match(filtersSrc, /Failed to fetch machines filter options:/);
  assert.match(filtersSrc, /Failed to fetch clients filter options:/);
  assert.match(filtersSrc, /Failed to fetch operators filter options:/);

  for (const rel of [
    "lib/data/operations/operations-machine-logs.ts",
    "lib/data/operations/operations-client-logs.ts",
    "lib/data/operations/operations-operator-logs.ts",
  ]) {
    const src = readWeb(rel);
    assert.match(src, /if\s*\(logsRes\.error\)/, `${rel} must inspect logsRes.error and throw`);
    assert.match(src, /\{\s*limit:\s*100\s*\}/, `${rel} must bound search candidate IDs`);
  }

  const entrySrc = readWeb("lib/queries/operator-entry.ts");
  assert.match(entrySrc, /throw new Error\(`Failed to load operator entry context:/);
  assert.match(readWeb("lib/data/machines/machine-kpis.ts"), /throw new Error\(`Failed to fetch machine KPIs:/);
  assert.match(readWeb("lib/data/clients/client-kpis.ts"), /throw new Error\(`Failed to fetch client KPIs:/);
});

check("Next.js 16 error.tsx boundaries pass retry() and ErrorState sanitizes RSC boilerplate", () => {
  const errorStateSrc = readWeb("components/ui/ErrorState.tsx");
  assert.match(errorStateSrc, /NEXT_RSC_BOILERPLATE_RE/);
  assert.match(errorStateSrc, /retry\?: \(\) => void/);
  assert.match(errorStateSrc, /if\s*\(retry\)\s*\{/);

  const routeFallbackSrc = readWeb("components/ui/RouteErrorFallback.tsx");
  assert.match(routeFallbackSrc, /retry\?: \(\) => void/);
  assert.match(routeFallbackSrc, /retry=\{retry\}/);

  const dashErrorSrc = readWeb("components/dashboard/shared/ErrorState.tsx");
  assert.match(dashErrorSrc, /retry\?: \(\) => void/);
  assert.match(dashErrorSrc, /classifyError/);

  const errorFiles = [
    "app/error.tsx",
    "app/(app)/error.tsx",
    "app/(app)/operations/error.tsx",
    "app/(app)/users/error.tsx",
    "app/(app)/machines/error.tsx",
    "app/(app)/running-logs/error.tsx",
    "app/(app)/clients/error.tsx",
    "app/(app)/attendance/error.tsx",
    "app/(app)/approvals/error.tsx",
    "app/(app)/payroll/error.tsx",
    "app/(app)/audit/error.tsx",
    "app/(app)/dashboard/error.tsx",
    "app/(app)/users/[id]/error.tsx",
    "app/(app)/machines/[...id]/error.tsx",
    "app/(app)/clients/[id]/error.tsx",
    "app/(app)/attendance/[userId]/error.tsx",
    "app/(app)/audit/[id]/error.tsx",
  ];
  for (const rel of errorFiles) {
    const src = readWeb(rel);
    assert.match(src, /\bretry\b/, `${rel} must accept and wire Next.js 16 retry prop`);
  }
});

check("Client tabs surface query/search errors with retry actions instead of silent masking", () => {
  const monitorTab = readWeb("components/operations/TodayShiftMonitorTab.tsx");
  assert.match(monitorTab, /handleRetryRoster/);
  assert.match(monitorTab, /hybrid\.searchError/);

  const logsTab = readWeb("components/operations/logs/OperationsLogsTab.tsx");
  assert.match(logsTab, /logsLoadError/);
  assert.match(logsTab, /Unable to Load Running Logs/);

  const historyTab = readWeb("components/operations/entry/OperatorHistoryTab.tsx");
  assert.match(historyTab, /fetchError/);
  assert.match(historyTab, /Unable to Load Shift History/);

  const attClient = readWeb("app/(app)/attendance/AttendanceClient.tsx");
  assert.match(attClient, /activeLoadError/);
  assert.match(attClient, /Unable to Load Attendance/);

  assert.match(readWeb("app/(app)/users/UsersClient.tsx"), /isAbortError/);
  assert.match(readWeb("components/machines/MachineListClient.tsx"), /isAbortError/);

  const mobileUsers = readMobile("app/(app)/users/index.tsx");
  assert.match(mobileUsers, /infiniteError && flatUsers\.length === 0/);

  const mobileLogs = readMobile("app/(app)/running-logs.tsx");
  assert.match(mobileLogs, /Displaying cached logs\. Unable to refresh live running logs\./);
});

console.log(`ALL ${passed} ERROR RECOVERY & RESILIENCE CHECKS PASSED!`);
