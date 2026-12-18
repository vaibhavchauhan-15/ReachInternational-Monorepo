#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const WEB_ROOT = path.resolve(import.meta.dirname, "..");

function readWebFile(relPath) {
  return fs.readFileSync(path.join(WEB_ROOT, relPath), "utf8");
}

console.log("Running Web Circular Theme Switching & Optimization Tests...\n");

// 1. ThemeProvider external store & View Transitions circular reveal
{
  const providerSrc = readWebFile("components/theme/ThemeProvider.tsx");
  assert.ok(providerSrc.includes("useSyncExternalStore"), "ThemeProvider must use useSyncExternalStore");
  assert.ok(providerSrc.includes("useResolvedTheme"), "ThemeProvider must export useResolvedTheme selector");
  assert.ok(providerSrc.includes("toggleTheme"), "ThemeProvider must export toggleTheme helper");
  assert.ok(providerSrc.includes("startViewTransition"), "ThemeProvider must integrate View Transitions API");
  assert.ok(providerSrc.includes("flushSync"), "ThemeProvider must commit DOM + React synchronously inside View Transition");
  assert.ok(providerSrc.includes("circle(0px at "), "ThemeProvider must animate circular clipPath from origin");
  assert.ok(providerSrc.includes("::view-transition-new(root)"), "ThemeProvider must target ::view-transition-new(root) pseudo-element");
  assert.ok(providerSrc.includes("skipTransition"), "ThemeProvider must cleanly cancel overlapping transitions on rapid clicks");
  assert.ok(providerSrc.includes("if (activeViewTransition === transition)"), "ThemeProvider cleanup must guard against clearing classes on a newer transition");
  assert.ok(providerSrc.includes("(prefers-reduced-motion: reduce)"), "ThemeProvider must honor prefers-reduced-motion");
  assert.ok(providerSrc.includes("getBoundingClientRect"), "ThemeProvider must resolve button center fallback for keyboard activation");
  assert.ok(!providerSrc.includes("useState<boolean>(false)"), "ThemeProvider must not re-render via useState(mounted)");
  assert.ok(!providerSrc.includes("createContext"), "ThemeProvider must not declare dead unused React Context");
  assert.ok(!providerSrc.includes("theme-vt"), "ThemeProvider must not toggle dead theme-vt class");
  assert.ok(!providerSrc.includes("document.body.style.backgroundColor"), "ThemeProvider must not mutate document.body.style.backgroundColor");
  console.log("  [PASS] 1. ThemeProvider external store & View Transitions circular animation");
}

