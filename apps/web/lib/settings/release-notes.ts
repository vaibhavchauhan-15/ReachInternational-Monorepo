export type ReleaseCategory = "feature" | "improvement" | "fix" | "security";

export interface ReleaseHighlight {
  title: string;
  description: string;
  category: ReleaseCategory;
}

export interface ReleaseEntry {
  id: string;
  version: string;
  date: string;
  headline: string;
  summary: string;
  highlights: ReleaseHighlight[];
}

export const RELEASE_NOTES_HISTORY: ReleaseEntry[] = [
  {
    id: "v1.6.1-web-release",
    version: "1.6.1",
    date: "December 2026",
    headline: "Unified Action & Assign Drawers, Full-Fleet Client Chart & Resilience Upgrades",
    summary:
      "Parity release consolidating operator assignment and row action drawers, adding 3-phase lazy RPC pipelines, unlocking scrollable full-fleet client running-hours charts, and hardening fetch resilience, error boundaries, and supply-chain security.",
    highlights: [
      {
        title: "3-Phase Lazy AssignOperatorDrawer & RPCs",
        description:
          "Replaced legacy assignment modals with a single responsive drawer backed by single-roundtrip RPCs (bootstrap on open, slim equipment list on click, PII-free candidates on add) and single-dialog conflict confirmation.",
        category: "feature",
      },
      {
        title: "Universal ActionDrawer Across Operations, Machines & Users",
        description:
          "Consolidated Operations and Machines card/row drawers into one accessible ActionDrawer primitive with high-contrast destructive styling, vertical supervisor/operator lists, and cleaner User action headers.",
        category: "improvement",
      },
      {
        title: "Full-Fleet Scrollable Client Running Hours Chart",
        description:
          "Removed the 6-client cap in Super Admin, Admin, and Manager dashboard RPCs so every active client is displayed and scrollable across desktop, tablet, and mobile viewports.",
        category: "feature",
      },
      {
        title: "Resilient Supabase Fetch, Cookie Sync & Error Boundaries",
        description:
          "Added timeout-and-retry Supabase fetch wrappers across proxy, server, admin, and browser clients, synchronized refreshed auth cookies, and hardened route error fallbacks.",
        category: "fix",
      },
      {
        title: "Auth Guards, Dev-Only Agentation Isolation & Audit Patch",
        description:
          "Enforced early credential checks on protected API routes, isolated Agentation loopback probes strictly to development CSP, and patched es-toolkit to 1.54.0 (GHSA-mc5p-3gj7-h877).",
        category: "security",
      },
    ],
  },
  {
    id: "v1.6.0-web-release",
    version: "1.6.0",
    date: "December 2026",
    headline: "Operations Monitor Parity, Responsive Polish & App Hub Upgrades",
    summary:
      "Production release featuring unified 6-KPI shift monitoring, single-pass search and roster optimization, self-hosted Geist typography, Android app discovery, and hardened role-based security boundaries.",
    highlights: [
      {
        title: "6-KPI Shift Monitor & Single-Pass Operations Search",
        description:
          "Consistent Pending, Breakdown, Covered, Running, Completed, and Total KPI cards paired with single-pass scoped RPC search and instant URL filter state parity.",
        category: "feature",
      },
      {
        title: "Document Lightbox, Replacement Review & Profile Uploads",
        description:
          "Full-resolution replacement document previews and independent approval actions in Unified Approvals alongside server-signed profile document uploads.",
        category: "feature",
      },
      {
        title: "Responsive Breadcrumbs, Chart Scaling & Tablet Layout",
        description:
          "Consistent tablet and desktop breadcrumbs across routes, font-scaled histogram backdrops, smoother mobile controls, and clean tablet table containment.",
        category: "improvement",
      },
      {
        title: "Android App Discovery & /download-app Hub",
        description:
          "Dedicated Reach Ops Android landing page and consent-aware mobile banner linking directly to the official Google Play release.",
        category: "feature",
      },
      {
        title: "Route Boundaries, 403/404 Guards & Self-Hosted Fonts",
        description:
          "Enforced segment error boundaries, fail-closed route metadata and proxy coalescing, admin-only approvals verification, and local Geist Variable fonts.",
        category: "security",
      },
    ],
  },
  {
    id: "v1.5.0-web-release",
    version: "1.5.0",
    date: "December 2026",
    headline: "Unified Web Settings, Hybrid Search & Analytics Line Charts",
    summary:
      "Categorized Web Settings with direct browser push permission control, instant zero-lag hybrid search across operational modules, and unified role dashboard charts.",
    highlights: [
      {
        title: "Categorized Settings & Direct Web Push Control",
        description:
          "Streamlined Account, Notifications, Preferences, and About App sub-pages with direct browser push permission enrollment and live typography scaling.",
        category: "feature",
      },
      {
        title: "Unified Dashboard Line Charts & Sector Halos",
        description:
          "Consistent Normal Shifts vs. Breakdowns line graphs across all six role dashboards with interactive tooltips and highlighted donut sectors.",
        category: "improvement",
      },
      {
        title: "Instant Hybrid Search & Canonical Filter Toolbar",
        description:
          "Sub-keystroke local filtering paired with abortable 250ms server sync across Operations, Machines, Users, Clients, Attendance, Running Logs, and Audit.",
        category: "improvement",
      },
      {
        title: "SSR Session Isolation & Web Security Guards",
        description:
          "Hardened Next.js 16 App Router Server Actions, password-verified email updates, CSP/HSTS headers, and strict dev/prod environment boundaries.",
        category: "security",
      },
    ],
  },
  {
    id: "v1.4.0-web-release",
    version: "1.4.0",
    date: "November 2026",
    headline: "Universal Approval Engine, Date-Independent Shifts & Push Pipeline",
    summary:
      "Centralized approval workflows, effective-dated operator shift rosters with a 7-day logging window, and real-time Web Push delivery.",
    highlights: [
      {
        title: "Multi-Flow Approvals Queue",
        description:
          "Review user registrations, profile change requests, and KYC verification documents from a unified queue with audit trail logging.",
        category: "feature",
      },
      {
        title: "Effective-Dated Shift Rosters & 6-KPI Monitor",
        description:
          "Today's Shift Monitor with real-time KPI filtering, 7-day IST logging window, and database-enforced shift overlap prevention.",
        category: "feature",
      },
      {
        title: "Web Push & Role-Scoped Alert Channels",
        description:
          "Service Worker VAPID push delivery synchronized with per-user channel toggles and quiet-hours deferral.",
        category: "improvement",
      },
    ],
  },
  {
    id: "v1.3.0-web-release",
    version: "1.3.0",
    date: "October 2026",
    headline: "Bulk Logsheet Import, Mobile Web Shell & Print Exports",
    summary:
      "Five-step Excel/CSV machine logsheet importer, responsive mobile web navigation shell, and streaming CSV/A4 print exports.",
    highlights: [
      {
        title: "Bulk Excel/CSV Logsheet Importer",
        description:
          "Atomic multi-pass validation wizard verifying hour-meter continuity, breakdown bounds, and operator identity prior to commit.",
        category: "feature",
      },
      {
        title: "Responsive Mobile Web Shell & WCAG 2.2 AA",
        description:
          "Bottom navigation bar, swipeable menu overlay, mobile touch card views, and high-contrast Geist Light/Dark themes.",
        category: "improvement",
      },
      {
        title: "Export & Pagination Fixes",
        description:
          "Resolved streaming CSV formatting and tabular alignment across fleet utilization, attendance, and payroll exports.",
        category: "fix",
      },
    ],
  },
  {
    id: "v1.2.0-web-release",
    version: "1.2.0",
    date: "September 2026",
    headline: "Enterprise Fleet Operations & Role-Based Access Control",
    summary:
      "Foundational web platform for machine directory management, client site shift schedules, payroll reconciliation, and PostgreSQL RLS.",
    highlights: [
      {
        title: "Eight-Role Access Control & Data Access Layer",
        description:
          "Enforced permissions and Row-Level Security across Super Admin, Admin, Manager, Supervisor, HR, Operator, Sales, and Marketing.",
        category: "security",
      },
      {
        title: "Fleet, Client Sites & Payroll Workflows",
        description:
          "End-to-end equipment health tracking, client shift schedules, monthly attendance summaries, and automated salary workflows.",
        category: "feature",
      },
    ],
  },
];
