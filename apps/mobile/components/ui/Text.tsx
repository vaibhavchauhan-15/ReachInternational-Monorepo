/**
 * ReachInternational Mobile — React Native Reusables Text Component
 * Official RNR Text primitive powered by @rn-primitives/slot and Geist typography.
 */

import * as Slot from '@rn-primitives/slot';
import type { SlottableTextProps, TextRef } from '@rn-primitives/types';
import { cva } from 'class-variance-authority';
import * as React from 'react';
import { Platform, Text as RNText, type StyleProp, type TextStyle } from 'react-native';
import { cn } from '@/lib/utils';
import { TYPE_VARIANTS, scaled, type TypeVariant } from '@reachinternational/design-tokens';
import { DARK_THEME, LIGHT_THEME } from '../../lib/theming/palettes';
import { useIsDark } from '../../lib/theming/store';
import { useTypeScale } from '../../lib/typography/TypeScaleProvider';

const TextClassContext = React.createContext<string | undefined>(undefined);
const TextColorContext = React.createContext<string | undefined>(undefined);
const inheritedColorStyleCache = new Map<string, Readonly<TextStyle>>();

function getInheritedColorStyle(color: string): Readonly<TextStyle> {
  let cached = inheritedColorStyleCache.get(color);
  if (!cached) {
    if (inheritedColorStyleCache.size >= 64) {
      inheritedColorStyleCache.clear();
    }
    cached = Object.freeze({ color });
    inheritedColorStyleCache.set(color, cached);
  }
  return cached;
}

const NATIVE_INK_STYLE = {
  light: Object.freeze({ color: LIGHT_THEME.colors.ink }),
  dark: Object.freeze({ color: DARK_THEME.colors.ink }),
} as const;

const NATIVE_MUTE_STYLE = {
  light: Object.freeze({ color: LIGHT_THEME.colors.mute }),
  dark: Object.freeze({ color: DARK_THEME.colors.mute }),
} as const;

const MUTED_VARIANTS = new Set<string>(['lead', 'muted', 'subheading', 'caption', 'micro']);
const HAS_TEXT_COLOR_CLASS_REGEX =
  /(?:^|\s)(?:dark:)?text-(?!left\b|center\b|right\b|justify\b|auto\b|xs\b|sm\b|base\b|lg\b|xl\b|\dxl\b|wrap\b|nowrap\b|balance\b|pretty\b|clip\b|ellipsis\b|\[[^\]]*px\])[a-z]/;

const NATIVE_RNR_SPECS: Record<string, { size: number; line: number; font: string }> = {
  default: { size: 16, line: 24, font: 'Geist-Regular' },
  h1: { size: 36, line: 40, font: 'Geist-Bold' },
  h2: { size: 30, line: 36, font: 'Geist-SemiBold' },
  h3: { size: 24, line: 32, font: 'Geist-SemiBold' },
  h4: { size: 20, line: 28, font: 'Geist-SemiBold' },
  p: { size: 16, line: 28, font: 'Geist-Regular' },
  lead: { size: 20, line: 28, font: 'Geist-Regular' },
  large: { size: 18, line: 28, font: 'Geist-SemiBold' },
  small: { size: 14, line: 16, font: 'Geist-Medium' },
  muted: { size: 14, line: 20, font: 'Geist-Regular' },
};

const STATIC_TEXT_VARIANT_MAP: Record<string, string> = Object.freeze({
  default: 'text-foreground web:select-text text-base font-normal',
  h1: 'text-foreground web:select-text text-4xl font-extrabold tracking-tight',
  h2: 'text-foreground web:select-text text-3xl font-semibold tracking-tight',
  h3: 'text-foreground web:select-text text-2xl font-semibold tracking-tight',
  h4: 'text-foreground web:select-text text-xl font-semibold tracking-tight',
  p: 'text-foreground web:select-text text-base leading-7',
  lead: 'text-foreground web:select-text text-xl text-muted-foreground',
  large: 'text-foreground web:select-text text-lg font-semibold',
  small: 'text-foreground web:select-text text-sm font-medium leading-none',
  muted: 'text-foreground web:select-text text-sm text-muted-foreground',
  hero: 'text-foreground web:select-text font-bold',
  display: 'text-foreground web:select-text font-bold',
  title: 'text-foreground web:select-text font-semibold',
  heading: 'text-foreground web:select-text font-semibold',
  subheading: 'text-foreground web:select-text font-medium text-muted-foreground',
  body: 'text-foreground web:select-text font-normal',
  label: 'text-foreground web:select-text font-medium',
  caption: 'text-foreground web:select-text text-muted-foreground',
  micro: 'text-foreground web:select-text text-muted-foreground',
  mono: 'text-foreground web:select-text font-mono',
});

const textVariants = cva('text-foreground web:select-text', {
  variants: {
    variant: {
      default: 'text-base font-normal',
      h1: 'text-4xl font-extrabold tracking-tight',
      h2: 'text-3xl font-semibold tracking-tight',
      h3: 'text-2xl font-semibold tracking-tight',
      h4: 'text-xl font-semibold tracking-tight',
      p: 'text-base leading-7',
      lead: 'text-xl text-muted-foreground',
      large: 'text-lg font-semibold',
      small: 'text-sm font-medium leading-none',
      muted: 'text-sm text-muted-foreground',
      // Reach tokens variants (sizes & line heights dynamically controlled by dynamicTypeStyle)
      hero: 'font-bold',
      display: 'font-bold',
      title: 'font-semibold',
      heading: 'font-semibold',
      subheading: 'font-medium text-muted-foreground',
      body: 'font-normal',
      label: 'font-medium',
      caption: 'text-muted-foreground',
      micro: 'text-muted-foreground',
      mono: 'font-mono',
    },
  },
  defaultVariants: {
    variant: 'default',
  },
});

