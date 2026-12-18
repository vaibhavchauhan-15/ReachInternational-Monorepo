import fs from 'node:fs';
import path from 'node:path';

console.log('================================================================');
console.log('  NAVIGATION & LIQUID METAL BUTTON VERIFICATION');
console.log('================================================================');

const navPath = path.resolve('apps/web/components/marketing/navigation/Navigation.tsx');
const liquidBtnPath = path.resolve('apps/web/components/ui/liquid-metal-button.tsx');
const uiIndexPath = path.resolve('apps/web/components/ui/index.ts');

const navCode = fs.readFileSync(navPath, 'utf8');
const liquidBtnCode = fs.readFileSync(liquidBtnPath, 'utf8');
const uiIndexCode = fs.readFileSync(uiIndexPath, 'utf8');

// 1. Industries removed from navbar
if (navCode.includes('<span>Industries</span>')) {
  console.error('❌ FAIL: Desktop Industries trigger button is still in navbar');
  process.exit(1);
}
if (navCode.includes('Industries We Serve')) {
  console.error('❌ FAIL: Industries dropdown panel is still in Navigation.tsx');
  process.exit(1);
}
if (navCode.includes('mobileIndustriesOpen')) {
  console.error('❌ FAIL: mobileIndustriesOpen state is still in Navigation.tsx');
  process.exit(1);
}
console.log('  ✓ Feedback 1: "Industries" completely removed from desktop nav and mobile drawer');

// 2. Sign In optimized UX for Staff/Employee Portal
if (navCode.includes('>Sign In</Button>') || navCode.includes('>Sign In to Portal</Button>')) {
  console.error('❌ FAIL: Generic prominent Sign In button is still rendered');
  process.exit(1);
}
if (!navCode.includes('Staff Portal') || !navCode.includes('Staff & Employee Portal')) {
  console.error('❌ FAIL: Staff Portal label not found in Navigation.tsx');
  process.exit(1);
}
if (!navCode.includes('href="/login"')) {
  console.error('❌ FAIL: Login route link missing');
  process.exit(1);
}
console.log('  ✓ Feedback 2: "Sign In" cleanly refactored to unobtrusive Staff Portal for admin/employees');

// 3. LiquidMetalButton component and Request a Quote CTA
if (!fs.existsSync(liquidBtnPath)) {
  console.error('❌ FAIL: liquid-metal-button.tsx does not exist');
  process.exit(1);
}
if (!liquidBtnCode.includes('liquidMetalFragmentShader') || !liquidBtnCode.includes('ShaderMount')) {
  console.error('❌ FAIL: liquid-metal-button.tsx does not use @paper-design/shaders');
  process.exit(1);
}
if (!liquidBtnCode.includes('u_shiftRed: 0') || !liquidBtnCode.includes('u_shiftBlue: 0')) {
  console.error('❌ FAIL: liquid-metal-button.tsx does not have consistent monochromatic color (zero chromatic aberration)');
  process.exit(1);
}
if (!liquidBtnCode.includes('LiquidMetalButtonDemo')) {
  console.error('❌ FAIL: LiquidMetalButtonDemo export missing');
  process.exit(1);
}
if (!uiIndexCode.includes('LiquidMetalButton')) {
  console.error('❌ FAIL: LiquidMetalButton not exported from components/ui/index.ts');
  process.exit(1);
}
if (!navCode.includes('<LiquidMetalButton') || !navCode.includes('label="Request a Quote"')) {
  console.error('❌ FAIL: LiquidMetalButton is not used for Request a Quote in Navigation.tsx');
  process.exit(1);
}
console.log('  ✓ Feedback 3: LiquidMetalButton created with premium obsidian/brand finish, consistent color, and integrated for Request a Quote');

// 4. Zero circular ripples & fast compositor press feedback across web UI
const globalsPath = path.resolve('apps/web/app/globals.css');
const globalsCode = fs.readFileSync(globalsPath, 'utf8');

if (liquidBtnCode.includes('liquid-metal-ripple') || liquidBtnCode.includes("borderRadius: '50%'")) {
  console.error('❌ FAIL: Circular white ripple effect still exists in liquid-metal-button.tsx');
  process.exit(1);
}
if (!liquidBtnCode.includes('onPointerDown') || !liquidBtnCode.includes('useReducedMotion')) {
  console.error('❌ FAIL: liquid-metal-button.tsx missing lightweight pointer press handlers or reduced motion');
  process.exit(1);
}
if (!globalsCode.includes('.motion-press') || !globalsCode.includes('touch-action: manipulation')) {
  console.error('❌ FAIL: globals.css missing GPU-composited .motion-press touch-action rules');
  process.exit(1);
}
console.log('  ✓ Feedback 4: Circular ripple removed & lightweight compositor press feedback verified');

// 5. Equipment & Services mega-menu cleanup and /equipment routing
if (navCode.includes('Reaching All Heights') || navCode.includes('AWP & MHE Fleet')) {
  console.error('❌ FAIL: Featured visual card (col-span-4) still present in Equipment mega-menu');
  process.exit(1);
}
if (navCode.includes('href="/#awp-section"')) {
  console.error('❌ FAIL: Browse all equipment still points to /#awp-section instead of /equipment');
  process.exit(1);
}
if (!navCode.includes('href="/equipment"') || !navCode.includes('Browse all equipment')) {
  console.error('❌ FAIL: Browse all equipment must point to /equipment');
  process.exit(1);
}
if (
  navCode.includes("label: 'Equipment Rental'") ||
  navCode.includes("label: 'Equipment Sales'") ||
  navCode.includes('Explore full service')
) {
  console.error('❌ FAIL: Removed Services dropdown items (Equipment Rental / Equipment Sales / Explore full service) still present');
  process.exit(1);
}
if (!navCode.includes("label: 'Machine Service & Warranty'") || !navCode.includes("label: 'Book Service Engineer'")) {
  console.error('❌ FAIL: Core Services dropdown links missing');
  process.exit(1);
}
console.log('  ✓ Feedback 5: Equipment featured card removed, Browse all equipment -> /equipment, and Services dropdown trimmed');

console.log('================================================================');
console.log('  ALL VERIFICATION CHECKS PASSED SUCCESSFULLY!');
console.log('================================================================');
