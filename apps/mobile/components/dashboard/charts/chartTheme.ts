import { createContext, useContext, useEffect, useState } from 'react';
import { useReducedMotion } from 'react-native-reanimated';
import type { DashboardChartTone, DashboardTimeframe } from '@reachinternational/types';
import type { ColorTokens } from '@reachinternational/design-tokens';
import { toneColors, type Tone } from '../../../lib/theming/tone';

const TONE_MAP: Record<DashboardChartTone, Tone> = {
  primary: 'info',
  success: 'success',
  warning: 'warning',
  error: 'danger',
  info: 'info',
  violet: 'violet',
  neutral: 'neutral',
};

export const AnalyticsTimeframeContext = createContext<DashboardTimeframe>('month');

export function useAnalyticsTimeframe(): DashboardTimeframe {
  return useContext(AnalyticsTimeframeContext);
}

export function getTimeframeEmptyHint(timeframe: DashboardTimeframe): string {
  switch (timeframe) {
    case '1d':
      return 'today (1D)';
    case 'week':
      return 'the last 7 days';
    case 'year':
      return 'the last 12 months';
    case 'month':
    default:
      return 'the last 30 days';
  }
}

export function resolveChartToneColor(tone: DashboardChartTone, colors: ColorTokens): string {
  switch (tone) {
    case 'primary':
      return colors.primary;
    case 'success':
      return colors.success;
    case 'warning':
      return colors.warning;
    case 'error':
      return colors.error;
    case 'info':
      return colors.link;
    case 'violet':
      return colors.violet;
    case 'neutral':
    default:
      return colors.mute;
  }
}

export function resolveChartBadgeTokens(tone: DashboardChartTone, colors: ColorTokens) {
  return toneColors(TONE_MAP[tone] ?? 'neutral', colors);
}

/**
 * Counts smoothly from 0 to `target` on initial mount and whenever `resetKey`
 * or `target` changes, respecting the OS/app reduced-motion preference.
 */
export function useAnimatedChartNumber(
  target: number,
  resetKey: string,
  options?: { decimals?: number; durationMs?: number; delayMs?: number }
): number {
  const decimals = options?.decimals ?? 0;
  const durationMs = options?.durationMs ?? 540;
  const delayMs = options?.delayMs ?? 0;
  const reduceMotion = Boolean(useReducedMotion());
  const currentKey = `${resetKey}::${target}`;
  const [state, setState] = useState<{ val: number; key: string }>({
    val: 0,
    key: currentKey,
  });

  useEffect(() => {
    if (!Number.isFinite(target) || target === 0 || reduceMotion) {
      return;
    }

    let rafId = 0;
    let startTime: number | null = null;

    const tick = (now: number) => {
      if (startTime === null) {
        startTime = now + delayMs;
      }

      if (now < startTime) {
        rafId = requestAnimationFrame(tick);
        return;
      }

      const progress = Math.min((now - startTime) / Math.max(durationMs, 1), 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      const raw = target * eased;
      const rounded =
        decimals === 0 ? Math.round(raw) : Number(raw.toFixed(decimals));

      setState({ val: progress >= 1 ? target : rounded, key: currentKey });

      if (progress < 1) {
        rafId = requestAnimationFrame(tick);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [target, currentKey, decimals, durationMs, delayMs, reduceMotion]);

  if (!Number.isFinite(target)) return 0;
  if (target === 0 || reduceMotion) return target;
  return state.key === currentKey ? state.val : 0;
}
