/**
 * ReachInternational Mobile — React Native Reusables Avatar Component
 * Official RNR Avatar primitive powered by @rn-primitives/avatar.
 */

import { cn } from '@/lib/utils';
import * as AvatarPrimitive from '@rn-primitives/avatar';
import * as React from 'react';
import { Platform, StyleSheet } from 'react-native';
import { useThemeColor } from '../../lib/theming';

const Avatar = React.forwardRef<
  React.ElementRef<typeof AvatarPrimitive.Root>,
  React.ComponentProps<typeof AvatarPrimitive.Root>
>(({ className, style, ...props }, ref) => {
  const hairline = useThemeColor('hairline');
  return (
    <AvatarPrimitive.Root
      ref={ref}
      className={
        Platform.OS === 'web'
          ? cn('relative flex size-10 shrink-0 overflow-hidden rounded-full border border-border', className)
          : className
      }
      style={
        Platform.OS !== 'web'
          ? [nativeStyles.root, { borderColor: hairline }, style]
          : style
      }
      {...props}
    />
  );
});

Avatar.displayName = 'Avatar';

const AvatarImage = React.forwardRef<
  React.ElementRef<typeof AvatarPrimitive.Image>,
  React.ComponentProps<typeof AvatarPrimitive.Image>
>(({ className, style, ...props }, ref) => {
  return (
    <AvatarPrimitive.Image
      ref={ref}
      className={Platform.OS === 'web' ? cn('aspect-square size-full', className) : className}
      style={Platform.OS !== 'web' ? [nativeStyles.image, style] : style}
      {...props}
    />
  );
});

AvatarImage.displayName = 'AvatarImage';

const AvatarFallback = React.forwardRef<
  React.ElementRef<typeof AvatarPrimitive.Fallback>,
  React.ComponentProps<typeof AvatarPrimitive.Fallback>
>(({ className, style, ...props }, ref) => {
  const hairlineSoft = useThemeColor('hairlineSoft');
  return (
    <AvatarPrimitive.Fallback
      ref={ref}
      className={
        Platform.OS === 'web'
          ? cn(
              'bg-muted flex size-full flex-row items-center justify-center rounded-full',
              className
            )
          : className
      }
      style={
        Platform.OS !== 'web'
          ? [nativeStyles.fallback, { backgroundColor: hairlineSoft }, style]
          : style
      }
      {...props}
    />
  );
});

AvatarFallback.displayName = 'AvatarFallback';

const nativeStyles = StyleSheet.create({
  root: {
    position: 'relative',
    width: 40,
    height: 40,
    flexShrink: 0,
    overflow: 'hidden',
    borderRadius: 9999,
    borderWidth: 1,
  },
  image: {
    width: '100%',
    height: '100%',
    aspectRatio: 1,
  },
  fallback: {
    width: '100%',
    height: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 9999,
  },
});

export { Avatar, AvatarFallback, AvatarImage };
