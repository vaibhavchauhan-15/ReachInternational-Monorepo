/**
 * ReachInternational Mobile — React Native Reusables Tabs Component
 * Official RNR Tabs primitive powered by @rn-primitives/tabs.
 */

import { TextClassContext, TextColorContext } from '@/components/ui/Text';
import { cn } from '@/lib/utils';
import * as TabsPrimitive from '@rn-primitives/tabs';
import * as React from 'react';
import { Platform, StyleSheet } from 'react-native';
import { radiusNumeric } from '@reachinternational/design-tokens';
import { useThemeColors } from '../../lib/theming';

const Tabs = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Root>,
  React.ComponentProps<typeof TabsPrimitive.Root>
>(({ className, style, ...props }, ref) => {
  return (
    <TabsPrimitive.Root
      ref={ref}
      className={Platform.OS === 'web' ? cn('flex flex-col gap-2', className) : className}
      style={Platform.OS !== 'web' ? [nativeStyles.root, style] : style}
      {...props}
    />
  );
});

Tabs.displayName = 'Tabs';

const TabsList = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.List>,
  React.ComponentProps<typeof TabsPrimitive.List>
>(({ className, style, ...props }, ref) => {
  const colors = useThemeColors();
  return (
    <TabsPrimitive.List
      ref={ref}
      className={
        Platform.OS === 'web'
          ? cn(
              'bg-muted flex h-11 flex-row items-center justify-center rounded-xl p-1 inline-flex w-fit',
              className
            )
          : className
      }
      style={
        Platform.OS !== 'web'
          ? ([nativeStyles.list, { backgroundColor: colors.hairlineSoft }, style] as any)
          : style
      }
      {...props}
    />
  );
});

TabsList.displayName = 'TabsList';

const TabsTrigger = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Trigger>,
  React.ComponentProps<typeof TabsPrimitive.Trigger>
>(({ className, style, ...props }, ref) => {
  const { value } = TabsPrimitive.useRootContext();
  const colors = useThemeColors();
  const isSelected = value === props.value;

  return (
    <TextColorContext.Provider value={isSelected ? colors.ink : colors.mute}>
      <TextClassContext.Provider
        value={
          Platform.OS === 'web'
            ? cn(
                'text-sm font-medium',
                isSelected ? 'text-foreground font-semibold' : 'text-muted-foreground'
              )
            : undefined
        }
      >
        <TabsPrimitive.Trigger
          ref={ref}
          className={
            Platform.OS === 'web'
              ? cn(
                  'flex h-full flex-1 flex-row items-center justify-center gap-1.5 rounded-lg border border-transparent px-3 py-1.5 shadow-none min-h-[40px]',
                  props.disabled && 'opacity-50',
                  isSelected && 'bg-background shadow-xs',
                  className
                )
              : className
          }
          style={
            Platform.OS !== 'web'
              ? ([
                  nativeStyles.trigger,
                  isSelected && {
                    backgroundColor: colors.canvasElevated,
                  },
                  props.disabled && nativeStyles.disabled,
                  style,
                ] as any)
              : style
          }
          {...props}
        />
      </TextClassContext.Provider>
    </TextColorContext.Provider>
  );
});

TabsTrigger.displayName = 'TabsTrigger';

const TabsContent = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Content>,
  React.ComponentProps<typeof TabsPrimitive.Content>
>(({ className, style, ...props }, ref) => {
  return (
    <TabsPrimitive.Content
      ref={ref}
      className={Platform.OS === 'web' ? cn('flex-1 pt-2', className) : className}
      style={Platform.OS !== 'web' ? [nativeStyles.content, style] : style}
      {...props}
    />
  );
});

TabsContent.displayName = 'TabsContent';

const nativeStyles = StyleSheet.create({
  root: {
    flexDirection: 'column',
    gap: 8,
  },
  list: {
    width: '100%',
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radiusNumeric.lg,
    padding: 4,
  },
  trigger: {
    flex: 1,
    height: '100%',
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    borderColor: 'transparent',
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  disabled: {
    opacity: 0.5,
  },
  content: {
    flex: 1,
    paddingTop: 8,
  },
});

export { Tabs, TabsContent, TabsList, TabsTrigger };
