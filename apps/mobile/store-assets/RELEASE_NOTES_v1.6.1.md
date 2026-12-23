# Reach Ops v1.6.1 (Build 31) — Detailed Release Notes

- **Version**: `1.6.1`
- **Android versionCode**: `31`
- **Runtime Version**: `1.6.1`
- **Release Date**: `2026-12-18`
- **Platforms**: Android (Google Play AAB) & iOS (App Store IPA ready)

---

## 1. Google Play Store Short Note (`en-US`, Strict <= 80 Chars)

Paste directly into Play Console **Short description** (from [listing-details.json](./listing-details.json)):

```text
Manage industrial machine fleets, daily HMR logs, shifts & field maintenance.
```

*(77 / 80 characters)*

---

## 2. Google Play Store What's New (`en-US`, Strict <= 500 Chars)

Paste directly into Play Console **Release notes** (from [release-notes-en-US.txt](./release-notes-en-US.txt)):

```text
What's New in Reach Ops v1.6.1:
• Smoother Navigation: Crisp directional transitions across Operations, Machine Details, Audits, Logs & Notifications.
• Expanded Client Chart: Scrollable Clients by Running Hours chart now surfaces every active client on dashboards.
• Android Polish & Fixes: Refined segmented toggles and time inputs, plus stability fixes to prevent screen freezes.
• Faster Updates & Privacy: Enabled Android OTA patch delivery and removed unused microphone permission.
```

*(487 / 500 characters)*

---

## 3. Detailed Changelog (Since v1.6.0 / Build 30)

### UI, Motion & Dashboard Improvements
- **UI-Thread Directional Tab Transitions (`MotionTabStage`)**: Smooth Reanimated shared-axis slide-and-fade transitions across Operations, Machine Details, Audit Trail, Running Logs, Notifications, and Operator History tabs, aligned with `TAB_PILL_SPRING` and OS Reduce Motion settings.
- **Full-Fleet Clients by Running Hours Chart**: Enhanced `HorizontalRankBarChart` inside `SuperAdminDashboardCard`, `AdminDashboardCard`, `ManagerDashboardCard`, and `SupervisorDashboardCard` to support scrolling across all active fleet clients rather than clipping top entries.
- **Refined Controls**: Fixed `ToggleSwitch` Android `elevation` z-ordering overlap and polished `TimeInput` & collapsible `ScrollArea` ergonomics.

### Stability & Play Store Readiness Hardening
- **Render Depth Fix**: Resolved `Maximum update depth exceeded` edge cases when toggling segmented filters / tabs.
- **Native Android OTA Enablement**: Enabled `expo-updates` in bare `AndroidManifest.xml` (`ENABLED="true"`, `EXPO_UPDATES_CHECK_ON_LAUNCH="ALWAYS"`, `EXPO_UPDATE_URL="https://u.expo.dev/40432ac1-55a2-4bfa-985e-a51562398743"`, `expo_runtime_version="1.6.1"`).
- **Unused Permission Removal**: Added `microphonePermission: false` to `expo-image-picker` and stripped `android.permission.RECORD_AUDIO` across `app.json`, `app.config.js`, and `AndroidManifest.xml`.
- **Store Docs, App Links & Web Promotion Sync**: Switched Android `intentFilters`, iOS `associatedDomains`, WebView trusted domains, in-app website URLs, and Play Store metadata (`listing-details.json`, `PLAY_STORE_DATA_SAFETY.md`, `PLAY_STORE_SUBMISSION_CHECKLIST.md`) exclusively to `https://dashboard-reachinternational.vercel.app`, removing unverified `reachinternational.co.in` / `www.reachinternational.co.in` deep links from the native app; aligned `apps/web/lib/app-promotion/config.ts` (`ANDROID_APP_INFO.version: "1.6.1"`).
