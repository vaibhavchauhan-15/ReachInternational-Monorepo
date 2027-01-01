import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";

console.log("================================================================");
console.log("  SERVICES PAGE, WARRANTY POLICY & BOOKING VERIFICATION         ");
console.log("================================================================\n");

// 1. Verify Services Page & Metadata
const servicesPagePath = path.resolve("apps/web/app/(marketing)/services/page.tsx");
assert.ok(fs.existsSync(servicesPagePath), "apps/web/app/(marketing)/services/page.tsx must exist");
const servicesPageSrc = fs.readFileSync(servicesPagePath, "utf8");

assert.ok(
  servicesPageSrc.includes("https://www.reachinternational.co.in/services"),
  "Services page must declare canonical URL https://www.reachinternational.co.in/services"
);
assert.ok(
  servicesPageSrc.includes("REACH INTERNATIONAL — Reaching All Heights"),
  "Services page title must follow brand format"
);
assert.ok(servicesPageSrc.includes("buildServiceJsonLd"), "Services page must include Service JSON-LD");
assert.ok(servicesPageSrc.includes("buildFaqJsonLd"), "Services page must include FAQ JSON-LD");
console.log("  ✓ 1. Services page metadata, canonical URL, and JSON-LD verified.");

// 2. Verify Content & Warranty Exclusion Rule
const contentPath = path.resolve("apps/web/lib/services/content.ts");
const contentSrc = fs.readFileSync(contentPath, "utf8");
assert.ok(contentSrc.toLowerCase().includes("under warranty"), "Must explain warranty coverage");
assert.ok(
  contentSrc.toLowerCase().includes("spare parts") && contentSrc.toLowerCase().includes("excluded"),
  "Must clearly state spare parts cost is excluded"
);
assert.ok(
  contentSrc.toLowerCase().includes("engineer") && contentSrc.toLowerCase().includes("location"),
  "Must explain engineer dispatch to client location"
);
console.log("  ✓ 2. Warranty exclusion & client-location dispatch content verified.");

// 3. Verify Navigation, Footer, Next.config & Permissions
const navSrc = fs.readFileSync(
  path.resolve("apps/web/components/marketing/navigation/Navigation.tsx"),
  "utf8"
);
assert.ok(navSrc.includes("'/services'") || navSrc.includes('"/services"'), "Navigation must link to /services");
assert.ok(
  navSrc.includes("'/services#book-service'") || navSrc.includes('"/services#book-service"'),
  "Navigation must link to /services#book-service"
);

const footerSrc = fs.readFileSync(
  path.resolve("apps/web/components/marketing/footer/SiteFooter.tsx"),
  "utf8"
);
assert.ok(footerSrc.includes("'/services'") || footerSrc.includes('"/services"'), "Footer must link to /services");

const nextConfigSrc = fs.readFileSync(path.resolve("apps/web/next.config.ts"), "utf8");
assert.ok(
  !nextConfigSrc.includes('source: "/services/:path*"'),
  "next.config.ts must not redirect /services/:path* away from /services"
);

const permSrc = fs.readFileSync(path.resolve("packages/permissions/src/navigation.ts"), "utf8");
assert.ok(
  !permSrc.includes('"/services"'),
  "packages/permissions must not mark /services as deprecated/protected"
);
console.log("  ✓ 3. Navigation, Footer, next.config, and permissions route rules verified.");

// 4. Verify Sitemap, Robots & llms.txt
const sitemapSrc = fs.readFileSync(path.resolve("apps/web/app/sitemap.ts"), "utf8");
assert.ok(sitemapSrc.includes("${baseUrl}/services"), "sitemap.ts must include /services");

const robotsSrc = fs.readFileSync(path.resolve("apps/web/app/robots.ts"), "utf8");
assert.ok(robotsSrc.includes('"/services"'), "robots.ts must allow /services");

const llmsSrc = fs.readFileSync(path.resolve("apps/web/app/llms.txt/route.ts"), "utf8");
assert.ok(llmsSrc.includes("${baseUrl}/services"), "llms.txt must document /services");
console.log("  ✓ 4. Sitemap, robots.txt, and llms.txt rules verified.");

// 5. Verify Service Booking Server Action & Migration
const actionSrc = fs.readFileSync(
  path.resolve("apps/web/app/actions/service-booking.ts"),
  "utf8"
);
assert.ok(actionSrc.includes("serviceBookingSchema"), "Server action must validate with serviceBookingSchema");
assert.ok(actionSrc.includes("checkRateLimitAsync"), "Server action must enforce rate limiting");
assert.ok(actionSrc.includes("website_url_hp"), "Server action must check honeypot");
assert.ok(
  fs.existsSync(path.resolve("supabase/migrations_archive/297_service_bookings_schema.sql")) ||
    fs.existsSync(path.resolve("supabase/migrations/297_service_bookings_schema.sql")),
  "Migration 297_service_bookings_schema.sql must exist"
);
console.log("  ✓ 5. Service booking Server Action, security guards & DB migration verified.\n");

console.log("================================================================");
console.log("  SUCCESS: ALL 5 SERVICES PAGE VERIFICATION CHECKS PASSED!      ");
console.log("================================================================\n");
