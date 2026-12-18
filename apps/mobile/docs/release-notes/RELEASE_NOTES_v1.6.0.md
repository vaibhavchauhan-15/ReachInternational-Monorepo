# Reach International Mobile — Release Notes v1.6.0

**Release Target**: Google Play Store (Production & Internal Testing), App Store & In-App Release Hub  
**Package Name**: `com.reachinternational.app`  
**Version**: `1.6.0`  
**Version Code**: `30` (`android/app/build.gradle`, managed remotely via EAS `appVersionSource: remote` / `autoIncrement: true`)  
**Runtime Version**: `1.6.0` (EAS bare workflow synchronized string literal)  
**Target SDK**: Android API 36 (Android 15 / 16 compliant)  
**Minimum SDK**: Android API 24 (Android 7.0+)  
**Architecture**: React Native 0.88.2 / Expo SDK 58 (`~58.1.2`), New Architecture enabled, Hermes AOT engine

---

## 1. Google Play Store Release Notes (`en-US`, Strict <= 500 Characters)

Copy directly from [`apps/mobile/store-assets/release-notes-en-US.txt`](../../store-assets/release-notes-en-US.txt):

```text
What's New in Reach Ops v1.6.0:
• Live Analytics: Role dashboards with interactive 1D, Week, Month & Year charts plus a streamlined operator shift view.
• New Modules: Audit Trail, Hiring & Applications, Quote Requests (RFQ), and Equipment Catalogue on mobile.
• Speed & Polish: Instant navigation, collapsible scroll bars, smooth theme transitions, & direct push alert routing.
• Security & Uploads: KeyStore-encrypted drafts, clean sign-out wipe, & improved document/resume uploads.
```

*(483 / 500 characters allowed by Google Play Console).*

---

## 2. In-App Release Notes ("What's New in Reach Ops v1.6.0")

*Displayed automatically on first launch of `v1.6.0` via `WhatsNewSheet` and accessible anytime under `Settings` → `About App` → `What's New` (`/settings/about/whats-new`).*

### Highlights:
1. **Live Role Dashboards & Charts** (`feature` | `gauge`) — Interactive native charts across `1D`, `Week`, `Month`, and `Year` timeframes with tap-to-inspect readouts, animated counters, and a streamlined `Today's Assigned Shifts` card for operators.
2. **Audit Trail, Hiring, RFQ & Catalogue** (`feature` | `briefcase` | role-scoped) — Dedicated mobile workflows for operational audit logs (`/audit`), job postings & candidate applications (`/hiring`), quote requests (`/admin/sales/rfq`), and equipment catalogue enquiries (`/marketing/equipment`).
3. **Operations & Shift Roster Upgrades** (`improvement` | `calendar`) — Interactive 6-metric Today Shift Monitor KPI strip, 2×2 client operating model support, machine-swap shift editing with overlap guards, and clearer short shift validation messages.
4. **Instant Navigation & Smooth Motion** (`performance` | `zap`) — UI-thread tab switching (`FastAppNavigator`), pre-warmed `MobileMenuOverlay`, scroll-collapsible header & bottom navigation bar, unified `FilterSidebar`, circular dark/light theme transitions, and tuned tactile haptics.
5. **Push Alerts & Cold-Start Routing** (`fix` | `bell`) — Tapping a notification when Reach Ops is closed routes directly to the target view (`getLastNotificationResponseAsync`), backed by Firebase FCM wiring, live badge counts, and token refresh listeners.
6. **Reliable Document & Resume Uploads** (`fix` | `file-text`) — Raised staging/storage ceilings to 3 MiB (Migration `296`), enforced thumbnail verification, fixed hiring resume downloads (`career_resumes`), and registered `My Documents` routing.
7. **KeyStore Drafts & Zero-PII Logout** (`security` | `lock`) — Aadhaar, Driving Licence, bank account/IFSC, and contact fields in registration drafts are sealed in Android KeyStore / iOS Keychain, with zero-PII offline caches and full TanStack Query + offline queue purge on sign-out.
8. **Expo SDK 58 & Auth Hardening** (`improvement` | `cpu`) — Aligned React Native `0.88.2` & Expo SDK 58 packages, enabled Android OTA updates (`ON_LOAD`), scrubbed Sentry PII, and tightened password recovery redirects and role-safe deep links.

---

## 3. Store & Native Build Readiness Notes

- **Icons & Splash**: 1024×1024 (`assets/icon.png`) and 512×512 (`store-assets/app-icon-512x512.png`) RGB icons flattened without alpha transparency.
- **iOS & Universal Links**: Configured `NSCameraUsageDescription`, `NSPhotoLibraryUsageDescription`, `associatedDomains`, and explicit AASA `Content-Type: application/json; charset=utf-8` on Web (`apps/web/next.config.ts`).
- **EAS & Firebase**: `GOOGLE_SERVICES_JSON` file secret wired across `production`, `preview`, and `development` profiles; Android `build.gradle` sets `versionCode 30`, `versionName "1.6.0"`, and `strings.xml` sets `expo_runtime_version` to `1.6.0`.
