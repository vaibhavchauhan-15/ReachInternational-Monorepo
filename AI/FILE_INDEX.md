# File Index — ReachInternational

This index maps features directly to exact file paths. AI agents must use this to read ONLY the relevant files for a given task.

## 1. Authentication, Users & Profile
- Pages: `app/login/page.tsx`, `app/signup/page.tsx`, `app/forgot-password/page.tsx`, `app/(app)/profile/page.tsx`, `app/(app)/profile/edit/page.tsx`, `app/(app)/settings/{page,account/*,notification/page,preference/*,aboutapp/*}.tsx`
- Server Actions: `app/actions/auth.ts`, `app/actions/users.ts`, `app/actions/profile.ts`, `app/actions/notifications.ts`
- Client Management: `components/users/*` (User table, role assign modals)
- Profile & Settings Components: `components/profile/{ProfileEditForm,EditProfileModal,ProfileEditButton}.tsx`, `components/settings/{SettingsShell,SettingsSectionHeader,SettingsNavCard,SettingsToggleCard,SettingsClient,AccountSettingsClient,ChangePasswordClient,AccountForgotPasswordClient,ChangeEmailClient,NotificationSettingsClient,PreferencesSettingsClient,FontSizeSettingsClient,AboutSettingsClient,WhatsNewSettingsClient,AboutUsSettingsClient,AppInfoSettingsClient,CookiesSettingsClient,SupportSettingsClient}.tsx`, `lib/preferences/{storage,store}.ts`, `lib/settings/{load-settings-page,release-notes}.ts`
- Mobile Profile: `apps/mobile/app/(app)/profile/index.tsx`, `apps/mobile/app/(app)/profile/edit.tsx`, `apps/mobile/components/profile/ProfileEditForm.tsx`
- Supabase Clients: `lib/supabase/server.ts`, `lib/supabase/browser.ts`, `lib/supabase/admin.ts`
- Data Access: `lib/dal.ts`

## 2. Dashboard & Analytics (6-Role Architecture)
- Pages: `app/(app)/dashboard/page.tsx`, `app/(app)/dashboard/loading.tsx`, `app/(app)/dashboard/error.tsx`
- Types: `packages/types/src/dashboard.ts`
- Web DAL: `apps/web/lib/data/dashboard/index.ts`, `apps/web/lib/data/dashboard/*.ts`
- Shared Components: `components/dashboard/shared/*.tsx` (`DashboardShell`, `DashboardHeader`, `KPIGrid`, `KPICard`, `StatusCard`, `PrimaryAction`, `AlertWidget`, `ActivityWidget`, `DashboardSkeleton`, `WidgetSkeleton`, `ErrorState`)
- Role Compositions: `components/dashboard/*/*DashboardView.tsx` (`super-admin`, `admin`, `manager`, `supervisor`, `hr`, `operator`)
- Mobile Views: `apps/mobile/app/(app)/dashboard.tsx`, `apps/mobile/components/navigation/MobileBottomNav.tsx`
- RPC Migration: `supabase/migrations/088_dashboard_read_model_rpcs.sql` (`get_super_admin_dashboard`, `get_admin_dashboard`, `get_manager_dashboard`, `get_supervisor_dashboard`, `get_hr_dashboard`, `get_operator_dashboard`)

## 3. Machines & Inventory
- Pages: `app/(app)/machines/page.tsx`, `app/(app)/machines/[id]/page.tsx`
- Components: `components/machines/MachineListClient.tsx`, `components/machines/MachineModal.tsx`, `components/machines/MachineRow.tsx`
- Server Actions: `app/actions/machines.ts`
- Queries: `lib/queries/machines.ts`

## 4. Machine Services & Maintenance Logs
- Pages: `app/(app)/services/page.tsx`
- Components: `components/services/ServicesClient.tsx`
- Server Actions: `app/actions/services.ts`
- Queries: `lib/queries/services.ts`

## 5. Notifications Engine
- Pages: `app/(app)/notifications/page.tsx`
- Components: `components/notifications/NotificationListClient.tsx`, `components/notifications/NotificationPreviewModal.tsx`, `components/notifications/NotificationRow.tsx`
- Server Actions: `app/actions/notifications.ts`, `app/actions/send-reminders.ts`, `app/actions/manual-reminder.ts`
- Core Dispatchers: `lib/notifications/email-templates.ts`, `lib/notifications/sms.ts`, `lib/notifications/whatsapp.ts`, `lib/notifications/templates.ts`, `lib/notifications/index.ts`
- API Routes: `app/api/notify/dispatch/route.ts`, `app/api/notify/receipts/route.ts`, `app/api/notify/test-send/route.ts`

## 6. Shared Layout & Design System
- Design Tokens & Rules: Root `DESIGN.md` (Vercel Geist Design System), `AI/RULES/DESIGN-SYSTEM.md`, `.agents/rules/web_mobile_ui_consistency.md`
- Shared Packages: `@reachinternational/design-tokens`
- Navigation: `components/navigation/BottomNav.tsx`, `components/layout/PublicNavbar.tsx`, `components/layout/Navbar.tsx`, `components/layout/AppSidebar.tsx`
- UI Design System (`components/ui/`):
  - `EnterpriseTable.tsx`, `Table.tsx`
  - `MetricCard.tsx`, `Card.tsx`, `Badge.tsx`, `Button.tsx`, `Input.tsx`
  - `Modal.tsx`, `ConfirmationDialog.tsx`, `CommandPalette.tsx`
  - `Motion.tsx`, `Skeleton.tsx`, `Spinner.tsx`, `Toast.tsx`, `Tooltip.tsx`, `SearchableSelect.tsx`, `Select.tsx`, `CustomTimePicker.tsx`, `EmptyState.tsx`, `PageHeader.tsx`

