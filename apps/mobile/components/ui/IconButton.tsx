/**
 * ReachInternational Mobile — Icon Button Primitive
 * Backed by React Native Reusables Button (variant="ghost", size="icon").
 * Uses lightweight UI-thread press opacity with zero circular ripple artifacts.
 */

import React, { memo } from 'react';
import { type StyleProp, type ViewStyle } from 'react-native';
import { Button } from './Button';
import { Icon, type IconName, type IconTone } from './icon';
import type { SemanticHapticKind } from '../../lib/haptics';

export interface IconButtonProps {
  /** ReactNode icon or omit to use the name prop */
  icon?: React.ReactNode;
  /** Icon name from the canonical icon registry */
  name?: IconName;
  onPress?: () => void;
  accessibilityLabel: string;
  size?: number;
  radius?: number;
  iconSize?: number;
  color?: string;
  tone?: IconTone;
  haptic?: SemanticHapticKind | false;
  disabled?: boolean;
  style?: StyleProp<ViewStyle> | ((state: { pressed: boolean }) => StyleProp<ViewStyle>);
  className?: string;
}

const DEFAULT_ICON_BUTTON_STYLE: ViewStyle = {
  width: 44,
  height: 44,
  minWidth: 44,
  minHeight: 44,
  borderRadius: 22,
  alignItems: 'center',
  justifyContent: 'center',
  backgroundColor: 'transparent',
};

export const IconButton = memo(function IconButton({
  icon,
  name,
  onPress,
  accessibilityLabel,
  size = 44,
  iconSize = 20,
  color,
  tone,
  haptic,
  disabled = false,
  style,
  className,
}: IconButtonProps) {
  const content = icon ?? (name ? <Icon name={name} size={iconSize} color={color} tone={tone} /> : null);

  const baseStyle = size === 44 ? DEFAULT_ICON_BUTTON_STYLE : {
    width: size,
    height: size,
    minWidth: 44,
    minHeight: 44,
    borderRadius: size / 2,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: 'transparent',
  };

  return (
    <Button
      variant="ghost"
      size="icon"
      haptic={haptic}
      disabled={disabled}
      onPress={onPress}
      accessibilityLabel={accessibilityLabel}
      className={className}
      style={
        typeof style === 'function'
          ? (state) => [baseStyle, style(state)]
          : [baseStyle, style]
      }
    >
      {content}
    </Button>
  );
});

export default IconButton;