const cache = new Map<string, TextStyle>();

function resolveWeightFont(defaultFont: string, weight?: string): string {
  if (weight === 'bold') return 'Geist-Bold';
  if (weight === 'semibold') return 'Geist-SemiBold';
  if (weight === 'medium') return 'Geist-Medium';
  if (weight === 'normal') return 'Geist-Regular';
  return defaultFont;
}

export function typeStyle(variant: TypeVariant, scale: number, weight?: string): TextStyle {
  const key = weight ? `${variant}@${scale}@${weight}` : `${variant}@${scale}`;
  let s = cache.get(key);
  if (!s) {
    const t = TYPE_VARIANTS[variant];
    if (t) {
      s = Object.freeze({
        fontFamily: resolveWeightFont(t.font, weight),
        fontSize: scaled(t.size, scale),
        lineHeight: scaled(t.line, scale),
      });
      cache.set(key, s);
    } else {
      s = {};
    }
  }
  return s;
}

function rnrTypeStyle(variant: string, scale: number, weight?: string): TextStyle | undefined {
  const spec = NATIVE_RNR_SPECS[variant];
  if (!spec) return undefined;
  const key = weight ? `rnr:${variant}@${scale}@${weight}` : `rnr:${variant}@${scale}`;
  let s = cache.get(key);
  if (!s) {
    s = Object.freeze({
      fontFamily: resolveWeightFont(spec.font, weight),
      fontSize: scaled(spec.size, scale),
      lineHeight: scaled(spec.line, scale),
    });
    cache.set(key, s);
  }
  return s;
}

export const useTypeStyle = (variant: TypeVariant) => {
  const { scale } = useTypeScale();
  return typeStyle(variant, scale);
};

type Banned = 'fontSize' | 'fontFamily' | 'fontWeight' | 'fontStyle' | 'lineHeight' | 'letterSpacing';

export type TextProps = SlottableTextProps & {
  className?: string;
  weight?: 'normal' | 'medium' | 'semibold' | 'bold' | string;
  variant?:
    | 'default'
    | 'h1'
    | 'h2'
    | 'h3'
    | 'h4'
    | 'p'
    | 'lead'
    | 'large'
    | 'small'
    | 'muted'
    | TypeVariant;
  style?: StyleProp<Omit<TextStyle, Banned> | TextStyle>;
};

const Text = React.forwardRef<TextRef, TextProps>(
  ({ className, asChild = false, variant = 'default', weight, style, ...props }, ref) => {
    const textClass = React.useContext(TextClassContext);
    const inheritedColor = React.useContext(TextColorContext);
    const { scale } = useTypeScale();
    const isDark = useIsDark();
    const Component = asChild ? Slot.Text : RNText;

    const matchedVariant: string =
      variant && (variant in TYPE_VARIANTS || variant in NATIVE_RNR_SPECS)
        ? String(variant)
        : 'default';

    let dynamicTypeStyle: TextStyle | undefined;
    if (matchedVariant in TYPE_VARIANTS) {
      dynamicTypeStyle = typeStyle(matchedVariant as TypeVariant, scale, weight);
    } else {
      dynamicTypeStyle = rnrTypeStyle(matchedVariant, scale, weight);
    }

    if (Platform.OS === 'web') {
      return (
        <Component
          ref={ref}
          className={
            textClass || className
              ? cn(STATIC_TEXT_VARIANT_MAP[matchedVariant] ?? textVariants({ variant: matchedVariant as any }), textClass, className)
              : (STATIC_TEXT_VARIANT_MAP[matchedVariant] ?? textVariants({ variant: matchedVariant as any }))
          }
          style={dynamicTypeStyle ? (style ? [dynamicTypeStyle, style] : dynamicTypeStyle) : style}
          {...props}
        />
      );
    }

    const customClassName =
      textClass && className ? `${textClass} ${className}` : (textClass || className);
    const hasColorClass = customClassName ? HAS_TEXT_COLOR_CLASS_REGEX.test(customClassName) : false;
    const nativeColorStyle = !hasColorClass
      ? inheritedColor
        ? getInheritedColorStyle(inheritedColor)
        : MUTED_VARIANTS.has(matchedVariant)
          ? isDark
            ? NATIVE_MUTE_STYLE.dark
            : NATIVE_MUTE_STYLE.light
          : isDark
            ? NATIVE_INK_STYLE.dark
            : NATIVE_INK_STYLE.light
      : undefined;

    const resolvedStyle: StyleProp<TextStyle> = nativeColorStyle
      ? dynamicTypeStyle
        ? style
          ? [nativeColorStyle, dynamicTypeStyle, style]
          : [nativeColorStyle, dynamicTypeStyle]
        : style
          ? [nativeColorStyle, style]
          : nativeColorStyle
      : dynamicTypeStyle
        ? style
          ? [dynamicTypeStyle, style]
          : dynamicTypeStyle
        : style;

    return (
      <Component
        ref={ref}
        className={customClassName}
        style={resolvedStyle}
        {...props}
      />
    );
  }
);

Text.displayName = 'Text';

export { Text, TextClassContext, TextColorContext, textVariants };
export default Text;
