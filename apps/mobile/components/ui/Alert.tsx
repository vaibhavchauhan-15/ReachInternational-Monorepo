/**
 * ReachInternational Mobile — React Native Reusables Alert Component
 * Official RNR Alert primitive with AlertTitle and AlertDescription.
 */

import { Text, TextColorContext } from '@/components/ui/Text';
import { cn } from '@/lib/utils';
import { cva, type VariantProps } from 'class-variance-authority';
import * as React from 'react';
import { Platform, StyleSheet, View, type ViewProps } from 'react-native';
import { AlertCircle, CheckCircle2, Info, AlertTriangle } from 'lucide-react-native';
import { radiusNumeric, spacingNumeric } from '@reachinternational/design-tokens';
import { useThemeColors } from '../../lib/theming';
import { toneColors } from '../../lib/theming/tone';

const alertVariants = cva(
  'relative w-full rounded-xl border p-4 flex-row items-start gap-3',
  {
    variants: {
      variant: {
        default: 'border-border bg-card text-foreground',
        destructive: 'border-destructive/30 bg-destructive/10 text-destructive',
        error: 'border-destructive/30 bg-destructive/10 text-destructive',
        success: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
        warning: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400',
        info: 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-400',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  }
);

export type AlertProps = ViewProps &
  VariantProps<typeof alertVariants> & {
    className?: string;
    type?: 'info' | 'success' | 'warning' | 'error';
    title?: string;
    message?: string;
  };

const Alert = React.forwardRef<React.ElementRef<typeof View>, AlertProps>(
  ({ className, style, variant, type, title, message, children, ...props }, ref) => {
    const colors = useThemeColors();

    let effectiveVariant = variant ?? 'default';
    if (!variant && type) {
      if (type === 'error') effectiveVariant = 'destructive';
      else if (type === 'success') effectiveVariant = 'success';
      else if (type === 'warning') effectiveVariant = 'warning';
      else if (type === 'info') effectiveVariant = 'info';
    }

    const tone =
      effectiveVariant === 'destructive' || effectiveVariant === 'error'
        ? toneColors('danger', colors)
        : effectiveVariant === 'success'
        ? toneColors('success', colors)
        : effectiveVariant === 'warning'
        ? toneColors('warning', colors)
        : effectiveVariant === 'info'
        ? toneColors('info', colors)
        : null;

    const renderIcon = () => {
      if (effectiveVariant === 'destructive' || effectiveVariant === 'error') {
        return (
          <AlertCircle
            size={20}
            className={Platform.OS === 'web' ? 'text-destructive mt-0.5' : undefined}
            color={tone?.fg || colors.error}
          />
        );
      }
      if (effectiveVariant === 'success') {
        return (
          <CheckCircle2
            size={20}
            className={Platform.OS === 'web' ? 'text-emerald-600 mt-0.5' : undefined}
            color={tone?.fg || colors.success}
          />
        );
      }
      if (effectiveVariant === 'warning') {
        return (
          <AlertTriangle
            size={20}
            className={Platform.OS === 'web' ? 'text-amber-600 mt-0.5' : undefined}
            color={tone?.fg || colors.warning}
          />
        );
      }
      return (
        <Info
          size={20}
          className={Platform.OS === 'web' ? 'text-primary mt-0.5' : undefined}
          color={tone?.fg || colors.primary}
        />
      );
    };

    return (
      <View
        ref={ref}
        role="alert"
        className={Platform.OS === 'web' ? cn(alertVariants({ variant: effectiveVariant }), className) : className}
        style={
          Platform.OS !== 'web'
            ? [
                nativeStyles.root,
                {
                  backgroundColor: tone ? tone.bg : colors.canvasElevated,
                  borderColor: tone ? tone.border : colors.hairline,
                },
                style,
              ]
            : style
        }
        {...props}
      >
        <View style={Platform.OS !== 'web' ? nativeStyles.iconWrap : undefined}>{renderIcon()}</View>
        <View style={nativeStyles.contentCol}>
          {Boolean(title) && (
            <AlertTitle style={tone ? { color: tone.fg } : undefined}>{title}</AlertTitle>
          )}
          {Boolean(message) && (
            <TextColorContext.Provider value={tone ? tone.fg : colors.mute}>
              <AlertDescription style={tone ? { color: tone.fg } : undefined}>{message}</AlertDescription>
            </TextColorContext.Provider>
          )}
          <TextColorContext.Provider value={tone ? tone.fg : undefined}>{children}</TextColorContext.Provider>
        </View>
      </View>
    );
  }
);
Alert.displayName = 'Alert';

const AlertTitle = React.forwardRef<
  React.ElementRef<typeof Text>,
  React.ComponentPropsWithoutRef<typeof Text>
>(({ className, style, ...props }, ref) => (
  <Text
    ref={ref}
    variant="heading"
    className={
      Platform.OS === 'web'
        ? cn('text-base font-semibold leading-none tracking-tight text-foreground mb-1', className)
        : className
    }
    style={Platform.OS !== 'web' ? [nativeStyles.title, style] : style}
    {...props}
  />
));
AlertTitle.displayName = 'AlertTitle';

const AlertDescription = React.forwardRef<
  React.ElementRef<typeof Text>,
  React.ComponentPropsWithoutRef<typeof Text>
>(({ className, ...props }, ref) => (
  <Text
    ref={ref}
    variant="caption"
    className={
      Platform.OS === 'web' ? cn('text-sm leading-relaxed text-muted-foreground', className) : className
    }
    {...props}
  />
));
AlertDescription.displayName = 'AlertDescription';

const nativeStyles = StyleSheet.create({
  root: {
    width: '100%',
    borderRadius: radiusNumeric.lg,
    borderWidth: 1,
    padding: spacingNumeric.md,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  iconWrap: {
    marginTop: 2,
  },
  contentCol: {
    flex: 1,
    flexDirection: 'column',
  },
  title: {
    marginBottom: 4,
  },
});

export { Alert, AlertTitle, AlertDescription, alertVariants };
export default Alert;
