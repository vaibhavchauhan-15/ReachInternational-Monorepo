import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(__dirname, "..");
const repoRoot = path.resolve(webRoot, "../..");

console.log("================================================================");
console.log("  CLIENT SHIFT ASSIGNMENT & FEEDBACK VERIFICATION");
console.log("================================================================");

let totalPassed = 0;

function check(name, fn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
    totalPassed++;
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${err.message}`);
    process.exit(1);
  }
}

// -----------------------------------------------------------------------------
// FEEDBACK 1: REMOVAL OF UNWANTED BANNER & EQUIPMENT DROPDOWN REFINEMENT
// -----------------------------------------------------------------------------
check("Feedback 1: Variable Shift Model Context Banner is completely removed", () => {
  const content = fs.readFileSync(
    path.join(webRoot, "components/assignments/AssignOperatorToMachineDialog.tsx"),
    "utf8"
  );
  assert.doesNotMatch(content, /Variable Shift Model Context Banner/);
  assert.doesNotMatch(content, /Daily shift hours vary dynamically based on site requirements/);
});

check("Feedback 1: Equipment selector in AssignOperatorToMachineDialog is not statically locked when machines list provided", () => {
  const content = fs.readFileSync(
    path.join(webRoot, "components/assignments/AssignOperatorToMachineDialog.tsx"),
    "utf8"
  );
  // isSingleMachineFixed should not lock merely because initialMachineId is set
  assert.doesNotMatch(content, /const isSingleMachineFixed = Boolean\(machine\?\.id \|\| initialMachineId/);
  assert.match(content, /isSingleMachineFixed/);
  assert.match(content, /MachineSelect/);
});

// -----------------------------------------------------------------------------
// FEEDBACK 2: CUSTOM DATE PICKER OPTIMIZATION FOR MOBILE & DESKTOP
// -----------------------------------------------------------------------------
check("Feedback 2: CustomDatePicker trigger button has responsive padding, height and touch ergonomics", () => {
  const content = fs.readFileSync(
    path.join(webRoot, "components/ui/CustomDatePicker.tsx"),
    "utf8"
  );
  assert.match(content, /min-h-\[40px\]\s+sm:min-h-\[44px\]/);
  assert.match(content, /px-3\s+sm:px-3\.5/);
  assert.match(content, /py-2\s+sm:py-2\.5/);
});

check("Feedback 2: CustomDatePicker prevents truncation clipping of relative badge", () => {
  const content = fs.readFileSync(
    path.join(webRoot, "components/ui/CustomDatePicker.tsx"),
    "utf8"
  );
  // Should not have truncate on the outer flex wrapper
  assert.doesNotMatch(content, /<div className="flex items-center gap-2 min-w-0 truncate">/);
  // Should have flex-1 min-w-0 on wrapper and shrink-0 on relativeBadge
  assert.match(content, /flex items-center gap-1\.5 sm:gap-2 min-w-0 flex-1/);
  assert.match(content, /relativeBadge\.colorClass/);
});

check("Feedback 2: AssignOperatorToMachineDialog optimizes date picker width for desktop and mobile", () => {
  const content = fs.readFileSync(
    path.join(webRoot, "components/assignments/AssignOperatorToMachineDialog.tsx"),
    "utf8"
  );
  assert.match(content, /sm:min-w-\[240px\]/);
  assert.match(content, /h-10\s+sm:h-\[44px\]/);
});

check("Feedback 2: AssignMachineToOperatorDialog optimizes date picker width for desktop and mobile", () => {
  const content = fs.readFileSync(
    path.join(webRoot, "components/assignments/AssignMachineToOperatorDialog.tsx"),
    "utf8"
  );
  assert.match(content, /sm:min-w-\[240px\]/);
  assert.match(content, /h-10\s+sm:h-\[44px\]/);
});

// -----------------------------------------------------------------------------
// FEEDBACK 3: FIXED VS VARIABLE SHIFT CLIENT PROPER OPERATION
// -----------------------------------------------------------------------------
check("Feedback 3: AssignOperatorToMachineDialog exports to24HourTimeString sanitizer", () => {
  const content = fs.readFileSync(
    path.join(webRoot, "components/assignments/AssignOperatorToMachineDialog.tsx"),
    "utf8"
  );
  assert.match(content, /export function to24HourTimeString/);
  assert.match(content, /to24HourTimeString\(item\.shiftStartTime/);
  assert.match(content, /to24HourTimeString\(item\.shiftEndTime/);
});

check("Feedback 3: AssignOperatorToMachineDialog adapts title for fixed vs variable clients", () => {
  const content = fs.readFileSync(
    path.join(webRoot, "components/assignments/AssignOperatorToMachineDialog.tsx"),
    "utf8"
  );
  assert.match(content, /title=\{(?:hasConfiguredShifts \? "Assign Operator to Shift" : "Assign Operator to Machinery"|isVariableClient \? "Assign Operator to Machinery" : "Assign Operator to Shift")\}/);
});

check("Feedback 3: AssignOperatorToMachineDialog conditionally hides AssignmentShiftPicker for variable clients", () => {
  const content = fs.readFileSync(
    path.join(webRoot, "components/assignments/AssignOperatorToMachineDialog.tsx"),
    "utf8"
  );
  assert.match(content, /\{(?:hasConfiguredShifts|!isVariableClient)\s*&&\s*\(\s*<AssignmentShiftPicker/);
});

check("Feedback 3: API route /api/machines/[id]/operators sanitizes times to 24h format", () => {
  const content = fs.readFileSync(
    path.join(webRoot, "app/api/machines/[id]/operators/route.ts"),
    "utf8"
  );
  assert.match(content, /function sanitizeSqlTime/);
  assert.match(content, /sanitizeSqlTime\(op\.shiftStartTime/);
  assert.match(content, /sanitizeSqlTime\(op\.shiftEndTime/);
});

check("Feedback 3: updateMachinePersonnelAction in machines.ts sanitizes times to 24h format", () => {
  const content = fs.readFileSync(
    path.join(webRoot, "app/actions/machines.ts"),
    "utf8"
  );
  assert.match(content, /sanitizeTime\(rawStart/);
  assert.match(content, /sanitizeTime\(rawEnd/);
});

check("Feedback 3: ClientDetailClient Personnel tab formats variable client shifts as 'Variable Hours'", () => {
  const content = fs.readFileSync(
    path.join(webRoot, "components/clients/ClientDetailClient.tsx"),
    "utf8"
  );
  assert.match(content, /client\.shift_type === "variable" \? \(/);
  assert.match(content, /Variable Hours/);
});

check("Feedback 3: Native Mobile ClientDetailView formats variable client shifts as 'Variable Shift'", () => {
  const content = fs.readFileSync(
    path.join(repoRoot, "apps/mobile/components/clients/ClientDetailView.tsx"),
    "utf8"
  );
  assert.match(content, /\(client as any\)\?\.shift_type === 'variable' \? 'Variable Shift'/);
});

check("Feedback 3: MobileAssignPersonnelModal detects variable clients via nested client or client_shift_type", () => {
  const content = fs.readFileSync(
    path.join(repoRoot, "apps/mobile/components/operations/MobileAssignPersonnelModal.tsx"),
    "utf8"
  );
  assert.match(content, /activeMachine\?\.client\?\.shift_type\s*\|\|\s*\(activeMachine as any\)\?\.client_shift_type/);
});

check("Feedback 3: DEFAULT_CLIENT_SHIFTS raw times are valid 24h format (06:00:00, 14:00:00, 22:00:00)", () => {
  const content = fs.readFileSync(
    path.join(webRoot, "components/operations/entry/ShiftInputs.tsx"),
    "utf8"
  );
  assert.match(content, /raw_start_time: "06:00:00"/);
  assert.match(content, /raw_end_time: "14:00:00"/);
  assert.match(content, /raw_start_time: "14:00:00"/);
  assert.match(content, /raw_end_time: "22:00:00"/);
  assert.match(content, /raw_start_time: "22:00:00"/);
  assert.match(content, /raw_end_time: "06:00:00"/);
});

console.log("================================================================");
console.log(`  ALL ${totalPassed} CHECKS PASSED (100%)!`);
console.log("================================================================");
