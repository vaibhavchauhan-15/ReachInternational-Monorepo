/**
 * ReachInternational Mobile — React Native Reusables Popover Component
 * Official RNR Popover primitive powered by @rn-primitives/popover.
 */

import { NativeOnlyAnimatedView } from '@/components/ui/native-only-animated-view';
import { TextClassContext, TextColorContext } from '@/components/ui/Text';
import { cn } from '@/lib/utils';
import * as PopoverPrimitive from '@rn-primitives/popover';
import * as React from 'react';
import { Platform, StyleSheet } from 'react-native';
import { FadeIn, FadeOut, ReduceMotion } from 'react-native-reanimated';
import { FullWindowOverlay as RNFullWindowOverlay } from 'react-native-screens';
import { radiusNumeric, spacingNumeric } from '@reachinternational/design-tokens';
import { useThemeColors } from '../../lib/theming';

const Popover = PopoverPrimitive.Root;
const PopoverTrigger = PopoverPrimitive.Trigger;

const FullWindowOverlay = Platform.OS === 'ios' ? RNFullWindowOverlay : React.Fragment;

function PopoverContent({
  className,
  align = 'center',
  sideOffset = 4,
  portalHost,
  style,
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Content> & {
  portalHost?: string;
}) {
  const colors = useThemeColors();

  return (
    <PopoverPrimitive.Portal hostName={portalHost}>
      <FullWindowOverlay>
        <PopoverPrimitive.Overlay
          style={Platform.select({ native: StyleSheet.absoluteFill })}
          asChild={Platform.OS !== 'web'}
        >
          <NativeOnlyAnimatedView
            entering={FadeIn.duration(200).reduceMotion(ReduceMotion.System)}
            exiting={FadeOut.reduceMotion(ReduceMotion.System)}
            as="Pressable"
          >
            <TextColorContext.Provider value={colors.ink}>
              <TextClassContext.Provider value={Platform.OS === 'web' ? 'text-popover-foreground' : undefined}>
                <PopoverPrimitive.Content
                  align={align}
                  sideOffset={sideOffset}
                  className={
                    Platform.OS === 'web'
                      ? cn(
                          'bg-popover border-border outline-none z-50 w-72 rounded-xl border p-4 shadow-md shadow-black/5',
                          'animate-in fade-in-0 zoom-in-95 origin-(--radix-popover-content-transform-origin) cursor-auto',
                          props.side === 'bottom' && 'slide-in-from-top-2',
                          props.side === 'top' && 'slide-in-from-bottom-2',
                          className
                        )
                      : className
                  }
                  style={
                    Platform.OS !== 'web'
                      ? ([
                          nativeStyles.content,
                          {
                            backgroundColor: colors.canvasElevated,
                            borderColor: colors.hairline,
                          },
                          style,
                        ] as any)
                      : style
                  }
                  {...props}
                />
              </TextClassContext.Provider>
            </TextColorContext.Provider>
          </NativeOnlyAnimatedView>
        </PopoverPrimitive.Overlay>
      </FullWindowOverlay>
    </PopoverPrimitive.Portal>
  );
}

const nativeStyles = StyleSheet.create({
  content: {
    zIndex: 50,
    width: 288,
    borderRadius: radiusNumeric.lg,
    borderWidth: 1,
    padding: spacingNumeric.md,
  },
});

export { Popover, PopoverContent, PopoverTrigger };
