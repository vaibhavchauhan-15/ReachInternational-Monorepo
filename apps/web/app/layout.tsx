import React, { Suspense } from "react";
import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { Analytics } from "@vercel/analytics/next";
import { ThemeProvider } from "@/components/theme/ThemeProvider";
import { ThemeScript } from "@/components/theme/ThemeScript";
import { GoogleAnalytics } from "@/components/analytics";
import { getAppUrl, getSupabaseUrl, hasSupabaseUrl, isAgentationEnabled } from "@/lib/env/client";

const geistSans = localFont({
  src: "./fonts/Geist-Variable.woff2",
  variable: "--font-geist-sans",
  weight: "100 900",
  display: "swap",
  preload: true,
});

const geistMono = localFont({
  src: "./fonts/GeistMono-Variable.woff2",
  variable: "--font-geist-mono",
  weight: "100 900",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#0a0a0a" },
  ],
};

function resolveMetadataBase(): URL | undefined {
  try {
    return new URL(getAppUrl());
  } catch {
    return undefined;
  }
}

export const metadata: Metadata = {
  metadataBase: resolveMetadataBase(),
  title: "REACH INTERNATIONAL — Reaching All Heights",
  description:
    "Enterprise heavy machinery fleet management, field service tracking, and automated operations platform.",
  icons: {
    icon: [
      { url: "/light-favicon.ico", media: "(prefers-color-scheme: dark)" },
      { url: "/dark-favicon.ico", media: "(prefers-color-scheme: light)" },
      { url: "/light-favicon.svg", type: "image/svg+xml", media: "(prefers-color-scheme: dark)" },
      { url: "/dark-favicon.svg", type: "image/svg+xml", media: "(prefers-color-scheme: light)" },
      { url: "/light-favicon-96x96.png", sizes: "96x96", type: "image/png", media: "(prefers-color-scheme: dark)" },
      { url: "/dark-favicon-96x96.png", sizes: "96x96", type: "image/png", media: "(prefers-color-scheme: light)" },
    ],
    shortcut: "/dark-favicon.ico",
    apple: [
      { url: "/light-apple-touch-icon.png", media: "(prefers-color-scheme: dark)" },
      { url: "/dark-apple-touch-icon.png", media: "(prefers-color-scheme: light)" },
    ],
  },
  manifest: "/site.webmanifest",
  openGraph: {
    title: "REACH INTERNATIONAL — Reaching All Heights",
    description:
      "Enterprise heavy machinery fleet management, field service tracking, and automated operations platform.",
    type: "website",
    siteName: "REACH INTERNATIONAL",
    images: [
      {
        url: "/dark-web-app-manifest-512x512.png",
        width: 512,
        height: 512,
        alt: "Reach International Fleet Operations",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "REACH INTERNATIONAL — Reaching All Heights",
    description:
      "Enterprise heavy machinery fleet management, field service tracking, and automated operations platform.",
    images: ["/dark-web-app-manifest-512x512.png"],
  },
};

import dynamic from "next/dynamic";
import { ToastProvider } from "@/components/ui/Toast";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { WebOfflineBanner } from "@/components/ui/WebOfflineBanner";
import { ScrollRuntime } from "@/components/ui/scroll";
import { AndroidAppBanner } from "@/components/app-promotion/AndroidAppBanner";
import "@/components/ui/scroll/scroll.css";

import { AgentationServer } from "@/components/AgentationServer";

const CookieConsent = dynamic(
  () => import("@/components/ui/CookieConsent").then((m) => m.CookieConsent)
);

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const showAgentation = isAgentationEnabled();
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
      data-scroll-behavior="smooth"
      suppressHydrationWarning
    >
      <head>
        <ThemeScript />
        <link rel="icon" href="/light-favicon.ico" sizes="any" media="(prefers-color-scheme: dark)" />
        <link rel="icon" href="/dark-favicon.ico" sizes="any" media="(prefers-color-scheme: light)" />
        <link rel="icon" href="/light-favicon.svg" type="image/svg+xml" media="(prefers-color-scheme: dark)" />
        <link rel="icon" href="/dark-favicon.svg" type="image/svg+xml" media="(prefers-color-scheme: light)" />
        <link rel="apple-touch-icon" href="/light-apple-touch-icon.png" media="(prefers-color-scheme: dark)" />
        <link rel="apple-touch-icon" href="/dark-apple-touch-icon.png" media="(prefers-color-scheme: light)" />
        <link rel="preconnect" href="https://www.googletagmanager.com" crossOrigin="anonymous" />
        <link rel="dns-prefetch" href="https://www.googletagmanager.com" />
        {hasSupabaseUrl() ? (
          <link
            rel="preconnect"
            href={getSupabaseUrl()}
            crossOrigin="anonymous"
          />
        ) : null}
      </head>
      <body className="min-h-full flex flex-col bg-background text-foreground">
        <ThemeProvider>
          <ToastProvider>
            <TooltipProvider delayDuration={200}>
              <WebOfflineBanner />
              <ScrollRuntime />
              {children}
              {showAgentation ? (
                <Suspense fallback={null}>
                  <AgentationServer />
                </Suspense>
              ) : null}
              <CookieConsent />
              <AndroidAppBanner />
              <GoogleAnalytics />
              {process.env.VERCEL ? <Analytics /> : null}
            </TooltipProvider>
          </ToastProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
