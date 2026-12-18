/**
 * ReachInternational Mobile — React Native Reusables Checkbox Component
 * Official RNR Checkbox primitive powered by @rn-primitives/checkbox and Lucide Check.
 */

import * as CheckboxPrimitive from '@rn-primitives/checkbox';
import * as React from 'react';
import { Platform, StyleSheet } from 'react-native';
import { Check } from 'lucide-react-native';
import { cn } from '@/lib/utils';
import { useThemeColor } from '../../lib/theming';

export interface CheckboxProps
  extends Omit<React.ComponentPropsWithoutRef<typeof CheckboxPrimitive.Root>, 'checked' | 'onCheckedChange'> {
  checked?: boolean;
  value?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  onChange?: (checked: boolean) => void;
  onValueChange?: (checked: boolean) => void;
}

const Checkbox = React.forwardRef<
  React.ElementRef<typeof CheckboxPrimitive.Root>,
  CheckboxProps
>(
  (
    {
      className,
      checked,
      value,
      onCheckedChange,
      onChange,
      onValueChange,
      style,
      ...props
    },
    ref
  ) => {
    const primaryColor = useThemeColor('primary');
    const onPrimaryColor = useThemeColor('onPrimary');
    const isChecked = checked ?? value ?? false;

    const handleCheckedChange = (val: boolean) => {
      onCheckedChange?.(val);
      onChange?.(val);
      onValueChange?.(val);
    };

    return (
      <CheckboxPrimitive.Root
        ref={ref}
        checked={isChecked}
        onCheckedChange={handleCheckedChange}
        className={
          Platform.OS === 'web'
            ? cn(
                'web:peer h-5 w-5 shrink-0 rounded border border-primary web:outline-none disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground items-center justify-center',
                className
              )
            : className
        }
        style={
          Platform.OS !== 'web'
            ? ([
                nativeStyles.root,
                {
                  borderColor: primaryColor,
                  backgroundColor: isChecked ? primaryColor : 'transparent',
                  opacity: props.disabled ? 0.5 : 1,
                },
                style,
              ] as any)
            : style
        }
        {...props}
      >
        <CheckboxPrimitive.Indicator
          className={Platform.OS === 'web' ? 'items-center justify-center h-full w-full' : undefined}
          style={Platform.OS !== 'web' ? nativeStyles.indicator : undefined}
        >
          <Check
            size={14}
            strokeWidth={3.5}
            className={Platform.OS === 'web' ? 'text-primary-foreground' : undefined}
            color={onPrimaryColor || '#ffffff'}
          />
        </CheckboxPrimitive.Indicator>
      </CheckboxPrimitive.Root>
    );
  }
);

Checkbox.displayName = CheckboxPrimitive.Root.displayName;

const nativeStyles = StyleSheet.create({
  root: {
    width: 20,
    height: 20,
    flexShrink: 0,
    borderRadius: 4,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  indicator: {
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    height: '100%',
  },
});

export { Checkbox };
export default Checkbox;
