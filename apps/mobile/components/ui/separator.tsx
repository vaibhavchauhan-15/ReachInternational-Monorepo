import * as React from 'react';
import { Platform, StyleSheet } from 'react-native';
import { cn } from '@/lib/utils';
import * as SeparatorPrimitive from '@rn-primitives/separator';
import { useThemeColor } from '../../lib/theming';

function Separator({
  className,
  orientation = 'horizontal',
  decorative = true,
  style,
  ...props
}: React.ComponentProps<typeof SeparatorPrimitive.Root>) {
  const hairline = useThemeColor('hairline');
  const nativeStyle =
    orientation === 'horizontal' ? nativeStyles.horizontal : nativeStyles.vertical;

  return (
    <SeparatorPrimitive.Root
      decorative={decorative}
      orientation={orientation}
      className={
        Platform.OS === 'web'
          ? cn(
              'bg-border shrink-0',
              orientation === 'horizontal' ? 'h-[1px] w-full' : 'h-full w-[1px]',
              className
            )
          : className
      }
      style={
        Platform.OS !== 'web'
          ? [nativeStyle, { backgroundColor: hairline }, style]
          : style
      }
      {...props}
    />
  );
}

const nativeStyles = StyleSheet.create({
  horizontal: {
    height: StyleSheet.hairlineWidth > 0 ? Math.max(1, StyleSheet.hairlineWidth) : 1,
    width: '100%',
    flexShrink: 0,
  },
  vertical: {
    width: StyleSheet.hairlineWidth > 0 ? Math.max(1, StyleSheet.hairlineWidth) : 1,
    height: '100%',
    flexShrink: 0,
  },
});

export { Separator };
