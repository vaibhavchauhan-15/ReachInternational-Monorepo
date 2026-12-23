/**
 * REACH INTERNATIONAL branding metadata & mobile assets.
 * Re-exports canonical company metadata from @reachinternational/utils.
 * Aligned with apps/web/lib/brand.ts and public asset directory.
 */
import {
  BRAND_METADATA as SHARED_BRAND_METADATA,
  type BrandMetadata,
} from "@reachinternational/utils";

export {
  BRAND_NAME,
  BRAND_TAGLINE,
  BRAND_EMAIL,
  BRAND_PHONE,
  BRAND_PHONE_DISPLAY,
  type BrandMetadata,
} from "@reachinternational/utils";

export const BRAND_WEBSITE = "https://dashboard-reachinternational.vercel.app";
export const BRAND_WEBSITE_DISPLAY = "dashboard-reachinternational.vercel.app";

export const BRAND_METADATA: BrandMetadata = {
  ...SHARED_BRAND_METADATA,
  website: BRAND_WEBSITE,
  websiteDisplay: BRAND_WEBSITE_DISPLAY,
};

export const BRAND_ASSETS = {
  // SVG Vector Brand Marks (crisp, scalable vectors)
  lightLogo: "/light-favicon.svg",
  darkLogo: "/dark-favicon.svg",

  // Browser Favicons (.ico)
  lightFaviconIco: "/light-favicon.ico",
  darkFaviconIco: "/dark-favicon.ico",

  // High-Resolution App Icons (96x96)
  lightFaviconPng: "/light-favicon-96x96.png",
  darkFaviconPng: "/dark-favicon-96x96.png",

  // Apple Touch Icons (180x180)
  lightAppleTouch: "/light-apple-touch-icon.png",
  darkAppleTouch: "/dark-apple-touch-icon.png",

  // PWA / Web App Manifest & Shared Link Preview Icons
  lightManifest192: "/light-web-app-manifest-192x192.png",
  darkManifest192: "/dark-web-app-manifest-192x192.png",
  lightManifest512: "/light-web-app-manifest-512x512.png",
  darkManifest512: "/dark-web-app-manifest-512x512.png",
  manifest: "/site.webmanifest",

  // Brand Document & Auth Visuals
  pdfLogo: "/pdf-logo.png",
  loginHeroImage: "/loginpageimage.png",
} as const;

export type BrandAssetKey = keyof typeof BRAND_ASSETS;
