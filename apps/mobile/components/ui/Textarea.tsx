import { cn } from '@/lib/utils';
import * as React from 'react';
import { Platform, StyleSheet, TextInput, View } from 'react-native';
import { DARK_THEME, LIGHT_THEME, useIsDark } from '../../lib/theming';
import { Text, useTypeStyle } from './Text';
import { radiusNumeric } from '@reachinternational/design-tokens';

export type TextareaProps = React.ComponentPropsWithoutRef<typeof TextInput> & {
  placeholderClassName?: string;
  label?: string;
};

const NATIVE_BASE = StyleSheet.create({
  input: {
    minHeight: 80,
    width: '100%',
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  labelWrap: {
    width: '100%',
    gap: 6,
  },
  disabled: {
    opacity: 0.5,
  },
});

const Textarea = React.forwardRef<React.ElementRef<typeof TextInput>, TextareaProps>(
  (
    {
      className,
      label,
      multiline = true,
      numberOfLines = Platform.select({ web: 3, native: 4 }),
      placeholderClassName: _placeholderClassName,
      autoComplete = 'off',
      textContentType = 'none',
      importantForAutofill = 'no',
      autoCorrect = false,
      spellCheck = false,
      placeholderTextColor,
      style,
      ...props
    },
    ref
  ) => {
    const isDark = useIsDark();
    const colors = isDark ? DARK_THEME.colors : LIGHT_THEME.colors;
    const bodyStyle = useTypeStyle('body');

    const inputNode = (
      <TextInput
        ref={ref}
        autoComplete={autoComplete}
        textContentType={textContentType}
        importantForAutofill={importantForAutofill}
        autoCorrect={autoCorrect}
        spellCheck={spellCheck}
        aria-autocomplete="none"
        className={
          Platform.OS === 'web'
            ? cn(
                'flex min-h-20 w-full flex-row rounded-lg border px-3 py-2 text-base shadow-sm shadow-black/5 md:text-sm',
                'outline-none focus:outline-none focus-visible:outline-none disabled:cursor-not-allowed',
                props.editable === false && 'opacity-50',
                className
              )
            : className
        }
        style={[
          NATIVE_BASE.input,
          {
            backgroundColor: isDark ? '#141414' : '#ffffff',
            color: colors.ink,
            borderColor: colors.hairline,
          },
          props.editable === false && NATIVE_BASE.disabled,
          bodyStyle,
          Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : null,
          style,
        ]}
        placeholderTextColor={placeholderTextColor || colors.mute}
        multiline={multiline}
        numberOfLines={numberOfLines}
        textAlignVertical="top"
        {...props}
      />
    );

    if (!label) return inputNode;

    return (
      <View style={NATIVE_BASE.labelWrap}>
        <Text variant="caption" weight="semibold" style={{ color: colors.ink }}>
          {label}
        </Text>
        {inputNode}
      </View>
    );
  }
);

Textarea.displayName = 'Textarea';

export { Textarea };
