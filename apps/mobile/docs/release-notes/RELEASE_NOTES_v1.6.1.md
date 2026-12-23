# Reach International Mobile — Release Notes v1.6.1

**Release Target**: Google Play Store (Production & Internal Testing), App Store & In-App Release Hub  
**Package Name**: `com.reachinternational.app`  
**Version**: `1.6.1`  
**Version Code**: `31` (`android/app/build.gradle`, managed remotely via EAS `appVersionSource: remote` / `autoIncrement: true`)  
**Runtime Version**: `1.6.1` (EAS bare workflow synchronized string literal)  
**Target SDK**: Android API 36 (`compileSdk 37` / Android 15–16 compliant)  
**Minimum SDK**: Android API 24 (Android 7.0+)  
**Architecture**: React Native 0.88.2 / Expo SDK 58 (`~58.1.2`), New Architecture enabled, Hermes AOT engine

---

## 1. Google Play Store Short Description (`en-US`, Strict <= 80 Characters)

```text
Manage industrial machine fleets, daily HMR logs, shifts & field maintenance.
```

*(77 / 80 characters allowed by Google Play Console; synced in [`listing-details.json`](../../store-assets/listing-details.json).)*

---

## 2. Google Play Store Release Notes (`en-US`, Strict <= 500 Characters)

Copy directly from [`apps/mobile/store-assets/release-notes-en-US.txt`](../../store-assets/release-notes-en-US.txt):

```text
What's New in Reach Ops v1.6.1:
• Smoother Navigation: Crisp directional transitions across Operations, Machine Details, Audits, Logs & Notifications.
• Expanded Client Chart: Scrollable Clients by Running Hours chart now surfaces every active client on dashboards.
• Android Polish & Fixes: Refined segmented toggles and time inputs, plus stability fixes to prevent screen freezes.
• Faster Updates & Privacy: Enabled Android OTA patch delivery and removed unused microphone permission.
```

*(487 / 500 characters allowed by Google Play Console.)*

---

## 3. In-App Release Notes ("What's New in Reach Ops v1.6.1")

*Displayed automatically on first launch of `v1.6.1` via `WhatsNewSheet` and accessible anytime under `Settings` → `About App` → `What's New` (`/settings/about/whats-new`).*

### Highlights:
1. **Smooth UI-Thread Tab Motion** (`performance` | `zap`) — Added directional slide-and-fade transitions (`MotionTabStage`) across Operations, Machine Details, Audit Trail, Running Logs, Notifications, and History tabs while respecting system Reduce Motion.
2. **Full-Fleet Client Hours Chart** (`feature` | `gauge` | role-scoped) — Updated the Clients by Running Hours horizontal chart (`HorizontalRankBarChart`) across Super Admin, Admin, Manager, and Supervisor dashboards to scroll smoothly so every active client is visible.
3. **Android Controls & Stability Fixes** (`fix` | `wrench`) — Fixed `ToggleSwitch` Android elevation overlap, refined dial/keyboard `TimeInput` layout, and resolved React render-depth loops when switching filtered operational views.
4. **OTA Updates & Permission Hygiene** (`improvement` | `shield-check`) — Enabled Android EAS OTA updates against `u.expo.dev` in `AndroidManifest.xml`, stripped unused `RECORD_AUDIO` permission declarations, and aligned Play Store release metadata.

---

## 4. Store & Native Build Readiness Notes

- **OTA Wiring Fixed in Bare Android Manifest**: Set `expo.modules.updates.ENABLED="true"`, `EXPO_UPDATES_CHECK_ON_LAUNCH="ALWAYS"`, and `EXPO_UPDATE_URL="https://u.expo.dev/40432ac1-55a2-4bfa-985e-a51562398743"` in `android/app/src/main/AndroidManifest.xml`.
- **Microphone Permission Stripped**: Set `"microphonePermission": false` in `app.json` (`expo-image-picker`) and blocked `android.permission.RECORD_AUDIO` in `app.json`, `app.config.js`, and `AndroidManifest.xml` (`tools:node="remove"`).
- **Icons**: 1024×1024 (`assets/icon.png`) and 512×512 (`store-assets/app-icon-512x512.png`) RGB icons verified without alpha transparency.
- **External Store Action Items**:
  - Replace missing `store-assets/feature-graphic-1024x500.png` (removed in `17ca4ba4`) before creating the Play Store listing.
  - Ensure Privacy Policy, Account Deletion, and App Links resolve with HTTP `200`: native deep links (`intentFilters` & `associatedDomains`), WebView allowlist, in-app website links, and Play Store metadata now point exclusively to `https://dashboard-reachinternational.vercel.app` (removing unverified `reachinternational.co.in` and `www.reachinternational.co.in` domain checks from Play Console).
  - Trigger a fresh EAS production `.aab` build (`v1.6.1`, remote `versionCode` increment) and upload a Google Play Service Account key for `eas submit`.
