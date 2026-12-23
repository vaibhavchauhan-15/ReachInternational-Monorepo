import type { NextConfig } from "next";
import path from "node:path";
import { withSentryConfig } from "@sentry/nextjs/config";
import withBundleAnalyzer from "@next/bundle-analyzer";

const bundleAnalyzer = withBundleAnalyzer({
  enabled: process.env.ANALYZE === "true",
});

const isDev = process.env.NODE_ENV !== "production";

// SECURITY (F11): Environment-aware Content-Security-Policy
// In development, React 19 & Turbopack require 'unsafe-eval' for source maps, error overlays, and debugging callstack reconstruction.
// In production, 'unsafe-eval' is strictly excluded to prevent XSS, and upgrade-insecure-requests is enforced.
const scriptSrc = isDev
  ? "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://va.vercel-scripts.com https://www.googletagmanager.com"
  : "script-src 'self' 'unsafe-inline' https://va.vercel-scripts.com https://www.googletagmanager.com";

function resolveDevAgentationConnectSources(): string[] {
  if (!isDev || process.env.NEXT_PUBLIC_ENABLE_AGENTATION === "false") {
    return [];
  }
  const raw = process.env.NEXT_PUBLIC_AGENTATION_ENDPOINT?.trim();
  const candidate = raw ? raw.replace(/\/+$/, "") : "http://localhost:4747";
  const sources = new Set<string>();
  try {
    const parsed = new URL(candidate);
    if (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      parsed.origin &&
      parsed.origin !== "null" &&
      !/[\s;,'"]/.test(parsed.origin)
    ) {
      sources.add(parsed.origin);
      if (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1") {
        const portPart = parsed.port ? `:${parsed.port}` : "";
        sources.add(`${parsed.protocol}//localhost${portPart}`);
        sources.add(`${parsed.protocol}//127.0.0.1${portPart}`);
      }
    }
  } catch {
    // Fail closed if NEXT_PUBLIC_AGENTATION_ENDPOINT is malformed
  }
  return Array.from(sources);
}

const devAgentationConnectSrc = resolveDevAgentationConnectSources().join(" ");
const connectSrc = isDev
  ? `connect-src 'self' https://*.supabase.co wss://*.supabase.co ws: wss:${devAgentationConnectSrc ? ` ${devAgentationConnectSrc}` : ""} https://va.vercel-scripts.com https://vitals.vercel-insights.com https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com`
  : "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://va.vercel-scripts.com https://vitals.vercel-insights.com https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com";

const upgradeInsecure = isDev ? "" : "upgrade-insecure-requests;";

const contentSecurityPolicy = [
  "default-src 'self'",
  scriptSrc,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  connectSrc,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "frame-src 'self' blob: https://*.supabase.co",
  "worker-src 'self' blob:",
  "media-src 'self' data: blob:",
  "manifest-src 'self'",
  upgradeInsecure,
]
  .filter(Boolean)
  .join("; ");

const nextConfig: NextConfig = {
  outputFileTracingRoot: path.join(__dirname, "../../"),
  transpilePackages: [
    "@reachinternational/design-tokens",
    "@reachinternational/permissions",
    "@reachinternational/types",
    "@reachinternational/utils",
    "@reachinternational/validation",
  ],
  images: {
    formats: ["image/avif", "image/webp"],
    remotePatterns: [
      {
        protocol: "https",
        hostname: "images.unsplash.com",
      },
    ],
  },
  experimental: {
    authInterrupts: true,
    staleTimes: isDev
      ? {
          dynamic: 0,
          static: 30,
        }
      : {
          dynamic: 60,
          static: 180,
        },
    optimizePackageImports: [
      "lucide-react",
      "@supabase/supabase-js",
      "recharts",
    ],
  },
  compiler: {
    removeConsole: process.env.NODE_ENV === "production" ? { exclude: ["error", "warn"] } : false,
  },

  async redirects() {
    return [
      {
        source: "/signin",
        destination: "/login",
        permanent: true,
      },
      {
        source: "/account-deletion",
        destination: "/account-deletion-guide",
        permanent: true,
      },
      {
        source: "/account-deletion/guide",
        destination: "/account-deletion-guide",
        permanent: true,
      },
      {
        source: "/hr",
        destination: "/payroll",
        permanent: true,
      },
      {
        source: "/home",
        destination: "/dashboard",
        permanent: false,
      },
      {
        source: "/user",
        destination: "/users",
        permanent: true,
      },
      {
        source: "/machine",
        destination: "/machines",
        permanent: true,
      },
      {
        source: "/operation",
        destination: "/operations",
        permanent: true,
      },
      {
        source: "/client",
        destination: "/clients",
        permanent: true,
      },
      {
        source: "/setting",
        destination: "/settings",
        permanent: true,
      },
      {
        source: "/setting/:slug*",
        destination: "/settings/:slug*",
        permanent: true,
      },
      {
        source: "/settings/notifications",
        destination: "/settings/notification",
        permanent: true,
      },
      {
        source: "/settings/preferences",
        destination: "/settings/preference",
        permanent: true,
      },
      {
        source: "/settings/preferences/:path*",
        destination: "/settings/preference/:path*",
        permanent: true,
      },
      {
        source: "/settings/accounts",
        destination: "/settings/account",
        permanent: true,
      },
      {
        source: "/settings/accounts/:path*",
        destination: "/settings/account/:path*",
        permanent: true,
      },
      {
        source: "/settings/about",
        destination: "/settings/aboutapp",
        permanent: true,
      },
      {
        source: "/settings/about/:path*",
        destination: "/settings/aboutapp/:path*",
        permanent: true,
      },
      {
        source: "/settings/prefrence",
        destination: "/settings/preference",
        permanent: true,
      },
      {
        source: "/service",
        destination: "/services",
        permanent: true,
      },
      {
        source: "/industries",
        destination: "/#industries",
        permanent: true,
      },
      {
        source: "/industries/:slug*",
        destination: "/#industries",
        permanent: true,
      },
      {
        source: "/admin/marketing/equipment/:path*",
        destination: "/marketing/equipment/:path*",
        permanent: true,
      },
      {
        source: "/admin/marketing/equipment",
        destination: "/marketing/equipment",
        permanent: true,
      },
    ];

  },
  async headers() {
    return [
      {
        source: "/.well-known/apple-app-site-association",
        headers: [
          {
            key: "Content-Type",
            value: "application/json; charset=utf-8",
          },
          {
            key: "Cache-Control",
            value: "public, max-age=300",
          },
        ],
      },
      {
        source: "/sw.js",
        headers: [
          {
            key: "Cache-Control",
            value: "no-cache, no-store, must-revalidate",
          },
          {
            key: "Content-Type",
            value: "application/javascript; charset=utf-8",
          },
        ],
      },
      {
        source: "/:all*(svg|jpg|png|webp|woff2|woff|ttf)",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
      {
        // Enforce zero caching for all dynamic authenticated application pages & routes
        // to prevent Service Workers, PWA offline strategies, or proxies from caching redirect headers
        source: "/:path((?:dashboard|users|machines|operations|running-logs|clients|payroll|profile|settings|attendance|notifications|audit|onboarding|approvals|hiring|marketing|admin|rfq).*)",
        headers: [
          {
            key: "Cache-Control",
            value: "no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0",
          },
          {
            key: "Pragma",
            value: "no-cache",
          },
          {
            key: "Expires",
            value: "0",
          },
          {
            key: "CDN-Cache-Control",
            value: "no-store",
          },
          {
            key: "Vercel-CDN-Cache-Control",
            value: "no-store",
          },
        ],
      },
      {
        source: "/:path*",
        headers: [
          {
            key: "X-Content-Type-Options",
            value: "nosniff",
          },
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
          {
            key: "X-Frame-Options",
            value: "DENY",
          },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=(), clipboard-read=(self), clipboard-write=(self)",
          },
          // SECURITY (F12): Enforce HTTPS via HSTS — prevents SSL stripping attacks
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
          },
          // SECURITY (F11): Enforce Content-Security-Policy (with dev-mode unsafe-eval support for React Turbopack)
          {
            key: "Content-Security-Policy",
            value: contentSecurityPolicy,
          },
        ],
      },
    ];
  },
};

export default withSentryConfig(bundleAnalyzer(nextConfig), {
  // Sentry project org and project (set via SENTRY_ORG / SENTRY_PROJECT env vars in CI)
  silent: !process.env.CI, // Only print upload logs in CI
  // Upload source maps automatically so Sentry shows readable stack traces
  sourcemaps: {
    // Do NOT include source maps in the final production bundle
    deleteSourcemapsAfterUpload: true,
  },
  // Tunnel Sentry requests through the app to avoid adblockers
  tunnelRoute: "/api/sentry-tunnel",
  // Webpack instrumentation options
  webpack: {
    autoInstrumentServerFunctions: true,
    autoInstrumentMiddleware: true,
    autoInstrumentAppDirectory: true,
  },
});
