#!/usr/bin/env node
/**
 * Unit & Contract Tests: Web Soft Haptics Runtime & Component Integration
 * Tests:
 * 1. Token patterns (soft 8-28ms budgets) & tiered RateLimiter (60ms global, 120ms same-kind dedupe)
 * 2. Preferences gating (`isWebHapticsEnabled()` ON/OFF & `haptics.confirm()`/`none()`)
 * 3. `navigator.userActivation.hasBeenActive` guard preventing Chromium [Intervention] logs
 * 4. `getWebHapticAttemptSeq()` & `suppressWebHapticEvent()` deduplication
 * 5. `handleGlobalWebHapticClick()` DOM classification (button, link, tab, switch, checkbox, submit silent, disabled silent)
 * 6. Static parity & anti-raw-vibrate integration across `apps/web`
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ts = require("typescript");

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const webDir = path.resolve(__dirname, "..");
const repoRoot = path.resolve(webDir, "../..");

const moduleCache = new Map();

function loadTsModule(filePath) {
  const absPath = path.resolve(filePath);
  if (moduleCache.has(absPath)) {
    return moduleCache.get(absPath).exports;
  }

  const source = fs.readFileSync(absPath, "utf8");
  const { outputText } = ts.transpileModule(source, {
    fileName: absPath,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });

  const mod = { exports: {} };
  moduleCache.set(absPath, mod);

  const localRequire = (specifier) => {
    if (specifier === "@reachinternational/design-tokens") {
      return loadTsModule(path.join(repoRoot, "packages/design-tokens/src/haptics.ts"));
    }
    if (specifier === "@reachinternational/utils") {
      return loadTsModule(path.join(repoRoot, "packages/utils/src/haptics-limiter.ts"));
    }
    if (specifier.startsWith("@/")) {
      const rel = specifier.slice(2);
      const candidates = [
        path.join(webDir, `${rel}.ts`),
        path.join(webDir, `${rel}.tsx`),
        path.join(webDir, rel, "index.ts"),
      ];
      const hit = candidates.find((p) => fs.existsSync(p));
      if (hit) return loadTsModule(hit);
    }
    if (specifier.startsWith(".")) {
      const base = path.dirname(absPath);
      const candidates = [
        path.resolve(base, specifier),
        path.resolve(base, `${specifier}.ts`),
        path.resolve(base, specifier, "index.ts"),
      ];
      const hit = candidates.find((p) => fs.existsSync(p));
      if (hit) return loadTsModule(hit);
    }
    return require(specifier);
  };

  const wrapped = new vm.Script(
    `(function(exports, require, module, __filename, __dirname) {\n${outputText}\n})`,
    { filename: absPath }
  );
  wrapped.runInThisContext()(mod.exports, localRequire, mod, absPath, path.dirname(absPath));
  return mod.exports;
}

class FakeElement {
  constructor(tagName, attrs = {}, props = {}) {
    this.tagName = tagName.toUpperCase();
    this.attrs = { ...attrs };
    this.parentElement = null;
    this.control = props.control ?? null;
    this.disabled = Boolean(props.disabled);
    this.checked = Boolean(props.checked);
    this.type = attrs.type ?? props.type ?? "";
    this.children = [];
  }

  appendChild(child) {
    child.parentElement = this;
    if (this.tagName === "FORM" && (child.tagName === "BUTTON" || child.tagName === "INPUT")) {
      child.form = this;
    }
    this.children.push(child);
    return child;
  }

  hasAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attrs, name) && this.attrs[name] !== undefined;
  }

  getAttribute(name) {
    return this.hasAttribute(name) ? String(this.attrs[name]) : null;
  }

  matches(selector) {
    const parts = selector
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    return parts.some((single) => matchSimpleSelector(this, single));
  }

  closest(selector) {
    return findClosestMatching(this, selector);
  }
}

function findClosestMatching(start, selector) {
  let curr = start;
  while (curr) {
    if (curr.matches(selector)) return curr;
    curr = curr.parentElement;
  }
  return null;
}

class FakeHTMLElement extends FakeElement {}
class FakeHTMLButtonElement extends FakeHTMLElement {}
class FakeHTMLInputElement extends FakeHTMLElement {}
class FakeHTMLSelectElement extends FakeHTMLElement {}
class FakeHTMLAnchorElement extends FakeHTMLElement {}
class FakeHTMLLabelElement extends FakeHTMLElement {}
class FakeHTMLFormElement extends FakeHTMLElement {}

function matchSimpleSelector(el, selector) {
  let rem = selector;
  const tagMatch = rem.match(/^[a-zA-Z0-9_-]+/);
  if (tagMatch) {
    if (el.tagName !== tagMatch[0].toUpperCase()) return false;
    rem = rem.slice(tagMatch[0].length);
  }
  const attrRegex = /\[([^\]=~|^$*]+)(?:="([^"]*)")?\]/g;
  let m;
  let matchedAll = true;
  let consumed = "";
  while ((m = attrRegex.exec(rem)) !== null) {
    consumed += m[0];
    const [, attrName, attrVal] = m;
    const has = attrName === "disabled" ? el.disabled || el.hasAttribute("disabled") : el.hasAttribute(attrName);
    if (!has) {
      matchedAll = false;
      break;
    }
    if (attrVal !== undefined) {
      const actual = attrName === "type" ? el.type || el.getAttribute("type") : el.getAttribute(attrName);
      if (actual !== attrVal) {
        matchedAll = false;
        break;
      }
    }
  }
  if (!matchedAll || consumed.length !== rem.length) return false;
  return true;
}

class FakeEvent {
  constructor(target, options = {}) {
    this.target = target;
    this.defaultPrevented = Boolean(options.defaultPrevented);
  }
}

// Install minimal globals before importing Web runtime modules
const windowListeners = new Map();
globalThis.Element = FakeElement;
globalThis.HTMLElement = FakeHTMLElement;
globalThis.HTMLButtonElement = FakeHTMLButtonElement;
globalThis.HTMLInputElement = FakeHTMLInputElement;
globalThis.HTMLSelectElement = FakeHTMLSelectElement;
globalThis.HTMLAnchorElement = FakeHTMLAnchorElement;
globalThis.HTMLLabelElement = FakeHTMLLabelElement;
globalThis.HTMLFormElement = FakeHTMLFormElement;
globalThis.Event = FakeEvent;

if (!globalThis.window) {
  globalThis.window = {
    addEventListener(type, fn) {
      if (!windowListeners.has(type)) windowListeners.set(type, new Set());
      windowListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      windowListeners.get(type)?.delete(fn);
    },
  };
}

console.log("\n================================================================");
console.log("  TEST: Web Soft Haptics Runtime & Global Integration");
console.log("================================================================\n");

const storageMod = loadTsModule(path.join(webDir, "lib/preferences/storage.ts"));
const hapticsMod = loadTsModule(path.join(webDir, "lib/haptics.ts"));

const { setWebHapticsEnabled, isWebHapticsEnabled } = storageMod;
const {
  WEB_HAPTIC_PATTERNS,
  haptics,
  getWebHapticAttemptSeq,
  suppressWebHapticEvent,
  handleGlobalWebHapticClick,
  attachWebHapticsRuntime,
  _resetThrottleForTesting,
  _setMockVibrateForTesting,
  _setVibrationSupportedForTesting,
} = hapticsMod;

// 1. Pattern softness check & basic vibrate mocking
console.log("1. Verifying soft vibration patterns & user preferences gating...");
assert(Array.isArray(WEB_HAPTIC_PATTERNS.tap) || typeof WEB_HAPTIC_PATTERNS.tap === "number", "tap pattern must exist");
const tapSum = Array.isArray(WEB_HAPTIC_PATTERNS.tap)
  ? WEB_HAPTIC_PATTERNS.tap.reduce((a, b) => a + b, 0)
  : WEB_HAPTIC_PATTERNS.tap;
assert(tapSum >= 6 && tapSum <= 20, `tap vibration duration should be subtle (got ${tapSum}ms)`);

const vibrateLog = [];
_setVibrationSupportedForTesting(true);
_setMockVibrateForTesting((pattern) => {
  vibrateLog.push(pattern);
  return true;
});

setWebHapticsEnabled(true);
assert.equal(isWebHapticsEnabled(), true, "isWebHapticsEnabled should reflect enabled state");
_resetThrottleForTesting();
_setVibrationSupportedForTesting(true);
_setMockVibrateForTesting((pattern) => {
  vibrateLog.push(pattern);
  return true;
});

const prevSeq = getWebHapticAttemptSeq();
assert.equal(haptics.tap(), true, "haptics.tap() should succeed when enabled");
assert.equal(getWebHapticAttemptSeq(), prevSeq + 1, "haptics.tap() should increment attempt sequence");
assert.equal(vibrateLog.length, 1, "Mock vibrate should record 1 tap");

// Rate limiting: immediate repeated select or tap within 60ms must be throttled
assert.equal(haptics.select(), false, "Immediate haptic within 60ms global throttle must be skipped");
assert.equal(vibrateLog.length, 1, "Rate-limited call must not trigger vibrate");

// Preferences OFF must suppress haptics cleanly
setWebHapticsEnabled(false);
assert.equal(isWebHapticsEnabled(), false, "isWebHapticsEnabled should reflect disabled state");
assert.equal(haptics.confirm(), false, "haptics.confirm() must return false when haptics disabled");
assert.equal(vibrateLog.length, 1, "Disabled haptics must never vibrate");
setWebHapticsEnabled(true);
console.log("  [PASS] Soft pattern budget, throttle, and ON/OFF gating verified");

// 2. Chromium userActivation guard when no mock vibrate override is present
console.log("2. Verifying navigator.userActivation.hasBeenActive guard...");
_setMockVibrateForTesting(null);
const origNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
let nativeVibrateCalls = 0;
let activeFlag = false;
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: {
    get userActivation() {
      return { hasBeenActive: activeFlag };
    },
    vibrate(pattern) {
      nativeVibrateCalls += 1;
      return Boolean(pattern);
    },
  },
});

const restoreWindow = globalThis.window;
globalThis.window = { ...restoreWindow, navigator: globalThis.navigator };
_setVibrationSupportedForTesting(true);
_resetThrottleForTesting();

activeFlag = false;
assert.equal(haptics.tap(), false, "Must skip navigator.vibrate before user activation");
assert.equal(nativeVibrateCalls, 0, "Zero native vibrate calls before userActivation.hasBeenActive");

// Note: _resetThrottleForTesting or wait: confirm different pattern or wait 130ms
await new Promise((r) => setTimeout(r, 70));
activeFlag = true;
assert.equal(haptics.tap(), true, "Should invoke native navigator.vibrate once userActivation.hasBeenActive is true");
assert.equal(nativeVibrateCalls, 1, "Expected 1 native vibrate call after userActivation");

if (origNavigator) {
  Object.defineProperty(globalThis, "navigator", origNavigator);
} else {
  delete globalThis.navigator;
}
_setMockVibrateForTesting((pattern) => {
  vibrateLog.push(pattern);
  return true;
});
console.log("  [PASS] Chromium [Intervention] userActivation guard verified");

// 3. Global runtime DOM click classification & deduplication
console.log("3. Verifying global DOM click classification and dedupe...");
vibrateLog.length = 0;
_resetThrottleForTesting();

_resetThrottleForTesting();
_setVibrationSupportedForTesting(true);
_setMockVibrateForTesting((pattern) => {
  vibrateLog.push(pattern);
  return true;
});

// 3a. Regular button -> tap
const regularBtn = new FakeHTMLButtonElement("button", { type: "button" });
await new Promise((r) => setTimeout(r, 70));
assert.equal(handleGlobalWebHapticClick(new FakeEvent(regularBtn)), true, "Regular button triggers tap");
// Duplicate dispatch on same Event object must not double fire
assert.equal(handleGlobalWebHapticClick(new FakeEvent(regularBtn)), false, "Immediate replay within throttle skipped");

const sameEvent = new FakeEvent(regularBtn);
await new Promise((r) => setTimeout(r, 130));
assert.equal(handleGlobalWebHapticClick(sameEvent), true, "First dispatch on Event fires");
await new Promise((r) => setTimeout(r, 130));
assert.equal(handleGlobalWebHapticClick(sameEvent), false, "WeakSet Event dedupe blocks re-firing on same Event");

// 3b. Submit button inside form -> silent
const formEl = new FakeHTMLFormElement("form");
const explicitSubmitBtn = new FakeHTMLButtonElement("button", { type: "submit" });
formEl.appendChild(explicitSubmitBtn);
const implicitSubmitBtn = new FakeHTMLButtonElement("button", {});
formEl.appendChild(implicitSubmitBtn);
const formActionBtn = new FakeHTMLButtonElement("button", { type: "button", formaction: "/save" });
await new Promise((r) => setTimeout(r, 130));
assert.equal(handleGlobalWebHapticClick(new FakeEvent(explicitSubmitBtn)), false, "type=submit stays silent on press-down");
assert.equal(handleGlobalWebHapticClick(new FakeEvent(implicitSubmitBtn)), false, "Implicit form submit stays silent");
assert.equal(handleGlobalWebHapticClick(new FakeEvent(formActionBtn)), false, "formaction stays silent");

// 3c. Disabled / suppressed / data-haptic="false" -> silent
const disabledBtn = new FakeHTMLButtonElement("button", { type: "button", "aria-disabled": "true" });
const suppressedBtn = new FakeHTMLButtonElement("button", { type: "button", "data-haptic": "false" });
const manualSuppressEvt = new FakeEvent(new FakeHTMLButtonElement("button", { type: "button" }));
suppressWebHapticEvent(manualSuppressEvt);
assert.equal(handleGlobalWebHapticClick(new FakeEvent(disabledBtn)), false, "Disabled control must stay silent");
assert.equal(handleGlobalWebHapticClick(new FakeEvent(suppressedBtn)), false, "data-haptic=false must stay silent");
assert.equal(handleGlobalWebHapticClick(manualSuppressEvt), false, "suppressWebHapticEvent must cancel click haptic");

// 3d. role="tab", role="switch", checkbox, link, and <label control> deduplication
const tabEl = new FakeHTMLButtonElement("button", { type: "button", role: "tab" });
const switchEl = new FakeHTMLButtonElement("button", { type: "button", role: "switch", "aria-checked": "false" });
const anchorEl = new FakeHTMLAnchorElement("a", { href: "/settings" });
const inputCheckbox = new FakeHTMLInputElement("input", { type: "checkbox" }, { checked: true });
const wrappingLabel = new FakeHTMLLabelElement("label", {}, { control: inputCheckbox });

await new Promise((r) => setTimeout(r, 130));
const countBeforeTab = vibrateLog.length;
assert.equal(handleGlobalWebHapticClick(new FakeEvent(tabEl)), true, "role=tab triggers select haptic");
assert.equal(vibrateLog.length, countBeforeTab + 1);

await new Promise((r) => setTimeout(r, 130));
assert.equal(handleGlobalWebHapticClick(new FakeEvent(switchEl)), true, "role=switch triggers toggle haptic");

await new Promise((r) => setTimeout(r, 130));
assert.equal(handleGlobalWebHapticClick(new FakeEvent(anchorEl)), true, "anchor href triggers tap haptic");

await new Promise((r) => setTimeout(r, 130));
assert.equal(handleGlobalWebHapticClick(new FakeEvent(wrappingLabel)), false, "<label> with label.control ignores duplicate label click");
assert.equal(handleGlobalWebHapticClick(new FakeEvent(inputCheckbox)), true, "checkbox input itself fires toggle haptic");

// 3e. Runtime attach/detach lifecycle
const cleanup = attachWebHapticsRuntime();
assert(windowListeners.get("click")?.size >= 1, "attachWebHapticsRuntime must register click listener");
cleanup();
assert.equal(windowListeners.get("click")?.size ?? 0, 0, "cleanup must remove registered click listener");
console.log("  [PASS] Global DOM click classification, label dedupe, and lifecycle verified");

// 4. Static Wiring & Security Contract Checks
console.log("4. Verifying Web components haptic wiring & no raw navigator.vibrate leakage...");
const themeProviderSrc = fs.readFileSync(path.join(webDir, "components/theme/ThemeProvider.tsx"), "utf8");
assert(
  themeProviderSrc.includes("attachWebHapticsRuntime"),
  "ThemeProvider.tsx must mount attachWebHapticsRuntime()"
);

const prefsClientSrc = fs.readFileSync(path.join(webDir, "components/settings/PreferencesSettingsClient.tsx"), "utf8");
assert(
  prefsClientSrc.includes("switchHaptic={false}") && prefsClientSrc.includes("haptics.confirm()"),
  "PreferencesSettingsClient.tsx must handle preference-haptics-toggle activation confirm haptic cleanly"
);

const requiredHapticComponents = [
  "components/ui/Button.tsx",
  "components/ui/Switch.tsx",
  "components/ui/Checkbox.tsx",
  "components/ui/Radio.tsx",
  "components/ui/SegmentedToggle.tsx",
  "components/ui/Tabs.tsx",
  "components/ui/Accordion.tsx",
  "components/ui/Select.tsx",
  "components/ui/SearchableSelect.tsx",
  "components/ui/FilterDropdown.tsx",
  "components/ui/FilterToolbar.tsx",
  "components/ui/FilterChips.tsx",
  "components/ui/SortControl.tsx",
  "components/ui/MultiSelect.tsx",
  "components/ui/MonthSelect.tsx",
  "components/ui/PageSizeSelect.tsx",
  "components/ui/ExportDropdown.tsx",
  "components/ui/Dialog.tsx",
  "components/ui/Drawer.tsx",
  "components/ui/Table.tsx",
  "components/ui/CommandPalette.tsx",
  "components/ui/ClientSelect.tsx",
  "components/ui/MachineSelect.tsx",
  "components/ui/UserSelect.tsx",
  "components/ui/MultiUserSelect.tsx",
  "components/ui/CustomDatePicker.tsx",
  "components/ui/CustomTimePicker.tsx",
  "components/theme/ThemeToggle.tsx",
  "components/layout/sidebar/SidebarHeader.tsx",
  "components/layout/sidebar/QuickAccessTrigger.tsx",
  "components/layout/sidebar/UserProfileDropdown.tsx",
  "components/layout/sidebar/NavigationItem.tsx",
];

for (const rel of requiredHapticComponents) {
  const full = path.join(webDir, rel);
  const src = fs.readFileSync(full, "utf8");
  assert(
    src.includes("@/lib/haptics"),
    `${rel} must integrate @/lib/haptics`
  );
}

// Verify RefreshButton explicitly suppresses press-down tap
const refreshBtnSrc = fs.readFileSync(path.join(webDir, "components/ui/RefreshButton.tsx"), "utf8");
assert(refreshBtnSrc.includes("haptic={false}"), "RefreshButton.tsx must keep press-down silent via haptic={false}");

// Verify zero raw navigator.vibrate calls outside lib/haptics.ts
function scanNoRawVibrate(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (
      entry.name.startsWith(".") ||
      entry.name === "node_modules" ||
      entry.name === "dist" ||
      entry.name === "build" ||
      entry.name === "out" ||
      entry.name === "test" ||
      entry.name === "e2e" ||
      entry.name === "scripts"
    ) {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      scanNoRawVibrate(full);
    } else if (/\.(ts|tsx|js|jsx)$/.test(entry.name)) {
      const normalized = full.replace(/\\/g, "/");
      if (normalized.endsWith("/lib/haptics.ts")) continue;
      const src = fs.readFileSync(full, "utf8");
      assert(!src.includes("navigator.vibrate"), `Raw navigator.vibrate forbidden outside lib/haptics.ts (${normalized})`);
    }
  }
}
scanNoRawVibrate(webDir);
console.log("  [PASS] All Web interactive primitives and anti-raw-vibrate guards verified");

console.log("\nALL WEB HAPTICS VERIFICATION CHECKS PASSED!\n");
