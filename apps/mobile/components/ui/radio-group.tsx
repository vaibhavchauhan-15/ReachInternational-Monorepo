/**
 * ReachInternational Mobile — React Native Reusables RadioGroup Component
 * Official RNR RadioGroup primitive powered by @rn-primitives/radio-group.
 */

import { cn } from '@/lib/utils';
import * as RadioGroupPrimitive from '@rn-primitives/radio-group';
import * as React from 'react';
import { Platform, StyleSheet } from 'react-native';
import { useIsDark, useThemeColors } from '../../lib/theming';

const RadioGroup = React.forwardRef<
  React.ElementRef<typeof RadioGroupPrimitive.Root>,
  React.ComponentProps<typeof RadioGroupPrimitive.Root>
>(({ className, style, ...props }, ref) => {
  return (
    <RadioGroupPrimitive.Root
      ref={ref}
      className={Platform.OS === 'web' ? cn('gap-3', className) : className}
      style={Platform.OS !== 'web' ? [nativeStyles.group, style] : style}
      {...props}
    />
  );
});

RadioGroup.displayName = 'RadioGroup';

const RadioGroupItem = React.forwardRef<
  React.ElementRef<typeof RadioGroupPrimitive.Item>,
  React.ComponentProps<typeof RadioGroupPrimitive.Item>
>(({ className, style, ...props }, ref) => {
  const colors = useThemeColors();
  const isDark = useIsDark();

  return (
    <RadioGroupPrimitive.Item
      ref={ref}
      className={
        Platform.OS === 'web'
          ? cn(
              'border-input dark:bg-input/20 aspect-square size-5 shrink-0 items-center justify-center rounded-full border shadow-sm shadow-black/5 min-h-[44px] min-w-[44px]',
              'outline-none disabled:cursor-not-allowed',
              props.disabled && 'opacity-50',
              className
            )
          : className
      }
      style={
        Platform.OS !== 'web'
          ? ([
              nativeStyles.item,
              {
                borderColor: colors.hairline,
                backgroundColor: isDark ? colors.canvasElevated : colors.canvas,
                opacity: props.disabled ? 0.5 : 1,
              },
              style,
            ] as any)
          : style
      }
      {...props}
    >
      <RadioGroupPrimitive.Indicator
        className={Platform.OS === 'web' ? 'bg-primary size-2.5 rounded-full' : undefined}
        style={
          Platform.OS !== 'web'
            ? [nativeStyles.indicator, { backgroundColor: colors.primary }]
            : undefined
        }
      />
    </RadioGroupPrimitive.Item>
  );
});

RadioGroupItem.displayName = 'RadioGroupItem';

const nativeStyles = StyleSheet.create({
  group: {
    gap: 12,
  },
  item: {
    width: 44,
    height: 44,
    minWidth: 44,
    minHeight: 44,
    flexShrink: 0,
    borderRadius: 9999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  indicator: {
    width: 10,
    height: 10,
    borderRadius: 9999,
  },
});

export { RadioGroup, RadioGroupItem };
