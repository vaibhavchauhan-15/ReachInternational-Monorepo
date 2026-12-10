# ReachInternational Mobile Maestro E2E Suite

Native end-to-end flows for `apps/mobile` (`com.reachinternational.app`, Expo SDK 58 / React Native 0.88).

## Prerequisites

1. Install Maestro CLI: <https://docs.maestro.dev/getting-started/installing-maestro>
2. Boot an Android Emulator (or connect USB device with `adb`) or iOS Simulator (macOS).
3. Install the Dev preview build (`pnpm build:mobile:apk` or `expo run:android`).
4. Export Dev test credentials (never commit credentials):
   - `MAESTRO_EMAIL` (seeded Dev account, e.g. `amit.verma@reachinternational.co.in`)
   - `MAESTRO_PASSWORD`

## Running

```bash
# Run via workspace QA runner (validates YAML statically if Maestro/device absent)
pnpm qa:maestro

# Direct Maestro execution
maestro test apps/mobile/.maestro -e MAESTRO_EMAIL=... -e MAESTRO_PASSWORD=...
```
