import { createContext, useContext, useEffect, useState } from 'react';
import { useReducedMotion } from 'react-native-reanimated';
import type { DashboardChartTone, DashboardTimeframe } from '@reachinternational/types';
import type { ColorTokens } from '@reachinternational/design-tokens';
import { toneColors, withAlpha, type Tone } from '../../../lib/theming/tone';
import { DARK_THEME } from '../../../lib/theming/palettes';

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
  const isDark = colors === DARK_THEME.colors || colors.canvas === DARK_THEME.colors.canvas;
  if (tone === 'primary') {
    return {
      fg: colors.primary,
      bg: withAlpha(colors.primary, isDark ? 0.18 : 0.12),
      soft: colors.infoSoft,
      border: withAlpha(colors.primary, isDark ? 0.42 : 0.34),
    };
  }
  const base = toneColors(TONE_MAP[tone] ?? 'neutral', colors);
  if (tone === 'neutral') {
    return {
      fg: colors.ink,
      bg: isDark ? withAlpha(colors.ink, 0.08) : colors.hairlineSoft,
      soft: base.soft,
      border: isDark ? withAlpha(colors.ink, 0.18) : withAlpha(colors.ink, 0.14),
    };
  }
  return {
    ...base,
    bg: withAlpha(base.fg, isDark ? 0.18 : 0.12),
    border: withAlpha(base.fg, isDark ? 0.42 : 0.32),
  };
}

const CHART_TICKER_SUBS = new Set<(now: number) => boolean>();
let chartTickerRafId: number | null = null;

function pumpChartTicker(now: number) {
  chartTickerRafId = null;
  if (CHART_TICKER_SUBS.size === 0) return;

  for (const sub of Array.from(CHART_TICKER_SUBS)) {
    let keepAlive = false;
    try {
      keepAlive = sub(now);
    } catch {
      keepAlive = false;
    }
    if (!keepAlive) {
      CHART_TICKER_SUBS.delete(sub);
    }
  }

  if (CHART_TICKER_SUBS.size > 0) {
    chartTickerRafId = requestAnimationFrame(pumpChartTicker);
  }
}

function subscribeChartTicker(cb: (now: number) => boolean): () => void {
  CHART_TICKER_SUBS.add(cb);
  if (chartTickerRafId === null) {
    chartTickerRafId = requestAnimationFrame(pumpChartTicker);
  }
  return () => {
    CHART_TICKER_SUBS.delete(cb);
    if (CHART_TICKER_SUBS.size === 0 && chartTickerRafId !== null) {
      cancelAnimationFrame(chartTickerRafId);
      chartTickerRafId = null;
    }
  };
}

/**
 * Counts smoothly from 0 to `target` on initial mount and whenever `resetKey`
 * or `target` changes, respecting the OS/app reduced-motion preference.
 * Uses a single shared rAF ticker (~20fps quantized steps) so React batches all
 * active chart counters into one UI commit per frame instead of N independent rAF loops.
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

    let startTime: number | null = null;
    let lastCommitTime = 0;

    return subscribeChartTicker((now) => {
      if (startTime === null) {
        startTime = now + delayMs;
      }

      if (now < startTime) {
        return true;
      }

      const progress = Math.min((now - startTime) / Math.max(durationMs, 1), 1);

      if (progress < 1 && lastCommitTime !== 0 && now - lastCommitTime < 48) {
        return true;
      }
      lastCommitTime = now;

      const eased = 1 - Math.pow(1 - progress, 3);
      const raw = target * eased;
      const nextVal =
        progress >= 1
          ? target
          : decimals === 0
            ? Math.round(raw)
            : Number(raw.toFixed(decimals));

      setState((prev) =>
        prev.key === currentKey && prev.val === nextVal
          ? prev
          : { val: nextVal, key: currentKey }
      );

      return progress < 1;
    });
  }, [target, currentKey, decimals, durationMs, delayMs, reduceMotion]);

  if (!Number.isFinite(target)) return 0;
  if (target === 0 || reduceMotion) return target;
  return state.key === currentKey ? state.val : 0;
}
