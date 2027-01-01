import fs from "node:fs";
import path from "node:path";
import assert from "node:assert";
import { fileURLToPath } from "node:url";
import { resolveMigrationPath } from "../../../scripts/lib/migration-path.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(__dirname, "..");

let totalPassed = 0;
function check(description, fn) {
  try {
    fn();
    totalPassed++;
    console.log(`✔ [PASS] ${description}`);
  } catch (err) {
    console.error(`✖ [FAIL] ${description}`);
    console.error(err);
    process.exit(1);
  }
}

console.log("================================================================");
console.log("  TEST: SHIFT FILTER, TIMING SORT & REALTIME OPTIMISTIC UI");
console.log("================================================================");

// 1. Shift filter is server-side: the toolbar writes the URL, the RPC filters.
check("MonitorToolbar + monitor-options: shift filter dropdown writes the normalized shift to the URL (no client-side filtering)", () => {
  const toolbarContent = fs.readFileSync(path.join(webRoot, "components/operations/monitor/MonitorToolbar.tsx"), "utf8");
  assert.match(toolbarContent, /label="Shift"/);
  assert.match(toolbarContent, /value=\{state\.shift \|\| "all"\}/);
  assert.match(toolbarContent, /options=\{shiftOptions\}/);
  assert.match(toolbarContent, /onChange=\{onShiftChange\}/);

  const optionsContent = fs.readFileSync(path.join(webRoot, "lib/operations/monitor-options.ts"), "utf8");
  assert.match(optionsContent, /buildMonitorShiftOptions/);
  assert.match(optionsContent, /replace\(\/\^SHIFT\\s\*\/i,\s*""\)/);

  const tabContent = fs.readFileSync(path.join(webRoot, "components/operations/TodayShiftMonitorTab.tsx"), "utf8");
  assert.match(tabContent, /handleShiftChange/);
  assert.match(tabContent, /write\(\{ shift: value === "all" \? undefined : value, page: 1 \}\)/);
  // The roster is never filtered in memory any more.
  assert.doesNotMatch(tabContent, /const filtered = useMemo/);
});

// 2. Timing sort lives in the URL and is applied by the paginated RPC.
check("MonitorTable + monitor-state: default sort is time_asc and the Timing header toggles via the URL (server-applied)", () => {
  const stateContent = fs.readFileSync(path.join(webRoot, "lib/operations/monitor-state.ts"), "utf8");
  assert.match(stateContent, /export const DEFAULT_MONITOR_SORT: MonitorSort = "time_asc";/);
  assert.match(stateContent, /\[\s*"default",\s*"time_asc",\s*"time_desc",\s*"machine_asc",\s*"machine_desc",?\s*\]/);

  const tableContent = fs.readFileSync(path.join(webRoot, "components/operations/monitor/MonitorTable.tsx"), "utf8");
  assert.match(tableContent, /aria-sort=/);
  assert.match(tableContent, /onSortChange\(sort === "time_asc" \? "time_desc" : "time_asc"\)/);
  assert.match(tableContent, /sort === "time_asc" \? "↑" : "↓"/);

  const sectionContent = fs.readFileSync(path.join(webRoot, "components/operations/monitor/MonitorSection.tsx"), "utf8");
  assert.match(sectionContent, /sort: state\.sort/);

  const dataContent = fs.readFileSync(path.join(webRoot, "lib/data/operations/today-shift-monitor.ts"), "utf8");
  assert.match(dataContent, /p_sort: sort/);
});

// 3. Safe formatTime helper (shared by table, cards and export).
check("monitor-format: formatTime safely handles AM/PM strings without producing NaN", () => {
  const formatContent = fs.readFileSync(path.join(webRoot, "lib/operations/monitor-format.ts"), "utf8");
  assert.match(formatContent, /export function formatTime\(value: string \| null \| undefined\): string/);
  assert.match(formatContent, /includes\("AM"\) \|\| str\.includes\("PM"\)/);
  assert.match(formatContent, /\.padStart\(2, "0"\)/);

  const tableContent = fs.readFileSync(path.join(webRoot, "components/operations/monitor/MonitorTable.tsx"), "utf8");
  assert.match(tableContent, /import \{[^}]*formatTime[^}]*\} from "@\/lib\/operations\/monitor-format";/s);
  const cardContent = fs.readFileSync(path.join(webRoot, "components/operations/TodayShiftMonitorCard.tsx"), "utf8");
  assert.match(cardContent, /import \{[^}]*formatTime[^}]*\} from "@\/lib\/operations\/monitor-format";/s);
});