## 7. Global Utilities & Types
- Types: `lib/types/database.ts`
- System Utils: `lib/utils.ts`, `lib/audit.ts`, `lib/cache.ts`, `lib/redis.ts`
- Styles: `app/globals.css`, `postcss.config.mjs`, `postcss-font-scale.cjs`

## 8. Architecture & AI Agent Rules
- Mandatory Task Workflow & Coding Rules: `.agents/rules/agent_workflow_rules.md`
- Authoritative System Architecture: Root `ARCHITECTURE.md`
- Authoritative Architecture Rules: `AI/RULES/ARCHITECTURE.md`
- Core AI Memory & Protocol: `AGENTS.md`, `AI/PROJECT_MEMORY.md`, `AI/STATE.md`, `AI/CURRENT_TASK.md`
- Design Tokens & Responsive UI Rules: `DESIGN.md`, `AI/RULES/DESIGN-SYSTEM.md`, `AI/RULES/UI-UX.md`, `.agents/rules/web_mobile_ui_consistency.md`
- Authoritative Performance & Optimization Rules: `AI/RULES/PERFORMANCE.md`, `AI/PERFORMANCE_RULES.md`
- Authoritative Security Engineering Rules: `AI/RULES/SECURITY.md`, `AI/SECURITY_RULES.md`
- Authoritative Authentication & Authorization Rules: `AI/RULES/AUTHENTICATION-AUTHORIZATION.md`
- Authoritative Data Protection & Privacy Rules: `AI/RULES/DATA-PROTECTION-PRIVACY.md`
- Authoritative Validation, Error Handling & Resilience Rules: `AI/RULES/VALIDATION-ERROR-RESILIENCE.md`
- Authoritative Testing & Quality Assurance Rules: `AI/RULES/TESTING-QA.md`
- Authoritative SEO, Metadata & Discoverability Rules: `AI/RULES/SEO-METADATA-DISCOVERABILITY.md`
- Authoritative Observability, Monitoring & Logging Rules: `AI/RULES/OBSERVABILITY-MONITORING-LOGGING.md`
- Authoritative Deployment, DevOps & Release Rules: `AI/RULES/DEPLOYMENT-DEVOPS-RELEASE.md`
- Authoritative Web & Mobile Parity Rules: `AI/RULES/WEB-MOBILE-PARITY.md`, `.agents/rules/web_mobile_parity.md`
- Authoritative Native Backend Architecture Rules: `.agents/rules/native_backend_architecture.md`
- Authoritative Parity Agent Skill: `.agents/skills/web-mobile-parity/SKILL.md`
- Authoritative Native Backend Architecture Skill: `.agents/skills/native-backend-architecture/SKILL.md`
- External UI, MCP & Geist Theme Normalization Rules: `.agents/rules/external_ui_component_theming.md`
- "Find the selected" Component Discovery & Reuse Rule/Skill: `.agents/rules/find_the_selected_component_workflow.md`, `.agents/skills/find-the-selected/SKILL.md`
- HeroUI v3 Web Component Skill: `.agents/skills/heroui-react/SKILL.md`
- Cross-Platform Responsive UI Rules: `.agents/rules/responsive_cross_platform_design.md`
- Web & Mobile UI Consistency Rules: `.agents/rules/web_mobile_ui_consistency.md`
- Global Responsive Design Rules: `.agents/rules/global_responsive_design.md`
- Mandatory Rules Enforcement: `.agents/rules/mandatory_rules_reading_and_enforcement.md`
- 5-Stage Post-Change UI/UX, Accessibility & UX Audit Rule: `.agents/rules/post_change_5_stage_ui_qa.md`, `scripts/qa-ui-5stage.mjs`
- InstaBox Server Management Rules: `.agents/rules/instabox_server_management.md`

## 9. Client Directory & CRM
- Web Pages: `apps/web/app/(app)/clients/page.tsx`, `apps/web/app/(app)/clients/loading.tsx`
- Web Components: `apps/web/components/clients/*` (`ClientsCoordinatorClient.tsx`, `ClientsHeader.tsx`, `MobileClientCard.tsx`, `ClientsTable.tsx`, `ClientModal.tsx`)
- Web Server Actions & DAL: `apps/web/app/actions/clients.ts`, `apps/web/lib/data/clients/*`
- Mobile Pages & Components: `apps/mobile/app/(app)/clients.tsx`, `apps/mobile/components/clients/MobileClientCard.tsx`

## 10. Android App Promotion & Download Landing (`apps/web`)
- Config, Device Detection, Frequency & Analytics: `apps/web/lib/app-promotion/{config,device,frequency,analytics}.ts`, `apps/web/lib/app-promotion/app-promotion.test.ts`
- Components & Global Mount: `apps/web/components/app-promotion/{AndroidAppBanner,DownloadAppLanding}.tsx`, `apps/web/app/layout.tsx`
- Public Landing Route & Assets: `apps/web/app/(marketing)/download-app/page.tsx`, `apps/web/public/images/mobile-app/{app-icon,screen-operations,screen-dashboard,screen-machines,screen-running-logs,screen-attendance}.png`
- E2E Verification: `apps/web/e2e/09-android-app-promo.spec.ts`


