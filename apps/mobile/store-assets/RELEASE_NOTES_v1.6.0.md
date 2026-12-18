# Reach Ops v1.6.0 (Build 30) — Detailed Release Notes

- **Version**: `1.6.0`
- **Android versionCode**: `30`
- **Runtime Version**: `1.6.0`
- **Release Date**: `2026-12-11`
- **Platforms**: Android (Google Play AAB) & iOS (App Store IPA ready)

---

## 1. Google Play Store (`en-US`, Strict <= 500 Chars)

Paste directly from [release-notes-en-US.txt](./release-notes-en-US.txt):

```text
What's New in Reach Ops v1.6.0:
• Live Analytics: Role dashboards with interactive 1D, Week, Month & Year charts plus a streamlined operator shift view.
• New Modules: Audit Trail, Hiring & Applications, Quote Requests (RFQ), and Equipment Catalogue on mobile.
• Speed & Polish: Instant navigation, collapsible scroll bars, smooth theme transitions, & direct push alert routing.
• Security & Uploads: KeyStore-encrypted drafts, clean sign-out wipe, & improved document/resume uploads.
```

---

## 2. Detailed Production Changelog (In-App What's New & Engineering Record)

### Feature & UX Additions (Since v1.5.0)
- **Live Role Dashboard Analytics**: Native SVG interactive charts (`DailyTrendAreaChart`, `ShiftOutcomesBarChart`, `DistributionHistogramChart`, `HorizontalRankBarChart`, `CompositionDonutChart`, `CoverageRadialGauge`) with `1D`, `Week`, `Month`, and `Year` timeframe dropdowns, `0 → actual` animations, tap-to-inspect readouts, and streamlined `Today's Assigned Shifts` card for operators.
- **New Mobile Operational Modules**: Added Audit Trail (`/audit`, `/audit/[id]`), Hiring & Careers (`/hiring`, `/hiring/jobs/*`, `/hiring/applications`), Quote Requests / RFQ (`/rfq`, `/admin/sales/rfq/*`), and Equipment Catalogue & Enquiries (`/marketing`, `/marketing/equipment/*`).
- **Operations & Client Upgrades**: Interactive 6-metric Today Shift Monitor KPI strip, 2×2 client operating model matrix, single-client operator enforcement, admin/supervisor machine-swap shift editing with overlap protection, and clearer short shift validation messages.
- **UI-Thread Navigation & Material 3 Motion**: Replaced JS Tabs with UI-thread `FastAppNavigator`, added pre-warmed `MobileMenuOverlay`, scroll-collapsible header & bottom navigation bar, unified `FilterSidebar`, circular dark/light theme transitions, and tuned 8-family tactile haptics.

### Security & Privacy Hardening
- **Hardware-Encrypted Signup Drafts**: Sensitive statutory and contact fields (`bankAccountNumber`, `bankIfscCode`, `aadhaarNumber`, `licenseNumber`, `email`, `phone`, `street`) are partitioned out of plaintext `AsyncStorage` into hardware-backed `expo-secure-store` (Android KeyStore / iOS Keychain) and automatically scrubbed from any pre-upgrade legacy drafts.
- **Zero-PII Offline Cache & Sign-Out Isolation**:
  - Removed sensitive employee fields (`aadhaar_number`, `license_number`, `monthly_salary`, `phone`, `street`) from persistent `AsyncStorage` profile hints (`@reach_cached_profile_v1_*`), keeping full records strictly in React runtime memory.
  - Added `'user_detail'`, `'users'`, `'approvals'`, `'hiring'`, `'rfq'`, `'profile'`, and `'mobile-my-documents'` to `isSensitiveQuery` deny-lists plus `meta: { sensitive: true }` tags so employee PII and salary/KYC payloads never write to `@reach:react_query_cache_v1`.
  - Fixed stale `user?.id` closure inside `onAuthStateChange` logout handling using `currentUserIdRef`, and enforced complete `queryClient.clear()`, `clearPersistedCache()`, and `offlineQueueManager.clearQueue()` purge on sign-out.