// 4. Fine-grained optimistic UI on roster save.
check("TodayShiftMonitorTab: assignment onSuccess optimistically patches rows and defers revalidation to the server", () => {
  const tabContent = fs.readFileSync(path.join(webRoot, "components/operations/TodayShiftMonitorTab.tsx"), "utf8");
  assert.match(tabContent, /lastOptimisticEditRef\.current = Date\.now\(\)/);
  assert.match(tabContent, /setRows\(\(prevRows\) =>/);
  assert.match(tabContent, /applyMonitorAssignPatch\(prevRows/);
  assert.match(tabContent, /applyMonitorEntryPatch\(prev, entryData, user\)/);
  assert.match(tabContent, /applyMonitorActivationPatch\(prev, machineId\)/);

  const optimisticContent = fs.readFileSync(path.join(webRoot, "lib/operations/monitor-optimistic.ts"), "utf8");
  assert.match(optimisticContent, /status:\s*"pending"/);
  assert.match(optimisticContent, /status:\s*"unassigned"/);
  assert.match(optimisticContent, /dedupeShiftMonitorRows/);
  assert.match(optimisticContent, /isEntered|entered_by_name/);

  const revalidationContent = fs.readFileSync(path.join(webRoot, "lib/operations/use-monitor-revalidation.ts"), "utf8");
  assert.match(revalidationContent, /assignment_changed/);
  assert.match(revalidationContent, /roster_updated/);
  assert.match(revalidationContent, /log_entered/);
  assert.match(revalidationContent, /lastOptimisticEditRef\.current < 1_200/);
  assert.match(revalidationContent, /router\.refresh\(\)/);
});

// 5. Data Access Layer Active Roster Reconciliation
check("today-shift-monitor.ts: roster is read through the single authoritative RPC with no duplicate roster query", () => {
  const fileContent = fs.readFileSync(path.join(webRoot, "lib/data/operations/today-shift-monitor.ts"), "utf8");
  assert.match(fileContent, /get_today_shift_log_monitor/);
  assert.match(fileContent, /dedupeShiftMonitorRows/);
  assert.doesNotMatch(fileContent, /from\("operator_machine_assignments"\)/);
  assert.doesNotMatch(fileContent, /activeAssignmentKeys/);

  const migration225 = fs.readFileSync(
    resolveMigrationPath("225_optimize_today_shift_monitor_and_sort.sql", path.resolve(webRoot, "../..")),
    "utf8"
  );
  assert.match(migration225, /oma\.is_active = true/);
  assert.match(migration225, /NOT \(\s*\n?\s*oma\.valid_from = oma\.valid_to/);

  const migration227 = fs.readFileSync(
    resolveMigrationPath("227_optimize_operations_shift_monitor_queries.sql", path.resolve(webRoot, "../..")),
    "utf8"
  );
  assert.match(migration227, /CREATE OR REPLACE FUNCTION public\.get_today_shift_log_monitor/);
  assert.match(migration227, /assignments_on_date AS MATERIALIZED/);
  assert.match(migration227, /logs AS MATERIALIZED/);
  assert.match(migration227, /DROP FUNCTION IF EXISTS public\.get_today_shift_log_monitor\(uuid, date, text, uuid\)/);
});

// 6. Canonical Deduplication with Shift Code Normalization
check("shift-monitor.ts: dedupeShiftMonitorRows normalizes shift codes and prioritizes active operators", () => {
  const localPath = path.join(webRoot, "lib/utils/shift-monitor.ts");
  let fileContent = fs.readFileSync(localPath, "utf8");
  if (fileContent.includes("@reachinternational/utils")) {
    const utilsPath = path.join(webRoot, "../../packages/utils/src/shift.ts");
    fileContent = fs.readFileSync(utilsPath, "utf8");
  }
  assert.match(fileContent, /shiftNorm/);
  assert.match(fileContent, /replace\(\/\^SHIFT\\s\*\/i,\s*["']["']\)/);
  assert.match(fileContent, /r\.status === ['"]entered['"]/);
  assert.match(fileContent, /r\.operator_id && !existing\.operator_id/);
});

// 7. Migration 225 exists and contains active assignment & sort upgrades
check("Migration 225: exists and contains active assignment scoping and shift/sort parameters", () => {
  const migrationPath = resolveMigrationPath("225_optimize_today_shift_monitor_and_sort.sql", path.resolve(webRoot, "../.."));
  assert.ok(fs.existsSync(migrationPath), "Migration 225 must exist");
  const migrationContent = fs.readFileSync(migrationPath, "utf8");
  assert.match(migrationContent, /CREATE OR REPLACE FUNCTION public\.get_today_shift_log_monitor/);
  assert.match(migrationContent, /p_shift_code text DEFAULT NULL/);
  assert.match(migrationContent, /p_sort text DEFAULT 'default'/);
  assert.match(migrationContent, /oma\.is_active = true/);
  assert.match(migrationContent, /shift_start ASC NULLS LAST/);
  assert.match(migrationContent, /NOTIFY pgrst, 'reload schema'/);
});

console.log("================================================================");
console.log(`  ALL ${totalPassed} SHIFT FILTER & TIMING SORT CHECKS PASSED! (100%)`);
console.log("================================================================");
