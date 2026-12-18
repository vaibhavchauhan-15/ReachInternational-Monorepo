/**
 * ReachInternational Mobile — React Native Reusables Dialog Component
 * Official RNR Dialog primitive powered by @rn-primitives/dialog.
 */

import { NativeOnlyAnimatedView } from '@/components/ui/native-only-animated-view';
import { Text, TextClassContext } from '@/components/ui/Text';
import { cn } from '@/lib/utils';
import * as DialogPrimitive from '@rn-primitives/dialog';
import * as React from 'react';
import { Platform, StyleSheet, View, type ViewProps } from 'react-native';
import { FadeIn, FadeOut, ReduceMotion } from 'react-native-reanimated';
import { FullWindowOverlay as RNFullWindowOverlay } from 'react-native-screens';
import { radiusNumeric, spacingNumeric } from '@reachinternational/design-tokens';
import { useThemeColors } from '../../lib/theming';

const Dialog = DialogPrimitive.Root;
const DialogTrigger = DialogPrimitive.Trigger;
const DialogPortal = DialogPrimitive.Portal;
const DialogClose = DialogPrimitive.Close;

const FullWindowOverlay = Platform.OS === 'ios' ? RNFullWindowOverlay : React.Fragment;

function DialogOverlay({
  className,
  children,
  style,
  ...props
}: Omit<React.ComponentProps<typeof DialogPrimitive.Overlay>, 'asChild'> & {
  children?: React.ReactNode;
}) {
  return (
    <FullWindowOverlay>
      <DialogPrimitive.Overlay
        className={
          Platform.OS === 'web'
            ? cn(
                'absolute bottom-0 left-0 right-0 top-0 z-50 flex items-center justify-center bg-black/50 p-2 animate-in fade-in-0 fixed',
                className
              )
            : className
        }
        style={
          Platform.OS !== 'web'
            ? typeof style === 'function'
              ? (state) => [nativeStyles.overlay, style(state)]
              : [nativeStyles.overlay, style]
            : style
        }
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
      </DialogPrimitive.Overlay>
    </FullWindowOverlay>
  );
}

function DialogContent({
  className,
  children,
  portalHost,
  style,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  portalHost?: string;
}) {
  const colors = useThemeColors();
  return (
    <DialogPortal hostName={portalHost}>
      <DialogOverlay>
        <DialogPrimitive.Content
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
        >
          {children}
        </DialogPrimitive.Content>
      </DialogOverlay>
    </DialogPortal>
  );
}

function DialogHeader({ className, style, ...props }: ViewProps) {
  return (
    <TextClassContext.Provider value={Platform.OS === 'web' ? 'text-center sm:text-left' : undefined}>
      <View
        className={Platform.OS === 'web' ? cn('flex flex-col gap-1.5', className) : className}
        style={Platform.OS !== 'web' ? [nativeStyles.header, style] : style}
        {...props}
      />
    </TextClassContext.Provider>
  );
}

function DialogFooter({ className, style, ...props }: ViewProps) {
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

function DialogTitle({
  className,
  style,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
  const colors = useThemeColors();
  return (
    <DialogPrimitive.Title
      role="heading"
      aria-level={2}
      className={
        Platform.OS === 'web' ? cn('text-foreground text-lg font-semibold leading-none', className) : className
      }
      style={Platform.OS !== 'web' ? [{ color: colors.ink }, style] : style}
      {...props}
    />
  );
}

function DialogDescription({
  className,
  style,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  const colors = useThemeColors();
  return (
    <DialogPrimitive.Description
      className={Platform.OS === 'web' ? cn('text-muted-foreground text-sm', className) : className}
      style={Platform.OS !== 'web' ? [{ color: colors.mute }, style] : style}
      {...props}
    />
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
    gap: 6,
  },
  footer: {
    flexDirection: 'column-reverse',
    gap: 8,
  },
});

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
};