// 2. globals.css View Transition & transition-lock hygiene
{
  const cssSrc = readWebFile("app/globals.css");
  const cssNoComments = cssSrc.replace(/\/\*[\s\S]*?\*\//g, "");
  const vtIndex = cssSrc.indexOf("::view-transition-old(root)");
  assert.ok(vtIndex !== -1, "globals.css must declare ::view-transition-old(root) styles");

  const lockBlocks = cssNoComments.match(/html\.theme-changing \*[^\{]*\{[\s\S]*?\}/g) || [];
  assert.strictEqual(lockBlocks.length, 1, "globals.css must declare exactly ONE html.theme-changing universal transition lock rule");
  const lockBlock = lockBlocks[0];
  assert.ok(lockBlock.includes("transition: none !important;"), "html.theme-changing must suppress CSS property transitions");
  assert.ok(
    !lockBlock.includes("animation: none !important;"),
    "html.theme-changing must NOT set animation: none !important (prevents View Transition & marquee aborts)"
  );
  assert.ok(!cssNoComments.includes(".theme-vt"), "globals.css must not duplicate universal transition locks with .theme-vt");
  assert.ok(cssSrc.includes("mix-blend-mode: normal;"), "globals.css must disable default View Transition crossfade blending");
  console.log("  [PASS] 2. globals.css transition-lock & ::view-transition-* layering");
}

// 3. ThemeToggle & SegmentedToggle optimization & origin forwarding
{
  const toggleSrc = readWebFile("components/theme/ThemeToggle.tsx");
  assert.ok(
    toggleSrc.includes('from "lucide-react"'),
    "ThemeToggle must use lightweight static lucide-react icons"
  );
  for (const legacyIcon of ["AnimatedSun", "AnimatedMoon", "AnimatedMonitor", "AnimatedCheck"]) {
    assert.ok(!toggleSrc.includes(legacyIcon), `ThemeToggle must not mount heavy ${legacyIcon}`);
  }
  assert.ok(toggleSrc.includes("const THEME_OPTIONS"), "ThemeToggle must hoist static THEME_OPTIONS outside render");
  assert.ok(toggleSrc.includes("const SIZE_CONFIG"), "ThemeToggle must hoist static SIZE_CONFIG outside render");
  assert.ok(toggleSrc.includes("setTheme(val, e)"), "ThemeToggle segmented handler must forward click event origin");
  assert.ok(toggleSrc.includes("setTheme(opt.value, e)"), "ThemeToggle context menu must forward click event origin");
  assert.ok(toggleSrc.includes("dataThemeToggle"), "ThemeToggle segmented variant must enable dataThemeToggle for CSS lock exclusion");

  const segmentedSrc = readWebFile("components/ui/SegmentedToggle.tsx");
  assert.ok(
    segmentedSrc.includes("onChange(item.id, e)"),
    "SegmentedToggle must pass optional click event as 2nd arg to onChange"
  );
  assert.ok(
    segmentedSrc.includes('data-theme-toggle={dataThemeToggle ? "true" : undefined}'),
    "SegmentedToggle must forward data-theme-toggle to tablist and buttons when enabled"
  );
  console.log("  [PASS] 3. ThemeToggle lightweight icons & SegmentedToggle origin forwarding");
}

// 4. Marketing ThemeToggle & MobileMenuOverlay origin & compositor hygiene
{
  const marketingToggleSrc = readWebFile("components/marketing/navigation/ThemeToggle.tsx");
  assert.ok(!marketingToggleSrc.includes("transition-all"), "Marketing ThemeToggle must avoid non-composited transition-all");
  assert.ok(!marketingToggleSrc.includes("useSyncExternalStore"), "Marketing ThemeToggle must consume useTheme() external store directly");
  assert.ok(marketingToggleSrc.includes("data-theme-toggle=\"true\""), "Marketing ThemeToggle must expose data-theme-toggle attribute");
  assert.ok(marketingToggleSrc.includes("setTheme(isDark ? 'light' : 'dark', e)"), "Marketing ThemeToggle must pass click event origin");

  const menuOverlaySrc = readWebFile("components/navigation/MobileMenuOverlay.tsx");
  assert.ok(menuOverlaySrc.includes('data-theme-toggle="true"'), "MobileMenuOverlay theme button must expose data-theme-toggle");
  assert.ok(
    menuOverlaySrc.includes('setTheme(nextIsDark ? "dark" : "light", e)'),
    "MobileMenuOverlay handleToggleTheme must pass click event origin"
  );
  console.log("  [PASS] 4. Marketing ThemeToggle & MobileMenuOverlay compositor hygiene & origins");
}

// 5. ThemeScript React 19 inline script hygiene
{
  const themeScriptSrc = readWebFile("components/theme/ThemeScript.tsx");
  assert.ok(
    themeScriptSrc.trimStart().startsWith('"use client"') ||
      themeScriptSrc.trimStart().startsWith("'use client'"),
    "ThemeScript must be a Client Component so typeof window === 'undefined' toggles type across SSR and client"
  );
  assert.ok(
    themeScriptSrc.includes('typeof window === "undefined" ? "text/javascript" : "text/plain"'),
    "ThemeScript must emit text/javascript during SSR and text/plain on the client to prevent React 19 script tag console errors"
  );
  assert.ok(
    themeScriptSrc.includes("suppressHydrationWarning"),
    "ThemeScript must include suppressHydrationWarning for SSR/client type attribute difference"
  );
  assert.ok(
    themeScriptSrc.includes('id="theme-script"'),
    "ThemeScript must keep id=\"theme-script\""
  );
  assert.ok(
    !themeScriptSrc.includes("console.error ="),
    "ThemeScript must not monkey-patch console.error"
  );
  console.log("  [PASS] 5. ThemeScript React 19 inline script hygiene");
}

// 6. PreferencesSettingsClient reuses ThemeToggle segmented switch (no static button grid)
{
  const prefsSrc = readWebFile("components/settings/PreferencesSettingsClient.tsx");
  assert.ok(
    prefsSrc.includes("<ThemeToggle") && prefsSrc.includes('variant="segmented"'),
    "PreferencesSettingsClient must reuse ThemeToggle with variant='segmented'"
  );
  assert.ok(
    prefsSrc.includes('itemTestIdPrefix="preference-theme"'),
    "PreferencesSettingsClient must preserve preference-theme-* test IDs via itemTestIdPrefix"
  );
  assert.ok(
    !prefsSrc.includes('role="radiogroup"') && !prefsSrc.includes("grid-cols-1 xs:grid-cols-3"),
    "PreferencesSettingsClient must not contain legacy static button grid markup"
  );
  console.log("  [PASS] 6. PreferencesSettingsClient reuses animated segmented ThemeToggle switch");
}

console.log("\nALL WEB THEME SWITCHING & OPTIMIZATION CHECKS PASSED!");
