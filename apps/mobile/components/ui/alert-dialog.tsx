/**
 * ReachInternational Mobile — React Native Reusables AlertDialog Component
 * Official RNR AlertDialog primitive powered by @rn-primitives/alert-dialog.
 */

import { buttonTextVariants, buttonVariants } from '@/components/ui/Button';
import { NativeOnlyAnimatedView } from '@/components/ui/native-only-animated-view';
import { TextClassContext } from '@/components/ui/Text';
import { cn } from '@/lib/utils';
import * as AlertDialogPrimitive from '@rn-primitives/alert-dialog';
import * as React from 'react';
import {
  Platform,
  StyleSheet,
  View,
  type PressableProps,
  type StyleProp,
  type ViewProps,
  type ViewStyle,
} from 'react-native';
import { FadeIn, FadeOut, ReduceMotion } from 'react-native-reanimated';
import { FullWindowOverlay as RNFullWindowOverlay } from 'react-native-screens';
import { radiusNumeric, spacingNumeric } from '@reachinternational/design-tokens';
import { useThemeColors } from '../../lib/theming';

const AlertDialog = AlertDialogPrimitive.Root;
const AlertDialogTrigger = AlertDialogPrimitive.Trigger;
const AlertDialogPortal = AlertDialogPrimitive.Portal;

const FullWindowOverlay = Platform.OS === 'ios' ? RNFullWindowOverlay : React.Fragment;

function mergePressableStyle(
  baseStyle: StyleProp<ViewStyle>,
  userStyle?: PressableProps['style']
): PressableProps['style'] {
  if (typeof userStyle === 'function') {
    return (state) => [baseStyle, userStyle(state)];
  }
  return [baseStyle, userStyle];
}

function AlertDialogOverlay({
  className,
  children,
  style,
  ...props
}: Omit<React.ComponentProps<typeof AlertDialogPrimitive.Overlay>, 'asChild'> & {
  children?: React.ReactNode;
}) {
  return (
    <FullWindowOverlay>
      <AlertDialogPrimitive.Overlay
        className={
          Platform.OS === 'web'
            ? cn(
                'absolute bottom-0 left-0 right-0 top-0 z-50 flex items-center justify-center bg-black/50 p-2 animate-in fade-in-0 fixed',
                className
              )
            : className
        }
        style={Platform.OS !== 'web' ? [nativeStyles.overlay, style] : style}
        {...props}
        asChild={Platform.OS !== 'web'}
      >
        <NativeOnlyAnimatedView
          entering={FadeIn.duration(200).delay(50).reduceMotion(ReduceMotion.System)}
          exiting={FadeOut.duration(150).reduceMotion(ReduceMotion.System)}
          as="Pressable"
        >
          <>{children}</>
        </NativeOnlyAnimatedView>
      </AlertDialogPrimitive.Overlay>
    </FullWindowOverlay>
  );
}

function AlertDialogContent({
  className,
  portalHost,
  style,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Content> & {
  portalHost?: string;
}) {
  const colors = useThemeColors();
  return (
    <AlertDialogPortal hostName={portalHost}>
      <AlertDialogOverlay>
        <AlertDialogPrimitive.Content
          className={
            Platform.OS === 'web'
              ? cn(
                  'bg-background border-border z-50 flex w-full max-w-[calc(100%-2rem)] flex-col gap-4 rounded-xl border p-6 shadow-lg shadow-black/5 sm:max-w-lg animate-in fade-in-0 zoom-in-95 duration-200',
                  className
                )
              : className
          }
          style={
            Platform.OS !== 'web'
              ? [
                  nativeStyles.content,
                  {
                    backgroundColor: colors.canvasElevated,
                    borderColor: colors.hairline,
                  },
                  style,
                ]
              : style
          }
          {...props}
        />
      </AlertDialogOverlay>
    </AlertDialogPortal>
  );
}

function AlertDialogHeader({ className, style, ...props }: ViewProps) {
  return (
    <TextClassContext.Provider value={Platform.OS === 'web' ? 'text-center sm:text-left' : undefined}>
      <View
        className={Platform.OS === 'web' ? cn('flex flex-col gap-2', className) : className}
        style={Platform.OS !== 'web' ? [nativeStyles.header, style] : style}
        {...props}
      />
    </TextClassContext.Provider>
  );
}

function AlertDialogFooter({ className, style, ...props }: ViewProps) {
  return (
    <View
      className={
        Platform.OS === 'web'
          ? cn('flex flex-col-reverse gap-2 sm:flex-row sm:justify-end', className)
          : className
      }
      style={Platform.OS !== 'web' ? [nativeStyles.footer, style] : style}
      {...props}
    />
  );
}

function AlertDialogTitle({
  className,
  style,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Title>) {
  const colors = useThemeColors();
  return (
    <AlertDialogPrimitive.Title
      role="heading"
      aria-level={2}
      className={
        Platform.OS === 'web' ? cn('text-foreground text-lg font-semibold', className) : className
      }
      style={Platform.OS !== 'web' ? [{ color: colors.ink }, style] : style}
      {...props}
    />
  );
}

function AlertDialogDescription({
  className,
  style,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Description>) {
  const colors = useThemeColors();
  return (
    <AlertDialogPrimitive.Description
      className={Platform.OS === 'web' ? cn('text-muted-foreground text-sm', className) : className}
      style={Platform.OS !== 'web' ? [{ color: colors.mute }, style] : style}
      {...props}
    />
  );
}

function AlertDialogAction({
  className,
  style,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Action>) {
  const colors = useThemeColors();
  return (
    <TextClassContext.Provider value={Platform.OS === 'web' ? buttonTextVariants({ className }) : undefined}>
      <AlertDialogPrimitive.Action
        className={Platform.OS === 'web' ? cn(buttonVariants(), className) : className}
        style={
          Platform.OS !== 'web'
            ? mergePressableStyle([nativeStyles.action, { backgroundColor: colors.primary }], style)
            : style
        }
        {...props}
      />
    </TextClassContext.Provider>
  );
}

function AlertDialogCancel({
  className,
  style,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Cancel>) {
  const colors = useThemeColors();
  return (
    <TextClassContext.Provider
      value={Platform.OS === 'web' ? buttonTextVariants({ className, variant: 'outline' }) : undefined}
    >
      <AlertDialogPrimitive.Cancel
        className={Platform.OS === 'web' ? cn(buttonVariants({ variant: 'outline' }), className) : className}
        style={
          Platform.OS !== 'web'
            ? mergePressableStyle(
                [
                  nativeStyles.cancel,
                  {
                    backgroundColor: colors.canvasElevated,
                    borderColor: colors.hairline,
                  },
                ],
                style
              )
            : style
        }
        {...props}
      />
    </TextClassContext.Provider>
  );
}

const nativeStyles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 50,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    padding: 8,
  },
  content: {
    zIndex: 50,
    width: '100%',
    maxWidth: 480,
    flexDirection: 'column',
    gap: 16,
    borderRadius: radiusNumeric.lg,
    borderWidth: 1,
    padding: spacingNumeric.lg,
  },
  header: {
    flexDirection: 'column',
    gap: 8,
  },
  footer: {
    flexDirection: 'column-reverse',
    gap: 8,
  },
  action: {
    minHeight: 44,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: radiusNumeric.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancel: {
    minHeight: 44,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

export {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogOverlay,
  AlertDialogPortal,
  AlertDialogTitle,
  AlertDialogTrigger,
};
