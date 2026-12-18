import React from 'react';
import { formatChartHours, formatChartNumber, parseAnimatedMetric } from '@reachinternational/utils';
import { Text, type TextProps } from '../../ui/Text';
import { useAnimatedChartNumber } from './chartTheme';

export interface AnimatedChartTextProps {
  rawValue?: number | string;
  value?: number;
  decimals?: number;
  suffix?: string;
  isHours?: boolean;
  resetKey: string;
  durationMs?: number;
  delayMs?: number;
  variant?: TextProps['variant'];
  weight?: TextProps['weight'];
  style?: TextProps['style'];
  numberOfLines?: number;
}

const NumericAnimatedText: React.FC<{
  target: number;
  decimals: number;
  suffix: string;
  isHours: boolean;
  resetKey: string;
  durationMs: number;
  delayMs: number;
  variant: TextProps['variant'];
  weight?: TextProps['weight'];
  style?: TextProps['style'];
  numberOfLines?: number;
}> = React.memo(
  ({
    target,
    decimals,
    suffix,
    isHours,
    resetKey,
    durationMs,
    delayMs,
    variant,
    weight,
    style,
    numberOfLines,
  }) => {
    const animatedNumeric = useAnimatedChartNumber(target, resetKey, {
      decimals,
      durationMs,
      delayMs,
    });

    const formatted = isHours
      ? formatChartHours(animatedNumeric)
      : `${formatChartNumber(animatedNumeric, decimals)}${suffix}`;

    return (
      <Text variant={variant} weight={weight} style={style} numberOfLines={numberOfLines}>
        {formatted}
      </Text>
    );
  },
);

NumericAnimatedText.displayName = 'NumericAnimatedText';

/**
 * Leaf animated numeric readout so number count-up state transitions never
 * trigger re-renders in parent chart cards or SVG canvases.
 */
export const AnimatedChartText: React.FC<AnimatedChartTextProps> = React.memo(
  ({
    rawValue,
    value,
    decimals = 0,
    suffix = '',
    isHours = false,
    resetKey,
    durationMs = 540,
    delayMs = 0,
    variant = 'title',
    weight = 'bold',
    style,
    numberOfLines,
  }) => {
    if (rawValue !== undefined) {
      const parsed = parseAnimatedMetric(rawValue);
      if (!parsed) {
        return (
          <Text variant={variant} weight={weight} style={style} numberOfLines={numberOfLines}>
            {rawValue}
          </Text>
        );
      }

      return (
        <NumericAnimatedText
          target={parsed.numericValue}
          decimals={parsed.decimals}
          suffix={parsed.suffix}
          isHours={parsed.isHours}
          resetKey={resetKey}
          durationMs={durationMs}
          delayMs={delayMs}
          variant={variant}
          weight={weight}
          style={style}
          numberOfLines={numberOfLines}
        />
      );
    }

    return (
      <NumericAnimatedText
        target={value ?? 0}
        decimals={decimals}
        suffix={suffix}
        isHours={isHours}
        resetKey={resetKey}
        durationMs={durationMs}
        delayMs={delayMs}
        variant={variant}
        weight={weight}
        style={style}
        numberOfLines={numberOfLines}
      />
    );
  },
);

AnimatedChartText.displayName = 'AnimatedChartText';
