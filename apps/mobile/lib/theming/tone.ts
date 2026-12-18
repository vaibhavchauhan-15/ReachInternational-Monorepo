/**
 * Dashboard tone system.
 *
 * Maps a semantic tone to theme colors so no dashboard component ever hardcodes a hex value.
 * The palette members come from @reachinternational/design-tokens, whose priority* tokens are
 * the exact Tailwind palette rows the web dashboard uses (slate-500/400, amber-600/400,
 * rose-600/400, emerald-500/400, sky-600/400).
 */
import type { ColorTokens } from '@reachinternational/design-tokens';
import { DARK_THEME, LIGHT_THEME } from './palettes';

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

const MAX_ALPHA_CACHE_SIZE = 128;
const alphaCache = new Map<string, string>();

/** Convert a #rrggbb token into an rgba() string with the given alpha (memoized). */
export function withAlpha(hex: string, alpha: number): string {
  if (hex.startsWith('rgba') || hex.startsWith('rgb')) return hex;
  const cacheKey = `${hex}@${alpha}`;
  const cached = alphaCache.get(cacheKey);
  if (cached !== undefined) return cached;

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
  const result = `rgba(${r}, ${g}, ${b}, ${alpha})`;

  if (alphaCache.size >= MAX_ALPHA_CACHE_SIZE) {
    alphaCache.clear();
  }
  alphaCache.set(cacheKey, result);
  return result;
}

function buildToneColors(tone: Tone, colors: ColorTokens): Readonly<ToneColors> {
  switch (tone) {
    case 'info':
      return Object.freeze({
        fg: colors.priorityNormal,
        bg: withAlpha(colors.priorityNormal, 0.12),
        soft: colors.infoSoft,
        border: withAlpha(colors.priorityNormal, 0.25),
      });
    case 'success':
      return Object.freeze({
        fg: colors.success,
        bg: withAlpha(colors.success, 0.12),
        soft: colors.successSoft,
        border: withAlpha(colors.success, 0.25),
      });
    case 'warning':
      return Object.freeze({
        fg: colors.priorityHigh,
        bg: withAlpha(colors.priorityHigh, 0.12),
        soft: colors.warningSoft,
        border: withAlpha(colors.priorityHigh, 0.25),
      });
    case 'danger':
      return Object.freeze({
        fg: colors.priorityCritical,
        bg: withAlpha(colors.priorityCritical, 0.12),
        soft: colors.errorSoft,
        border: withAlpha(colors.priorityCritical, 0.25),
      });
    case 'violet':
      return Object.freeze({
        fg: colors.violet,
        bg: withAlpha(colors.violet, 0.12),
        soft: colors.violetSoft,
        border: withAlpha(colors.violet, 0.25),
      });
    case 'neutral':
    default:
      return Object.freeze({
        fg: colors.priorityLow,
        bg: withAlpha(colors.priorityLow, 0.12),
        soft: colors.hairlineSoft,
        border: withAlpha(colors.priorityLow, 0.2),
      });
  }
}

function buildToneMap(colors: ColorTokens): Readonly<Record<Tone, Readonly<ToneColors>>> {
  return Object.freeze({
    neutral: buildToneColors('neutral', colors),
    info: buildToneColors('info', colors),
    success: buildToneColors('success', colors),
    warning: buildToneColors('warning', colors),
    danger: buildToneColors('danger', colors),
    violet: buildToneColors('violet', colors),
  });
}

export const LIGHT_TONE_COLORS = buildToneMap(LIGHT_THEME.colors);
export const DARK_TONE_COLORS = buildToneMap(DARK_THEME.colors);

/** O(1) tone lookup when using canonical theme colors; cached fallback for custom tokens. */
export function toneColors(tone: Tone, colors: ColorTokens): Readonly<ToneColors> {
  if (colors === DARK_THEME.colors) {
    return DARK_TONE_COLORS[tone] ?? DARK_TONE_COLORS.neutral;
  }
  if (colors === LIGHT_THEME.colors) {
    return LIGHT_TONE_COLORS[tone] ?? LIGHT_TONE_COLORS.neutral;
  }
  return buildToneColors(tone, colors);
}

/** O(1) zero-allocation tone lookup by theme polarity. */
export function getToneColorsByPolarity(tone: Tone, isDark: boolean): Readonly<ToneColors> {
  const map = isDark ? DARK_TONE_COLORS : LIGHT_TONE_COLORS;
  return map[tone] ?? map.neutral;
}
