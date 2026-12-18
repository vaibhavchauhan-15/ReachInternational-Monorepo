# Test Evidence, Verification & Reporting Standards

> **STANDARDIZED TEST EVIDENCE AND REPORTING SCHEMA FOR ALL AI TASKS**  
> *Every AI task completion MUST conclude with an explicit, structured Test Execution Report. Fabricating test outcomes or claiming a check passed without running it is strictly prohibited.*

---

## 1. Purpose

The purpose of ReachInternational's Test Evidence & Reporting standards is to provide **transparent, verifiable proof of testing for every software modification**. This allows developers, architects, and peer agents to instantly verify that the required quality gates were satisfied.

---

## 2. Applicable Applications & Packages

This reporting standard applies to **EVERY AI AGENT TASK** across all packages and applications in the ReachInternational monorepo.

---

## 3. Standardized Status Taxonomy

AI agents MUST use exclusively these five standardized statuses:

| Status Code | Meaning | Required Justification |
|---|---|---|
| **PASS** | The test command was executed and completed with exit code `0`. | Terminal output summary or count of passed tests. |
| **FAIL** | The test command was executed and encountered errors or assertion failures. | Error message snippet and plan for resolution. |
| **BLOCKED** | The test could not run due to missing credentials, network block, or external failure. | Detailed description of the blocking dependency. |
| **NOT RUN** | The test was intentionally not executed for this specific task. | Explicit technical rationale explaining why it was deferred. |
| **NOT APPLICABLE** | The test category is wholly irrelevant to the modified files. | Explanation of why the file changes have zero impact on this domain. |

> [!CAUTION]
> **PROHIBITION OF FABRICATED RESULTS**: Never declare a test as `PASS` unless the terminal command actually ran and exited with code `0`. Reporting an untested mobile platform (such as claiming iOS passed when only Android was run) is considered a critical engineering violation.

---

## 4. Mandatory Test Report Template

Every AI task response involving code changes MUST conclude with this standardized markdown report block:

```markdown
### Final QA Report
- **Changes Implemented**: `[summary & modified files]`
- **Affected Packages**: `[apps/web, apps/mobile, packages/..., supabase]`
- **Execution Level**: `[Level 1 (pnpm qa:l1) | Level 2 (pnpm qa:l2) | Level 3 (pnpm qa:l3)]`

#### Tests Executed & Results
| Domain | Command Executed | Status | Evidence / Summary |
|---|---|---|---|
| Secret Hygiene | `pnpm qa:secrets` | PASS | 0 leaked secrets or boundary violations |
| Static Types | `pnpm typecheck` | PASS | 0 errors across 7 workspace projects |
| Code Quality | `pnpm lint` | PASS | 0 errors |
| Unit & Regression | `pnpm test` | PASS | X/X suites passed |
| Web E2E / A11y / Sec | `pnpm qa:e2e` | PASS | Playwright + axe-core + security headers |
| Mobile Verifier | `node apps/mobile/test/run-tests.mjs` | PASS | 377+/377+ scenarios passed |
| Mobile E2E (Maestro) | `pnpm qa:maestro` | PASS / BLOCKED | Static YAML + device run or honest BLOCKED reason |
| Database & RLS | `pnpm qa:pgtap` & `node supabase/verify_seed.mjs` | PASS | 24/24 pgTAP + seed integrity |
| Performance (LHCI) | `pnpm qa:lighthouse` | PASS / NOT RUN | Core Web Vitals & scores |
| OWASP ZAP | `pnpm qa:zap` | PASS / BLOCKED | Baseline security scan |

#### 5-Stage UI/UX, Accessibility & UX Audit Summary
| Stage | Scope | Status | Evidence / Summary |
|---|---|---|---|
| Stage 1: Code-Level | Types, lint, typography/haptic guards, unit/bundle checks | `PASS / FAIL / NOT APPLICABLE` | `[e.g., typecheck 7/7, lint 0 errors, check-typography 0]` |
| Stage 2: Browser Automation | Interactive Web flows (Desktop/Tablet/Mobile × Light/Dark) | `PASS / FAIL / NOT APPLICABLE` | `[routes, clicks/forms/filters tested, 0 overflow/5xx]` |
| Stage 3: Visual Audit | Screenshot inspection & DESIGN.md Geist check (`qa:visual` on release) | `PASS / FAIL / BLOCKED / NOT APPLICABLE` | `[screenshots path / pixel diff status]` |
| Stage 4: Real Mobile / Android | Phone + Tablet layouts, Maestro YAML & live Android emulator/device | `PASS / FAIL / BLOCKED / NOT APPLICABLE` | `[Android Phone/Tablet + adb/Maestro status; iOS separate]` |
| Stage 5: A11y & UX Audit | `axe-core`, keyboard/focus-trap, 44px touch, UX states, LHCI (public/release) | `PASS / FAIL / NOT APPLICABLE` | `[0 critical/serious axe, keyboard/states verified, LHCI]` |

#### Desktop / Tablet / Mobile & Theme Verification
- **Web App (`apps/web`)**: `[Desktop (1366/1440/1920) | Tablet (768/1024) | Mobile (320/375/430) × Light & Dark | Browsers: Chromium / Firefox / WebKit]`
- **Android (`apps/mobile`)**: `[Phone (<=640px) & Tablet (641-1023px) | Node verifier / Expo export / Maestro Android emulator]`
- **iOS (`apps/mobile`)**: `[Node verifier / Expo export | Physical/Simulator: NOT RUN - No macOS device available]`

#### Security, Performance & Reports
- **Environment**: Development Project (`vlmxciuogczumumrwyot`) — Production untouched.
- **Security Findings**: `[Summary of RLS, RBAC, headers, secret scan, pnpm audit]`
- **Performance Findings**: `[Summary of Core Web Vitals, bundle sizes, query latency]`
- **Reports & Screenshots**: `[reports/qa-report-latest.md, apps/web/playwright-report/]`
- **Failed / Unexecuted Tests & Reasons**: `[Explicit list with BLOCKED / NOT RUN reasons]`
- **Remaining Risks & Recommended Fixes**: `[None | Explicit risks & next actions]`
```

---

## 5. Required Reporting Approach

1. **Capture Raw Terminal Output**: When running test commands in the shell, inspect the exit code and summary lines (e.g. `tests 15, pass 15, fail 0`).
2. **Translate to Evidence**: Copy exact quantitative metrics into the evidence column of the report.
3. **Explicitly Justify Non-Execution**: If a test category was not run (e.g. Web E2E on a mobile-only bug fix), mark it as `NOT APPLICABLE` with the specific reason.
4. **Disclose Remaining Risks**: If an edge case or environment constraint prevents full verification, transparently state the remaining risk so human reviewers can take appropriate action.

---

## 6. Success Criteria

1. The test report is present in the task completion output.
2. Every status is accurate and supported by actual command execution.
3. Zero untruthful or fabricated test claims.
