/**
 * ReachInternational Mobile — React Native Reusables Input Component
 * Official RNR Input primitive with NativeWind styling, accessible labels and error messages.
 */

import * as React from 'react';
import {
  TextInput,
  type TextInputProps,
  View,
  Pressable,
  Platform,
  StyleSheet,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { cn } from '@/lib/utils';
import { Eye, EyeOff } from 'lucide-react-native';
import { Text, useTypeStyle } from '@/components/ui/Text';
import { useTheme } from '@/components/ui/ThemeProvider';
import { radiusNumeric } from '@reachinternational/design-tokens';

export interface InputProps extends TextInputProps {
  className?: string;
  containerClassName?: string;
  placeholderClassName?: string;
  label?: string | React.ReactNode;
  required?: boolean;
  error?: string | boolean;
  helperText?: string;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
  isPassword?: boolean;
  containerStyle?: StyleProp<ViewStyle>;
  name?: string;
  id?: string;
  focusBorderColor?: string;
  isSuccess?: boolean;
  surface?: 'canvas' | 'elevated';
}

const Input = React.forwardRef<React.ElementRef<typeof TextInput>, InputProps>(
  (
    {
      className,
      containerClassName,
      placeholderClassName,
      label,
      required = false,
      error,
      helperText,
      leftIcon,
      rightIcon,
      isPassword = false,
      secureTextEntry,
      containerStyle,
      style,
      autoComplete,
      textContentType,
      importantForAutofill,
      autoCorrect,
      spellCheck,
      keyboardType,
      inputMode,
      focusBorderColor,
      isSuccess = false,
      surface = 'canvas',
      placeholderTextColor,
      onFocus,
      onBlur,
      ...props
    },
    ref
  ) => {
    const { theme, isDark } = useTheme();
    const bodyStyle = useTypeStyle('body');
    const [isPasswordVisible, setIsPasswordVisible] = React.useState(false);
    const [isFocused, setIsFocused] = React.useState(false);

    const handleFocus = React.useCallback(
      (e: any) => {
        setIsFocused(true);
        onFocus?.(e);
      },
      [onFocus]
    );

    const handleBlur = React.useCallback(
      (e: any) => {
        setIsFocused(false);
        onBlur?.(e);
      },
      [onBlur]
    );

    const actualSecureTextEntry = isPassword
      ? !isPasswordVisible
      : secureTextEntry;

    // Default autofill / autocomplete to safe non-credential behavior monorepo-wide
    // Passwords default to current-password; non-passwords strictly default to 'one-time-code' on web (bypasses Chrome credential autofill) and 'off' on native
    const effectiveAutoComplete = isPassword
      ? (autoComplete ?? 'current-password')
      : (Platform.OS === 'web'
          ? (autoComplete && autoComplete !== 'off' ? autoComplete : ('one-time-code' as any))
          : (autoComplete ?? 'off'));

    const effectiveTextContentType = isPassword
      ? (textContentType ?? 'password')
      : (textContentType ?? 'none');

    const effectiveImportantForAutofill = isPassword
      ? (importantForAutofill ?? 'yes')
      : (importantForAutofill ?? 'no');

    const effectiveAutoCorrect = autoCorrect ?? false;
    const effectiveSpellCheck = spellCheck ?? false;

    // Automatically infer inputMode from keyboardType when not explicitly provided
    const effectiveInputMode = inputMode ?? (
      keyboardType === 'decimal-pad' ? 'decimal' :
      keyboardType === 'numeric' || keyboardType === 'number-pad' ? 'numeric' :
      keyboardType === 'email-address' ? 'email' :
      keyboardType === 'phone-pad' ? 'tel' :
      keyboardType === 'url' ? 'url' :
      undefined
    );

    const webSecurityProps = Platform.OS === 'web' && !isPassword && effectiveAutoComplete !== 'email'
      ? {
          name: (props as any).name || 'custom_input_field',
          id: (props as any).id || (props as any).name || 'custom_input_field',
          dataSet: {
            lpignore: 'true',
            '1p-ignore': 'true',
            formType: 'other',
            ...((props as any).dataSet || {}),
          },
        }
      : {};

    const hasError = Boolean(error);
    const isSuccessValid = Boolean(isSuccess) && !hasError;
    const errorMessage = typeof error === 'string' && error.trim().length > 0 ? error : undefined;

    const activeBorderColor = hasError
      ? '#ef4444'
      : isSuccessValid
      ? (isDark ? 'rgba(52, 211, 153, 0.7)' : 'rgba(16, 185, 129, 0.7)')
      : (focusBorderColor || (isDark ? 'rgba(56, 189, 248, 0.65)' : 'rgba(2, 132, 199, 0.55)'));

    const inactiveBorderColor = hasError
      ? (isDark ? 'rgba(248, 113, 113, 0.75)' : 'rgba(238, 0, 0, 0.65)')
      : isSuccessValid
      ? (isDark ? 'rgba(52, 211, 153, 0.55)' : 'rgba(16, 185, 129, 0.55)')
      : (isDark ? '#2c2c2c' : '#e5e5e5');

    const effectiveBorderColor = isFocused ? activeBorderColor : inactiveBorderColor;
    const inputBackgroundColor = isDark ? '#141414' : '#fafafa';
    const resolvedInputBackgroundColor =
      surface === 'elevated' ? theme.colors.canvasElevated : inputBackgroundColor;
    const effectiveInputBg = isSuccessValid
      ? (isDark ? 'rgba(16, 185, 129, 0.08)' : 'rgba(16, 185, 129, 0.05)')
      : hasError
      ? (isDark ? 'rgba(239, 68, 68, 0.08)' : 'rgba(239, 68, 68, 0.03)')
      : isFocused
      ? theme.colors.canvasElevated
      : resolvedInputBackgroundColor;
    const inputTextColor = theme.colors.ink;
    const effectivePlaceholderColor = placeholderTextColor || (isDark ? '#737373' : '#8f8f8f');

    const resolvedInputStyle = React.useMemo(() => {
      const baseStyle: any = {
        backgroundColor: effectiveInputBg,
        color: inputTextColor,
        borderColor: effectiveBorderColor,
        borderWidth: 1,
        borderRadius: radiusNumeric.md,
        paddingHorizontal: 14,
        ...(Platform.OS !== 'web'
          ? {
              flex: 1,
              width: '100%',
              minWidth: 0,
            }
          : {}),
        ...(props.multiline
          ? {
              minHeight: 92,
              paddingTop: 10,
              paddingBottom: 10,
              textAlignVertical: 'top',
            }
          : {
              minHeight: 46,
              paddingVertical: 10,
              textAlignVertical: 'center',
              ...(Platform.OS === 'android' ? { includeFontPadding: false } : {}),
            }),
        ...(leftIcon ? { paddingLeft: 42 } : {}),
        ...(isPassword ? { paddingRight: 48 } : rightIcon ? { paddingRight: 42 } : {}),
        ...(props.editable === false ? { opacity: 0.6, backgroundColor: isDark ? '#1a1a1a' : '#f5f5f5' } : {}),
      };

      if (Platform.OS === 'web') {
        baseStyle.outlineStyle = 'none';
        baseStyle.outline = 'none';
        if (isFocused) {
          baseStyle.boxShadow = hasError
            ? '0 0 0 2px rgba(239, 68, 68, 0.16)'
            : isSuccessValid
            ? '0 0 0 2px rgba(16, 185, 129, 0.16)'
            : isDark
            ? '0 0 0 2px rgba(56, 189, 248, 0.16)'
            : '0 0 0 2px rgba(2, 132, 199, 0.12)';
        }
      }

      return [baseStyle, bodyStyle, style];
    }, [
      effectiveInputBg,
      inputTextColor,
      effectiveBorderColor,
      props.multiline,
      leftIcon,
      rightIcon,
      isPassword,
      props.editable,
      isDark,
      isFocused,
      hasError,
      isSuccessValid,
      bodyStyle,
      style,
    ]);

    return (
      <View
        style={Platform.OS !== 'web' ? [nativeInputStyles.container, label ? nativeInputStyles.containerWithLabel : undefined, containerStyle] : containerStyle}
        className={Platform.OS === 'web' ? cn('w-full', label && 'mb-3', containerClassName) : containerClassName}
      >
        {label && (
          <View
            className={Platform.OS === 'web' ? 'flex-row items-center mb-1.5' : undefined}
            style={nativeInputStyles.labelRow}
          >
            {typeof label === 'string' ? (
              <Text
                variant="label"
                weight="medium"
                style={{ color: isDark ? '#fafafa' : '#171717' }}
              >
                {required ? label.replace(/\s*\*+$/, '') : label}
              </Text>
            ) : (
              label
            )}
            {required && (
              <Text
                variant="label"
                weight="semibold"
                style={{ color: isDark ? '#f87171' : '#ee0000', marginLeft: 4 }}
              >
                *
              </Text>
            )}
          </View>
        )}
        <View
          className={Platform.OS === 'web' ? 'relative flex-row items-center w-full' : undefined}
          style={Platform.OS !== 'web' ? nativeInputStyles.inputRow : undefined}
        >
          {leftIcon && (
            <View
              className={Platform.OS === 'web' ? 'absolute left-3 z-10 items-center justify-center pointer-events-none' : undefined}
              pointerEvents="none"
              style={Platform.OS !== 'web' ? nativeInputStyles.leftIconWrap : undefined}
            >
              {leftIcon}
            </View>
          )}
          <TextInput
            ref={ref}
            secureTextEntry={actualSecureTextEntry}
            autoComplete={effectiveAutoComplete}
            textContentType={effectiveTextContentType}
            importantForAutofill={effectiveImportantForAutofill}
            autoCorrect={effectiveAutoCorrect}
            spellCheck={effectiveSpellCheck}
            keyboardType={keyboardType}
            inputMode={effectiveInputMode}
            placeholderTextColor={effectivePlaceholderColor}
            aria-autocomplete="none"
            onFocus={handleFocus}
            onBlur={handleBlur}
            {...webSecurityProps}
            className={
              Platform.OS === 'web'
                ? cn(
                    'web:flex min-h-[46px] w-full rounded-xl border px-3.5 text-base file:border-0 file:bg-transparent file:text-sm file:font-medium web:outline-none web:focus:outline-none web:focus-visible:outline-none web:transition-[border-color,box-shadow] web:duration-150',
                    leftIcon && 'pl-10',
                    isPassword ? 'pr-12' : rightIcon && 'pr-10',
                    hasError && 'border-destructive',
                    props.editable === false && 'opacity-50 web:cursor-not-allowed',
                    className
                  )
                : className
            }
            placeholderClassName={
              Platform.OS === 'web' ? cn('text-muted-foreground', placeholderClassName) : undefined
            }
            style={resolvedInputStyle}
            {...props}
          />
          {isPassword ? (
            <Pressable
              onPress={() => setIsPasswordVisible((prev) => !prev)}
              className={Platform.OS === 'web' ? 'absolute right-3 z-10 items-center justify-center p-1' : undefined}
              style={nativeInputStyles.passwordBtn}
              hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
              accessibilityRole="button"
              accessibilityLabel={isPasswordVisible ? 'Hide password' : 'Show password'}
            >
              {isPasswordVisible ? (
                <EyeOff size={18} color={isDark ? '#9ca3af' : '#888888'} />
              ) : (
                <Eye size={18} color={isDark ? '#9ca3af' : '#888888'} />
              )}
            </Pressable>
          ) : rightIcon ? (
            <View
              className={Platform.OS === 'web' ? 'absolute right-3 z-10 items-center justify-center' : undefined}
              style={nativeInputStyles.rightIconWrap}
            >
              {rightIcon}
            </View>
          ) : null}
        </View>
        {errorMessage ? (
          <Text
            variant="caption"
            weight="medium"
            style={{ color: isDark ? '#f87171' : '#ee0000', marginTop: 4 }}
          >
            {errorMessage}
          </Text>
        ) : helperText ? (
          <Text
            variant="caption"
            style={{ color: isDark ? '#a1a1aa' : '#737373', marginTop: 4 }}
          >
            {helperText}
          </Text>
        ) : null}
      </View>
    );
  }
);

const nativeInputStyles = StyleSheet.create({
  container: {
    width: '100%',
  },
  containerWithLabel: {
    marginBottom: 12,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 6,
  },
  inputRow: {
    position: 'relative',
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
    minWidth: 0,
  },
  leftIconWrap: {
    position: 'absolute',
    left: 14,
    top: 0,
    bottom: 0,
    zIndex: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rightIconWrap: {
    position: 'absolute',
    right: 12,
    top: 0,
    bottom: 0,
    zIndex: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  passwordBtn: {
    position: 'absolute',
    right: 2,
    top: 0,
    bottom: 0,
    zIndex: 10,
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 44, minHeight: 44,
  },
});

Input.displayName = 'Input';

export { Input };
export default Input;
