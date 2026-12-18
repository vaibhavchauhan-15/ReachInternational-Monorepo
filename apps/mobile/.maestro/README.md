# ReachInternational Mobile Maestro E2E Suite

Native end-to-end flows for `apps/mobile` (`com.reachinternational.app`, Expo SDK 58 / React Native 0.88).

## Prerequisites

1. Install Maestro CLI: <https://docs.maestro.dev/getting-started/installing-maestro>
2. Boot an Android Emulator (Phone `<= 640dp` and/or Tablet `>= 641dp`, or connect USB device with `adb`) or iOS Simulator (macOS).
3. Install the Dev preview build (`pnpm build:mobile:apk` or `expo run:android`).
4. Export Dev test credentials (never commit credentials):
   - `MAESTRO_EMAIL` (seeded Dev account, e.g. `amit.verma@reachinternational.co.in`)
   - `MAESTRO_PASSWORD`

## Stage 4 Verification Coverage
- `01-auth-login.yaml`: Login validation, keyboard input, submit, post-auth landing
- `02-navigation-and-theme.yaml`: Tabs, drawer, settings scroll, back navigation
- `03-operations-and-sheets.yaml`: Operations list scroll, filter sheet interactions
- `04-offline-and-sync.yaml`: Airplane mode toggle, offline banner & reconnect recovery
- `05-forms-keyboard-and-modals.yaml`: Form scrolling, software keyboard avoidance (`hideKeyboard`), sheet/modal back dismissal

`pnpm qa:maestro` automatically inspects `adb shell wm size` & `wm density` to classify booted Android form factors (Phone vs. Tablet), clears & checks `adb logcat` for fatal React Native JS crashes during live runs, and reports `BLOCKED / NOT RUN` honestly when Maestro or a device is absent.

## Running

```bash
# Run via workspace QA runner (validates YAML statically if Maestro/device absent)
pnpm qa:maestro

# Direct Maestro execution
maestro test apps/mobile/.maestro -e MAESTRO_EMAIL=... -e MAESTRO_PASSWORD=...
```
