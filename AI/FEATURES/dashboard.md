# Feature Module — Role-Based Operational Dashboard Architecture

## Overview
Provides dedicated, high-performance, role-based operational dashboards for all 6 canonical roles (`super_admin`, `admin`, `manager`, `supervisor`, `hr`, `operator`). All active users land on `/dashboard` post-login and via the top-level navigation item.

## Architecture & File Map
- **Server Page**: `apps/web/app/(app)/dashboard/page.tsx`
- **Error & Loading Skeletons**: `apps/web/app/(app)/dashboard/error.tsx`, `loading.tsx`
- **Edge Route Proxy**: `apps/web/proxy.ts` (Active protected route, universal landing target)
- **Role Compositions**:
  - `components/dashboard/super-admin/SuperAdminDashboardView.tsx`
  - `components/dashboard/admin/AdminDashboardView.tsx`
  - `components/dashboard/manager/ManagerDashboardView.tsx`
  - `components/dashboard/supervisor/SupervisorDashboardView.tsx` (Fleet supervision, shift submission status, breakdown alerts linking to `/operations?tab=logs`)
  - `components/dashboard/hr/HRDashboardView.tsx`
  - `components/dashboard/operator/OperatorDashboardView.tsx`
- **Shared Primitives**: `components/dashboard/shared/` (`DashboardShell`, `DashboardHeader`, `KPIGrid`, `KPICard`, `StatusCard`, `PrimaryAction`, `AlertWidget`, `ActivityWidget`)
- **DAL Layer**: `apps/web/lib/data/dashboard/` (`getDashboardForRole`, `getSupervisorDashboard`, etc.)
- **Web Role Views & Chart System**: `apps/web/components/dashboard/` (`operator/OperatorDashboardView.tsx`, `supervisor/SupervisorDashboardView.tsx`, `hr/HRDashboardView.tsx`, `manager/ManagerDashboardView.tsx`, `admin/AdminDashboardView.tsx`, `super-admin/SuperAdminDashboardView.tsx`, shared `charts/*`, `shared/DashboardSkeleton.tsx`). Each role renders role-scoped `ChartCard` bento analytics (`operator`: 5 chart cards + compact field shift strip; `supervisor`, `hr`, `manager`, `admin`, `super_admin`: 6 chart cards each with `1d`/`week`/`month`/`year` timeframe selectors and zero redundant `PrimaryAction` footer clutter). All 6 roles use unified `DailyTrendAreaChart` line graphs (`hours`, `attendance`, `audit`, and `outcomes` for Normal Shifts vs Breakdowns) with `LineCursorOverlay`, dual active dots, point-anchored `ChartTooltipPortal`, touch scrubbing, and keyboard `role="slider"`. `HorizontalRankBarChart` renders all active items inside a bounded vertical `ScrollArea` (`168px` tablet/desktop, `192px` mobile, auto-sized for short lists) with memoized rows, entry animation cap (`ANIMATED_ROW_LIMIT = 8`), ResizeObserver overflow thumb/baseline border, inner-scroll tooltip dismissal, timeframe `scrollTop = 0` reset, and `--color-mute` WCAG AA neutral/axis contrast (`chart-theme.tsx`). `ChartCard` uses Light/Dark semantic chip fills, borders (`globals.css` `@layer base`), and indicator dots; `CompositionDonutChart` renders expanded active `<Sector>` slices with a translucent semantic halo and elevated separator stroke.
- **RPC Migrations**:
  - `supabase/migrations/088_dashboard_read_model_rpcs.sql`: 6 lean PostgreSQL RPCs (`get_super_admin_dashboard`, `get_admin_dashboard`, `get_manager_dashboard`, `get_supervisor_dashboard`, `get_hr_dashboard`, `get_operator_dashboard`)
  - `supabase/migrations/090_supervisor_dashboard_action_url.sql`: Updates supervisor breakdown alert `actionUrl` to `/operations?tab=logs`
  - `supabase/migrations/091_dashboard_action_urls.sql`: Hardens action URLs across all roles
  - `supabase/migrations/092_fix_active_machines_dashboard_kpis.sql`: Fixes active machines fleet metric in `get_super_admin_dashboard` and `get_manager_dashboard` (checks `health_status = 'active' OR status = 'active'` while excluding inactive)
  - `supabase/migrations/093_operator_dashboard_submitted_alert.sql`: Emits `entry-submitted` success alert when operator has submitted their shift log for today.
  - `supabase/migrations/285_dashboard_live_analytics_rpcs.sql` & `supabase/migrations/287_dashboard_timeframe_filters_all_roles.sql`: Live analytics primitives and multi-timeframe slices (`1d`, `week`, `month`, `year`) across all 6 role RPCs.
  - `supabase/migrations/288_dashboard_operator_analytics.sql` through `supabase/migrations/293_dashboard_super_admin_analytics.sql`: Dedicated role-responsibility analytics helpers (`REVOKE ALL FROM PUBLIC, anon, authenticated`) and enriched RPC payloads (`shiftMix`/`pending7d` for Operator; `fleetStatus`/`topOperators`/`agedPending` for Supervisor; `documentVerification`/`payrollStatus`/`hiringPipeline` for HR; `meterAgeHistogram`/`highWearMachines`/timeframe breakdowns for Manager; `approvalsBreakdown` for Admin; `auditSeverity`/`approvalsBreakdown`/governance rates for Super Admin).
  - `supabase/migrations/309_dashboard_all_clients_running_hours.sql`: Removes the `WHERE rn <= 6` limit on `top_clients_by_tf` across `get_super_admin_dashboard()`, `get_admin_dashboard()`, and `get_manager_dashboard()` so all active clients return across all 4 timeframes (`1d`, `week`, `month`, `year`).
- **Mobile Parity**: `apps/mobile/app/(app)/dashboard.tsx` with role-matched `AnalyticsGrid` + `AnalyticsCard` suites (`OperatorDashboardCard`, `SupervisorDashboardCard`, `HRDashboardCard`, `ManagerDashboardCard`, `AdminDashboardCard`, `SuperAdminDashboardCard`, plus `SalesMarketingDashboardCard`), `176px` chart skeletons (`DashboardSkeleton`), responsive container (`maxWidth: 960`), dual-line `DailyTrendAreaChart` crosshair/active dots + line-anchored floating tooltip (`GestureDetector` pan-scrub/tap + Web hover), bounded vertical-scrolling `HorizontalRankBarChart` inside `<ScrollArea maxHeight={184} visibility="always" nestedScrollEnabled bounces={false}>` (`ANIMATED_ROW_LIMIT = 8`, `hitSlopToMin48={false}` on `>=44px` rows, pinned bottom baseline hairline on overflow, `scrollTo({ y: 0 })` reset on timeframe switch, `"Clients by Running Hours"` title parity), and comprehensive role-aware 3-dot header menu (`MobileHeader`).

