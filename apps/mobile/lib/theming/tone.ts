/**
 * Dashboard tone system.
 *
 * Maps a semantic tone to theme colors so no dashboard component ever hardcodes a hex value.
 * The palette members come from @reachinternational/design-tokens, whose priority* tokens are
 * the exact Tailwind palette rows the web dashboard uses (slate-500/400, amber-600/400,
 * rose-600/400, emerald-500/400, sky-600/400).
 */
import type { ColorTokens } from '@reachinternational/design-tokens';

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'violet';

export interface ToneColors {
  /** Foreground: icon, value and label text. */
  fg: string;
  /** Soft translucent wash (web uses /10 and /12 alpha). */
  bg: string;
  /** Solid soft token for filled surfaces. */
  soft: string;
  /** Hairline border that matches the tone. */
  border: string;
}

/** Convert a #rrggbb token into an rgba() string with the given alpha. */
export function withAlpha(hex: string, alpha: number): string {
  if (hex.startsWith('rgba') || hex.startsWith('rgb')) return hex;
  const normalized = hex.replace('#', '');
  const full =
    normalized.length === 3
      ? normalized
          .split('')
          .map((c) => c + c)
          .join('')
      : normalized;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function toneColors(tone: Tone, colors: ColorTokens): ToneColors {
  switch (tone) {
    case 'info':
      return {
        fg: colors.priorityNormal,
        bg: withAlpha(colors.priorityNormal, 0.12),
        soft: colors.infoSoft,
        border: withAlpha(colors.priorityNormal, 0.25),
      };
    case 'success':
      return {
        fg: colors.success,
        bg: withAlpha(colors.success, 0.12),
        soft: colors.successSoft,
        border: withAlpha(colors.success, 0.25),
      };
    case 'warning':
      return {
        fg: colors.priorityHigh,
        bg: withAlpha(colors.priorityHigh, 0.12),
        soft: colors.warningSoft,
        border: withAlpha(colors.priorityHigh, 0.25),
      };
    case 'danger':
      return {
        fg: colors.priorityCritical,
        bg: withAlpha(colors.priorityCritical, 0.12),
        soft: colors.errorSoft,
        border: withAlpha(colors.priorityCritical, 0.25),
      };
    case 'violet':
      return {
        fg: colors.violet,
        bg: withAlpha(colors.violet, 0.12),
        soft: colors.violetSoft,
        border: withAlpha(colors.violet, 0.25),
      };
    case 'neutral':
    default:
      return {
        fg: colors.priorityLow,
        bg: withAlpha(colors.priorityLow, 0.12),
        soft: colors.hairlineSoft,
        border: withAlpha(colors.priorityLow, 0.2),
      };
  }
}
