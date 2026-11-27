/**
 * Deterministic Generator for docs/haptics/HAPTIC-MATRIX.md
 * Reads canonical definitions from packages/design-tokens/src/haptics.ts
 * and generates a clean, authoritative Markdown table.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

// Import canonical matrix from design-tokens
import { CANONICAL_HAPTIC_MATRIX } from '../packages/design-tokens/src/haptics.ts';

const outputPath = path.join(ROOT, 'docs', 'haptics', 'HAPTIC-MATRIX.md');

let md = `# Canonical Haptic Matrix (Web & Native Mobile)

> **Single Source of Truth generated directly from \`packages/design-tokens/src/haptics.ts\`.**  
> *Do not manually edit this file. Run \`node scripts/generate-haptic-matrix.mjs\` to regenerate.*

---

## 1. Architectural Principles & Invariants

1. **One Haptic Per User Gesture**:
   - A user gesture ends in either a physical transition or an outcome.
   - **Silent Press-Down for Outcome Gestures**: Any control leading to an outcome (such as a save, approve, or submit button) has a **SILENT** press-down. The outcome haptic (\`confirm\` / \`reject\`) fires on **COMMIT**, never on touch-down.
   - **Press-Down Ticks**: Exclusively reserved for controls with NO later outcome (\`select\`, \`toggle\`, \`nav\`).
2. **Structural Ownership**:
   - **Primitives** (\`components/ui/touch/Pressable.tsx\`) exclusively own press-down kinds (\`tap\`, \`select\`, \`toggleOn\`, \`toggleOff\`).
   - **Handlers** exclusively own recognition (\`longPress\`, \`dragStart\`, \`dragEnd\`, \`threshold\`) and outcome (\`confirm\`, \`reject\`, \`warning\`) kinds.
3. **Three-Tier Moment Vocabulary**:
   - \`touch-down\`: Fired on immediate pointer contact (primitives only).
   - \`recognition\`: Fired when a timer elapses (\`longPress\`) or physical displacement crosses a threshold (\`threshold\`, \`dragStart\`, \`dragEnd\`).
   - \`commit\`: Fired on server response or local state save confirmation.
4. **Tiered Rate Limiter & Deduplication**:
   - **Outcome Tier** (\`confirm\`, \`reject\`, \`warning\`) completely bypasses the 60ms global floor.
   - **Micro Tier** is rate-limited to 60ms global floor and 120ms same-kind dedupe.
5. **Platform Realities**:
   - **iOS**: Uses \`UIFeedbackGenerator\` (\`UIImpactFeedbackGenerator\`, \`UISelectionFeedbackGenerator\`, \`UINotificationFeedbackGenerator\`). Most iPads lack a Taptic Engine and evaluate to silent no-op (N/A).
   - **Android**: Calls \`HapticFeedbackConstants\` via \`ReachHapticsModule.kt\` (respects system "touch feedback" setting). Includes backwards-compatible API level fallbacks.
   - **Web**: Uses W3C Vibration API on supported mobile browsers (requires prior user activation). Silent on iOS Safari and desktop browsers.

---

## 2. Canonical Matrix Table

| Semantic Kind | Moment | Tier | Owner | Press-Down Silent | iOS Generator & Style | Android Constant (API Level & Fallback) | Web Vibration (ms) |
| :--- | :---: | :---: | :---: | :---: | :--- | :--- | :---: |
`;

for (const [kind, entry] of Object.entries(CANONICAL_HAPTIC_MATRIX)) {
  const androidStr = `\`${entry.android.constantName}\` (API ${entry.android.minApiLevel}${entry.android.fallbackConstantName !== entry.android.constantName ? ` -> fallback \`${entry.android.fallbackConstantName}\`` : ''})`;
  const iosStr = `\`${entry.ios.generator}\` (${entry.ios.styleOrType})`;
  const webStr = entry.web.durationMs === 0 ? 'Silent (0ms)' : `${entry.web.durationMs}ms`;

  md += `| **\`${kind}\`** | \`${entry.moment}\` | \`${entry.tier}\` | \`${entry.owner}\` | ${entry.pressDownSilent ? 'Yes (Silent)' : 'No (Tick)'} | ${iosStr} | ${androidStr} | ${webStr} |\n`;
}

md += `\n---\n\n## 3. Machine-Readable Schema\n\nDirectly importable via TypeScript:\n\`\`\`ts\nimport { CANONICAL_HAPTIC_MATRIX, WEB_HAPTIC_PATTERNS } from '@reachinternational/design-tokens';\n\`\`\`\n`;

fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, md, 'utf8');
console.log(`Generated canonical haptic matrix at ${outputPath}`);