- **Password Recovery Integrity**: Fixed `(auth)/forgot-password.tsx` and `settings/account/forgot-password.tsx` so 4xx server rejections (pending/inactive/rate-limited accounts) are never bypassed, and Supabase recovery fallbacks always pass `redirectTo: getResetPasswordRedirectUrl()`.
- **Telemetry & Deep-Link Hardening**: Added Sentry `sendDefaultPii: false`, `beforeSend`, and `beforeBreadcrumb` scrubbers for tokens/cookies/PII; expanded `sanitizeDeepLinkRoute` with path-traversal rejection, query-preserving path matching, `/profile/documents`, `/notifications`, `/hr`, and `/users/[id]` role enforcement.
- **Universal Links Header Compliance**: Configured explicit `Content-Type: application/json; charset=utf-8` on `/.well-known/apple-app-site-association` in `apps/web/next.config.ts`.

### Functional Bugs Fixed
- **Cold-Start Notification Routing & Firebase FCM**: Added `Notifications.getLastNotificationResponseAsync()` handling with identifier deduplication in `registerPush.ts`, `setupPushTokenRefreshListener()`, `clearAppBadge()`, Android `channelId` trigger routing, and `GOOGLE_SERVICES_JSON` EAS wiring.
- **In-App Release Notes Reliability**: Fixed `WhatsNewController` modal teardown and navigation timing, `WhatsNewSheet` compact-screen layout shrinking, `whatsNewService` EAS remote `versionCode` matching, and `/settings/about/whats-new` historical subtitle/build rendering.
- **Hiring Resume Signed URL Fix**: Fixed `getApplicationResumeSignedUrl()` in `useHiringData.ts` to read from `career_resumes` (matching backend/Web storage) instead of nonexistent `resumes`.
- **Document Upload & Bucket Limit Alignment**: Raised Supabase Storage limits on `doc_staging` and `user_files` to `3,145,728` bytes (3 MiB) via Migration `296` (applied to Dev & Prod), updated `DOCUMENT_ERROR_MESSAGES.IMAGE_TOO_LARGE` (`2.5 MB`), and required thumbnail upload success before finalizing document replacement in `useMobileMyDocuments.ts`.
- **Navigation & Log Hygiene**: Registered `profile/documents` in `FastAppNavigator` (`app/(app)/_layout.tsx`) and gated remaining runtime `console.log` calls in `registerPush.ts` and `useMobileSignupDocumentUploads.ts` behind `__DEV__`.

### Native Android, iOS & SDK 58 Upgrades
- **Expo SDK 58 Dependency Sync**: Aligned `expo` (`~58.1.2`), `react-native` (`0.88.2`), `react-native-screens` (`~4.31.0`), `expo-router` (`~58.0.35`), `expo-updates` (`~58.0.23`), `expo-file-system` (`~58.0.17`), `expo-notifications` (`~58.1.11`), `expo-secure-store` (`~58.0.4`), and `expo-status-bar` (`~58.0.6`).
- **App Store & Play Store Compliance**: Stripped alpha transparency from `assets/icon.png` (1024×1024 RGB) and `store-assets/app-icon-512x512.png`, added iOS Camera/Photo Library `infoPlist` descriptions, `expo-image-picker` & `expo-secure-store` plugins, and `ios.associatedDomains` in `app.json`.
- **Native Android & EAS Automation Sync**: Synchronized `build.gradle` (`versionCode 30`, `versionName "1.6.0"`), `strings.xml` (`expo_runtime_version` `1.6.0`), `SHELL_VERSION` (`1.6.0`), dynamic Sentry auto-upload toggle, optional release signing config, conditional `com.google.gms.google-services` wiring, enabled EAS OTA updates (`ON_LOAD`, `runtimeVersion 1.6.0`), aligned `.eas/workflows/deploy-android.yml` (`release/**`) vs `publish-update.yml` (`main`), and updated `listing-details.json`.
