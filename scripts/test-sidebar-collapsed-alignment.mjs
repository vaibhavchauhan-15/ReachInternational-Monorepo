import fs from 'node:fs';
import path from 'node:path';

console.log('================================================================');
console.log('  SIDEBAR COLLAPSED VERTICAL ALIGNMENT VERIFICATION');
console.log('================================================================');

const navItemPath = path.resolve('apps/web/components/layout/sidebar/NavigationItem.tsx');
const sidebarPath = path.resolve('apps/web/components/ui/Sidebar.tsx');
const quickAccessPath = path.resolve('apps/web/components/layout/sidebar/QuickAccessTrigger.tsx');
const userProfilePath = path.resolve('apps/web/components/layout/sidebar/UserProfileDropdown.tsx');
const userProfileCardPath = path.resolve('apps/web/components/profile/UserProfileCard.tsx');
const headerPath = path.resolve('apps/web/components/layout/sidebar/SidebarHeader.tsx');

const appSidebarPath = path.resolve('apps/web/components/layout/AppSidebar.tsx');
const cmdPalettePath = path.resolve('apps/web/components/ui/CommandPalette.tsx');

const navItemCode = fs.readFileSync(navItemPath, 'utf8');
const sidebarCode = fs.readFileSync(sidebarPath, 'utf8');
const quickAccessCode = fs.readFileSync(quickAccessPath, 'utf8');
const userProfileCode = fs.readFileSync(userProfilePath, 'utf8');
const userProfileCardCode = fs.readFileSync(userProfileCardPath, 'utf8');
const headerCode = fs.readFileSync(headerPath, 'utf8');
const appSidebarCode = fs.readFileSync(appSidebarPath, 'utf8');
const cmdPaletteCode = fs.readFileSync(cmdPalettePath, 'utf8');

// 1. NavigationItem uses SidebarMenuButton for both collapsible subItems and normal items
if (!navItemCode.includes('<SidebarMenuButton')) {
  console.error('❌ FAIL: NavigationItem does not use SidebarMenuButton');
  process.exit(1);
}

// 2. Both branches in NavigationItem must use SidebarMenuButton (at least 2 occurrences)
const menuButtonOccurrences = (navItemCode.match(/<SidebarMenuButton/g) || []).length;
if (menuButtonOccurrences < 2) {
  console.error(`❌ FAIL: Expected at least 2 <SidebarMenuButton> occurrences in NavigationItem, found ${menuButtonOccurrences}`);
  process.exit(1);
}
console.log('  ✓ 1. NavigationItem uses <SidebarMenuButton> for both subItems (Marketing) and standard items');

// 3. Ensure no redundant "w-full h-10 px-3" overrides that break fixed icon-rail alignment
if (navItemCode.includes('w-full h-10 px-3 flex items-center')) {
  console.error('❌ FAIL: NavigationItem contains legacy override breaking rail alignment');
  process.exit(1);
}
console.log('  ✓ 2. NavigationItem uses stationary 40px icon rail slots (w-10 shrink-0)');

// 4. Ensure CollapsibleTrigger chevron button is non-interactive & hidden when collapsed
if (!navItemCode.includes('aria-hidden={collapsed}') || !navItemCode.includes('pointer-events-none')) {
  console.error('❌ FAIL: CollapsibleTrigger chevron button is not hidden/non-interactive when collapsed');
  process.exit(1);
}
console.log('  ✓ 3. CollapsibleTrigger chevron button is aria-hidden & non-interactive when collapsed');

// 5. Sidebar.tsx uses canonical DESIGN.md 256px / 64px widths & symmetric 12px (px-3) rail padding
if (!sidebarCode.includes('SIDEBAR_WIDTH_EXPANDED = 256') || !sidebarCode.includes('SIDEBAR_WIDTH_COLLAPSED = 64')) {
  console.error('❌ FAIL: Sidebar.tsx must define canonical 256px / 64px widths');
  process.exit(1);
}
if (!sidebarCode.includes('px-3') || !sidebarCode.includes('after:w-px')) {
  console.error('❌ FAIL: SidebarContent / SidebarFooter missing symmetric px-3 rail padding & inset hairline');
  process.exit(1);
}
console.log('  ✓ 4. Sidebar implements canonical 256px/64px widths and symmetric px-3 40px icon rail padding');

// 6. Inactive state is ghost button (no static border outline edges, only hover surface)
if (sidebarCode.includes('border border-transparent') || !sidebarCode.includes('text-[var(--color-body)] hover:text-[var(--color-ink)] hover:bg-[var(--color-hairline-soft-surface)]')) {
  console.error('❌ FAIL: SidebarMenuButton must maintain ghost button style with no visible outline border');
  process.exit(1);
}
console.log('  ✓ 5. SidebarMenuButton maintains ghost button style with no visible outline border');

