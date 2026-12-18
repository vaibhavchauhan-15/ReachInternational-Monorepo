/**
 * ReachInternational Mobile — React Native Reusables Tooltip Component
 * Official RNR Tooltip primitive powered by @rn-primitives/tooltip.
 */

import { NativeOnlyAnimatedView } from '@/components/ui/native-only-animated-view';
import { TextClassContext, TextColorContext } from '@/components/ui/Text';
import { cn } from '@/lib/utils';
import * as TooltipPrimitive from '@rn-primitives/tooltip';
import * as React from 'react';
import { Platform, StyleSheet } from 'react-native';
import { FadeInDown, FadeInUp, FadeOut, ReduceMotion } from 'react-native-reanimated';
import { FullWindowOverlay as RNFullWindowOverlay } from 'react-native-screens';
import { radiusNumeric } from '@reachinternational/design-tokens';
import { useThemeColors } from '../../lib/theming';

const Tooltip = TooltipPrimitive.Root;
const TooltipTrigger = TooltipPrimitive.Trigger;

const FullWindowOverlay = Platform.OS === 'ios' ? RNFullWindowOverlay : React.Fragment;

function TooltipContent({
  className,
  sideOffset = 4,
  portalHost,
  side = 'top',
  style,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Content> & {
  portalHost?: string;
}) {
  const colors = useThemeColors();

  return (
    <TooltipPrimitive.Portal hostName={portalHost}>
      <FullWindowOverlay>
        <TooltipPrimitive.Overlay
          style={Platform.select({ native: StyleSheet.absoluteFill })}
          asChild={Platform.OS !== 'web'}
        >
          <NativeOnlyAnimatedView
            entering={
              side === 'top'
                ? FadeInDown.withInitialValues({ transform: [{ translateY: 3 }] })
                    .duration(150)
                    .reduceMotion(ReduceMotion.System)
                : FadeInUp.withInitialValues({ transform: [{ translateY: -5 }] }).reduceMotion(
                    ReduceMotion.System
                  )
            }
            exiting={FadeOut.reduceMotion(ReduceMotion.System)}
            as="Pressable"
          >
            <TextColorContext.Provider value={colors.onPrimary || '#ffffff'}>
              <TextClassContext.Provider
                value={Platform.OS === 'web' ? 'text-xs text-primary-foreground' : undefined}
              >
                <TooltipPrimitive.Content
                  sideOffset={sideOffset}
                  className={
                    Platform.OS === 'web'
                      ? cn(
                          'bg-primary z-50 rounded-md px-3 py-2 sm:py-1.5',
                          'animate-in fade-in-0 zoom-in-95 origin-(--radix-tooltip-content-transform-origin) w-fit text-balance',
                          side === 'bottom' && 'slide-in-from-top-2',
                          side === 'left' && 'slide-in-from-right-2',
                          side === 'right' && 'slide-in-from-left-2',
                          side === 'top' && 'slide-in-from-bottom-2',
                          className
                        )
                      : className
                  }
                  style={
                    Platform.OS !== 'web'
                      ? ([
                          nativeStyles.content,
                          { backgroundColor: colors.primary },
                          style,
                        ] as any)
                      : style
                  }
                  side={side}
                  {...props}
                />
              </TextClassContext.Provider>
            </TextColorContext.Provider>
          </NativeOnlyAnimatedView>
        </TooltipPrimitive.Overlay>
      </FullWindowOverlay>
    </TooltipPrimitive.Portal>
  );
}

const nativeStyles = StyleSheet.create({
  content: {
    zIndex: 50,
    borderRadius: radiusNumeric.sm,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
});

export { Tooltip, TooltipContent, TooltipTrigger };