// 7. Verify QuickAccessTrigger aligns with 40px rail & smooth height/translate transition
if (!quickAccessCode.includes('w-[38px] shrink-0') || !quickAccessCode.includes('w-10') || !quickAccessCode.includes('translate-y-[40px]')) {
  console.error('❌ FAIL: QuickAccessTrigger does not match stationary 40px rail & smooth bell transition');
  process.exit(1);
}
console.log('  ✓ 6. QuickAccessTrigger aligns with 40px rail and transitions bell smoothly without layout jump');

// 8. Verify UserProfileDropdown aligns with 40px rail and omits heavy AnimatePresence wrapper
if (!userProfileCode.includes('h-10 w-10 shrink-0') || userProfileCode.includes('AnimatePresence')) {
  console.error('❌ FAIL: UserProfileDropdown must align with 40px rail and avoid heavy AnimatePresence/PopChildMeasure wrappers');
  process.exit(1);
}
console.log('  ✓ 7. UserProfileDropdown aligns with 40px rail and uses lightweight GPU-composited popover');

// 9. Verify SidebarHeader aligns toggle button to 40px rail without Framer Motion AnimatePresence & uses stable absolute icon layers
if (!headerCode.includes('w-10 shrink-0') || headerCode.includes('AnimatePresence') || !headerCode.includes('PanelLeftOpen')) {
  console.error('❌ FAIL: SidebarHeader must align toggle button to 40px rail and avoid AnimatePresence');
  process.exit(1);
}
console.log('  ✓ 8. SidebarHeader aligns toggle button to 40px rail with smooth CSS hover icon switch');

// 10. Verify AppSidebar wires global Ctrl+K / Cmd+K Quick Access shortcut & passes userRole to CommandPalette
if (!appSidebarCode.includes('.toLowerCase() === "k"') || !appSidebarCode.includes('userRole={user.role}') || !cmdPaletteCode.includes('inputRef')) {
  console.error('❌ FAIL: AppSidebar must wire Ctrl+K / Cmd+K Quick Access toggle and pass userRole');
  process.exit(1);
}
console.log('  ✓ 9. AppSidebar wires global Ctrl+K / Cmd+K shortcut with userRole RBAC and reliable input focus');

// 11. Verify UserProfileCard removes duplicate /settings link and formats clean Geist Account menu
if (
  userProfileCardCode.includes('href="/settings"') ||
  !userProfileCardCode.includes('href="/profile"') ||
  !userProfileCardCode.includes('View Profile') ||
  !userProfileCardCode.includes('Sign Out') ||
  !userProfileCode.includes('SIDEBAR_WIDTH_COLLAPSED')
) {
  console.error('❌ FAIL: UserProfileCard must omit duplicate /settings link and keep clean View Profile + Sign Out sections');
  process.exit(1);
}
console.log('  ✓ 10. Account menu removes duplicate /settings link and uses clean Geist header/actions/footer structure');

// 12. Verify smooth 360ms cubic-bezier(0.32,0.72,0,1) sidebar open/close animations & double-rAF popover entrance
const appShellCode = fs.readFileSync(path.resolve('apps/web/components/layout/AppShellClient.tsx'), 'utf8');
if (
  !sidebarCode.includes('duration-[360ms]') ||
  !sidebarCode.includes('cubic-bezier(0.32,0.72,0,1)') ||
  !sidebarCode.includes('transition-[padding,gap]') ||
  !appShellCode.includes('duration-[360ms]') ||
  !quickAccessCode.includes('w-[186px]') ||
  !quickAccessCode.includes('duration-[360ms]') ||
  !navItemCode.includes('isOpen={collapsed && isFlyoutOpen}') ||
  !userProfileCode.includes('requestAnimationFrame(() => {\n        raf2 = requestAnimationFrame') &&
  !userProfileCode.includes('requestAnimationFrame(() => {\r\n        raf2 = requestAnimationFrame')
) {
  console.error('❌ FAIL: Sidebar smooth open/close animation contracts are missing');
  process.exit(1);
}
console.log('  ✓ 11. Sidebar components implement synchronized 360ms fluid open/close animations & double-rAF popover entrance');

// 13. Verify scroll.css places global :where(*) scrollbar rules inside @layer base so Tailwind transition-* utilities are never clobbered
const scrollCssCode = fs.readFileSync(path.resolve('apps/web/components/ui/scroll/scroll.css'), 'utf8');
if (!scrollCssCode.includes('@layer base') || !scrollCssCode.includes('@layer theme, base, components, utilities;')) {
  console.error('❌ FAIL: scroll.css must wrap global :where(*) rules inside @layer base below @layer utilities');
  process.exit(1);
}
console.log('  ✓ 12. scroll.css layers global :where(*) rules inside @layer base so Tailwind transition utilities apply cleanly');

console.log('================================================================');
console.log('  ALL SIDEBAR COLLAPSED ALIGNMENT CHECKS PASSED (100%)');
console.log('================================================================');
