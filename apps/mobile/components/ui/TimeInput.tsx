/**
 * ReachInternational Mobile — Native Time Input Primitive
 * Separate Hours (1-12) & Minutes (0-60, auto-0) fields with AM/PM toggle and inline validation.
 * Connected to canonical Material 3 TimePickerDialog with dial and input modes.
 */

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  View,
  TextInput,
  StyleSheet,
  Platform,
  type LayoutChangeEvent,
  type ViewStyle,
} from 'react-native';
import Animated, {
  ReduceMotion,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { DARK_THEME, useThemeColors } from './ThemeProvider';
import { Text, useTypeStyle } from './Text';
import { haptics } from '../../lib/haptics';
import { useReducedMotion } from '../../lib/preferences/useReducedMotion';
import { Pressable } from './touch/Pressable';
import { Clock } from './icon';
import { TimePickerDialog } from './TimePickerDialog';
import { radiusNumeric } from '@reachinternational/design-tokens';

export interface TimeInputProps {
  label?: string;
  value?: string;
  onChangeText?: (value: string) => void;
  onChange?: (value: string) => void;
  onErrorChange?: (hasError: boolean) => void;
  required?: boolean;
  disabled?: boolean;
  containerStyle?: ViewStyle;
  error?: string;
  isInvalid?: boolean;
  hideErrorMessage?: boolean;
  helperText?: string;
  /** Layout arrangement of the AM/PM toggle relative to time picker box. Defaults to "side-by-side" matching web viewport. */
  toggleLayout?: 'stacked' | 'side-by-side';
  /** Whether to show the interactive clock picker icon on the right side. Defaults to true. */
  showClockPicker?: boolean;
  surface?: 'canvas' | 'elevated';
}

/**
 * Parses any incoming time string into { hour: string, minute: string, period: 'AM' | 'PM' }
 */
function parseTimeString(timeStr?: string | null): {
  hour: string;
  minute: string;
  period: 'AM' | 'PM';
} {
  if (!timeStr || !timeStr.trim()) {
    return { hour: '', minute: '', period: 'AM' };
  }

  const clean = timeStr.trim().toUpperCase();

  // Match 12-hour with AM/PM (e.g. "08:00 AM", "010:030 AM", "8:30PM", "8:00")
  const ampmMatch = clean.match(/^(\d{1,3}):(\d{1,3})(?::\d{2})?\s*(AM|PM)?$/i);
  if (ampmMatch) {
    const rawH = parseInt(ampmMatch[1], 10);
    const rawM = parseInt(ampmMatch[2], 10);
    const p = (ampmMatch[3] || 'AM').toUpperCase() as 'AM' | 'PM';

    let hStr = '';
    if (!isNaN(rawH)) {
      if (rawH >= 1 && rawH <= 12) {
        hStr = String(rawH).padStart(2, '0');
      } else {
        hStr = String(rawH);
      }
    }

    let mStr = '00';
    if (!isNaN(rawM)) {
      if (rawM >= 0 && rawM <= 60) {
        mStr = String(rawM).padStart(2, '0');
      } else {
        mStr = String(rawM);
      }
    }

    return { hour: hStr, minute: mStr, period: p === 'PM' ? 'PM' : 'AM' };
  }

  // Match 24-hour format (e.g. "14:30", "06:00:00")
  const match24 = clean.match(/^(\d{1,3}):(\d{1,3})(?::\d{2})?$/);
  if (match24) {
    let hours = parseInt(match24[1], 10);
    const rawM = parseInt(match24[2], 10);
    const period: 'AM' | 'PM' = hours >= 12 ? 'PM' : 'AM';
    hours = hours % 12;
    if (hours === 0) hours = 12;
    return {
      hour: String(hours).padStart(2, '0'),
      minute: String(isNaN(rawM) ? 0 : rawM).padStart(2, '0'),
      period,
    };
  }

  return { hour: '', minute: '', period: 'AM' };
}

function resolveTypedDigits(rawValue: string, previousDigits: string, maxDigits: number = 2): string {
  const digits = rawValue.replace(/\D/g, '');
  if (digits === '') return '';
  if (digits.length <= maxDigits) return digits;

  if (digits.length === maxDigits + 1 && previousDigits.length === maxDigits) {
    if (digits.startsWith(previousDigits)) {
      return digits.slice(-1);
    }
    if (digits.endsWith(previousDigits)) {
      return digits.slice(0, 1);
    }
  }

  return digits.slice(-maxDigits);
}

export const TimeInput: React.FC<TimeInputProps> = ({
  label,
  value,
  onChangeText,
  onChange,
  onErrorChange,
  required = false,
  disabled = false,
  containerStyle,
  error: externalError,
  isInvalid = false,
  hideErrorMessage = false,
  helperText,
  toggleLayout = 'side-by-side',
  showClockPicker = true,
  surface = 'canvas',
}) => {
  const colors = useThemeColors();
  const isDark = colors === DARK_THEME.colors;

  const parsed = useMemo(() => parseTimeString(value), [value]);
  const [hour, setHour] = useState<string>(parsed.hour);
  const [minute, setMinute] = useState<string>(parsed.minute);
  const [period, setPeriod] = useState<'AM' | 'PM'>(parsed.period);
  const [touched, setTouched] = useState<boolean>(false);

  // Material 3 Time Picker Dialog State
  const [isClockModalOpen, setIsClockModalOpen] = useState<boolean>(false);
  const lastEmittedRef = useRef<string | null>(null);

  // Sync internal state ONLY if external value genuinely changes (not from our own onChange echo)
  useEffect(() => {
    const incoming = value ?? '';
    if (lastEmittedRef.current !== null && incoming === lastEmittedRef.current) {
      return;
    }
    lastEmittedRef.current = incoming;
    const current = parseTimeString(incoming);
    setHour(current.hour);
    setMinute(current.minute);
    setPeriod(current.period);
  }, [value]);

  // Validation
  const validation = useMemo(() => {
    const trimmedH = hour.trim();
    const trimmedM = minute.trim();

    let hourErr: string | null = null;
    let minuteErr: string | null = null;

    if (!trimmedH) {
      if (required || touched) {
        hourErr = 'Hour is required';
      }
    } else {
      const hNum = parseInt(trimmedH, 10);
      if (isNaN(hNum) || hNum < 1 || hNum > 12) {
        hourErr = 'Hour must be 1–12';
      }
    }

    if (trimmedM !== '') {
      const mNum = parseInt(trimmedM, 10);
      if (isNaN(mNum) || mNum < 0 || mNum > 59) {
        minuteErr = 'Minute must be 0–59';
      }
    }

    const hasInternalError = Boolean(hourErr || minuteErr);
    const hasError = hasInternalError || Boolean(externalError) || Boolean(isInvalid);
    const errorMessage = (!hideErrorMessage && (externalError || hourErr || minuteErr)) || null;

    return {
      hourError: hourErr,
      minuteError: minuteErr,
      hasError,
      errorMessage,
    };
  }, [hour, minute, required, touched, externalError, isInvalid, hideErrorMessage]);

  useEffect(() => {
    onErrorChange?.(validation.hasError);
  }, [validation.hasError, onErrorChange]);

  const emitFormattedTime = useCallback(
    (newHour: string, newMinute: string, newPeriod: 'AM' | 'PM') => {
      const trimmedH = newHour.trim();
      const trimmedM = newMinute.trim();

      if (!trimmedH) {
        lastEmittedRef.current = '';
        onChangeText?.('');
        onChange?.('');
        return;
      }

      const hNum = parseInt(trimmedH, 10);
      if (isNaN(hNum) || hNum < 1 || hNum > 12) {
        return;
      }

      let mNum = 0;
      if (trimmedM !== '') {
        mNum = parseInt(trimmedM, 10);
        if (isNaN(mNum) || mNum < 0 || mNum > 59) {
          return;
        }
      }

      const formattedH = String(hNum).padStart(2, '0');
      const formattedM = String(mNum).padStart(2, '0');
      const formattedTime = `${formattedH}:${formattedM} ${newPeriod}`;
      lastEmittedRef.current = formattedTime;
      onChangeText?.(formattedTime);
      onChange?.(formattedTime);
    },
    [onChangeText, onChange]
  );

  const handleHourChange = (val: string) => {
    setTouched(true);
    const sanitized = resolveTypedDigits(val, hour, 2);

    if (sanitized === '') {
      setHour('');
      emitFormattedTime('', minute, period);
      return;
    }

    setHour(sanitized);
    emitFormattedTime(sanitized, minute, period);

    if (sanitized.length === 2) {
      const num = parseInt(sanitized, 10);
      if (!isNaN(num) && num >= 1 && num <= 12) {
        minuteInputRef.current?.focus();
      }
    }
  };

  const handleHourBlur = () => {
    setTouched(true);
    const trimmedH = hour.trim();
    if (trimmedH) {
      const hNum = parseInt(trimmedH, 10);
      if (!isNaN(hNum)) {
        if (hNum >= 1 && hNum <= 12) {
          const padded = String(hNum).padStart(2, '0');
          setHour(padded);
          emitFormattedTime(padded, minute, period);
        } else {
          setHour(trimmedH);
        }
      }
    }
  };

  const handleMinuteChange = (val: string) => {
    setTouched(true);
    const sanitized = resolveTypedDigits(val, minute, 2);

    if (sanitized === '') {
      setMinute('');
      emitFormattedTime(hour, '', period);
      return;
    }

    setMinute(sanitized);
    emitFormattedTime(hour, sanitized, period);
  };

  const handleMinuteBlur = () => {
    setTouched(true);
    const trimmedM = minute.trim();
    if (trimmedM === '') {
      setMinute('00');
      emitFormattedTime(hour, '00', period);
    } else {
      const mNum = parseInt(trimmedM, 10);
      if (!isNaN(mNum)) {
        if (mNum >= 0 && mNum <= 59) {
          const padded = String(mNum).padStart(2, '0');
          setMinute(padded);
          emitFormattedTime(hour, padded, period);
        } else {
          setMinute(trimmedM);
        }
      }
    }
  };

  const handlePeriodChange = (newPeriod: 'AM' | 'PM') => {
    haptics.select();
    setTouched(true);
    setPeriod(newPeriod);
    emitFormattedTime(hour, minute, newPeriod);
  };

  // Clock Dialog Handlers
  const handleOpenClockModal = () => {
    haptics.select();
    setIsClockModalOpen(true);
  };

  const handleConfirmClockDialog = (selected: {
    hour: number;
    minute: number;
    period: 'AM' | 'PM';
    formatted: string;
  }) => {
    const finalH = String(selected.hour).padStart(2, '0');
    const finalM = String(selected.minute).padStart(2, '0');
    setHour(finalH);
    setMinute(finalM);
    setPeriod(selected.period);
    setTouched(true);
    emitFormattedTime(finalH, finalM, selected.period);
    setIsClockModalOpen(false);
  };

  const hourInputRef = useRef<any>(null);
  const minuteInputRef = useRef<any>(null);
  const prefersReducedMotion = useReducedMotion();
  const [periodTrackW, setPeriodTrackW] = useState(0);
  const periodPillX = useSharedValue(3);
  const periodPillReady = useRef(false);

  const periodPadding = 3;
  const periodBorder = 1;
  const periodSegmentW =
    periodTrackW > (periodPadding + periodBorder) * 2
      ? (periodTrackW - (periodPadding + periodBorder) * 2) / 2
      : 0;

  useEffect(() => {
    if (periodSegmentW <= 0) return;
    const targetX = periodPadding + (period === 'PM' ? periodSegmentW : 0);
    cancelAnimation(periodPillX);
    if (!periodPillReady.current || prefersReducedMotion) {
      periodPillX.set(targetX);
      periodPillReady.current = true;
    } else {
      periodPillX.set(
        withSpring(targetX, {
          stiffness: 420,
          damping: 32,
          mass: 0.75,
          reduceMotion: ReduceMotion.System,
        })
      );
    }
  }, [period, periodSegmentW, prefersReducedMotion, periodPillX]);

  const handlePeriodTrackLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const w = e.nativeEvent.layout.width;
      if (w > 0 && Math.abs(w - periodTrackW) > 0.5) {
        setPeriodTrackW(w);
      }
    },
    [periodTrackW]
  );

  const periodPillAnimStyle = useAnimatedStyle(() => {
    'worklet';
    return {
      width: Math.max(0, periodSegmentW),
      opacity: periodSegmentW > 0 ? 1 : 0,
      transform: [{ translateX: periodPillX.get() }],
    };
  });

  const containerBorderColor = validation.hasError
    ? '#ef4444'
    : colors.hairline;

  const shellBg =
    surface === 'elevated'
      ? colors.canvasElevated
      : isDark
      ? '#141414'
      : '#fafafa';
  const periodCapsuleBg =
    surface === 'elevated'
      ? colors.hairlineSoft
      : isDark
      ? '#141414'
      : '#f4f4f5';

  const monoStyle = useTypeStyle('mono');

  return (
    <View style={[styles.container, containerStyle]}>
      {label && (
        <View style={styles.labelRow}>
          <Text variant="label" style={{ color: isDark ? '#ffffff' : '#0f172a' }}>
            {label}
            {required && <Text variant="label" style={{ color: '#ef4444' }}> *</Text>}
          </Text>
        </View>
      )}

      {/* Time Picker Controls: Time Box and Separate AM/PM Toggle */}
      <View
        style={[
          toggleLayout === 'side-by-side' ? styles.sideBySideRow : styles.stackedCol,
        ]}
      >
        {/* 1. Time Picker Shell: Digits and Interactive Clock Button */}
        <View
          style={[
            styles.timeBoxShell,
            toggleLayout === 'side-by-side' && { flex: 1 },
            {
              backgroundColor: shellBg,
              borderColor: containerBorderColor,
            },
          ]}
        >
          <View style={styles.digitalCluster}>
            <TextInput
              ref={hourInputRef}
              keyboardType="number-pad"
              inputMode="numeric"
              autoComplete="off"
              textContentType="none"
              importantForAutofill="no"
              autoCorrect={false}
              spellCheck={false}
              aria-autocomplete="none"
              maxLength={3}
              value={hour}
              onChangeText={handleHourChange}
              onBlur={handleHourBlur}
              placeholder="08"
              placeholderTextColor={isDark ? '#71717a' : '#9ca3af'}
              editable={!disabled}
              selectTextOnFocus
              style={[
                styles.digitInput,
                monoStyle,
                { color: isDark ? '#f8fafc' : '#0f172a' },
              ]}
            />

            <Text variant="mono" style={{ color: isDark ? '#71717a' : '#9ca3af', paddingHorizontal: 2 }}>:</Text>

            <TextInput
              ref={minuteInputRef}
              keyboardType="number-pad"
              inputMode="numeric"
              autoComplete="off"
              textContentType="none"
              importantForAutofill="no"
              autoCorrect={false}
              spellCheck={false}
              aria-autocomplete="none"
              maxLength={3}
              value={minute}
              onChangeText={handleMinuteChange}
              onBlur={handleMinuteBlur}
              placeholder="00"
              placeholderTextColor={isDark ? '#71717a' : '#9ca3af'}
              editable={!disabled}
              selectTextOnFocus
              style={[
                styles.digitInput,
                monoStyle,
                { color: isDark ? '#f8fafc' : '#0f172a' },
              ]}
            />
          </View>

          {/* Interactive Clock Icon on the Right */}
          {showClockPicker && (
            <Pressable
              variant="iconButton"
              haptic="select"
              hitSlopToMin48
              disabled={disabled}
              onPress={handleOpenClockModal}
              accessibilityRole="button"
              accessibilityLabel={`Select ${label || 'time'} from clock`}
              style={styles.clockIconBtn}
            >
              <Clock size={16} color={isDark ? '#38bdf8' : '#0284c7'} />
            </Pressable>
          )}
        </View>

        {/* 2. Smooth Sliding AM/PM Segmented Switcher */}
        <View
          onLayout={handlePeriodTrackLayout}
          style={[
            styles.periodContainer,
            toggleLayout === 'side-by-side' ? styles.periodContainerSide : styles.periodContainerStacked,
            {
              borderColor: colors.hairline,
              backgroundColor: periodCapsuleBg,
            },
          ]}
        >
          <Animated.View
            pointerEvents="none"
            style={[
              styles.periodSlidingPill,
              {
                backgroundColor: isDark ? '#0ea5e9' : '#0284c7',
              },
              periodPillAnimStyle,
            ]}
          />

          <Pressable
            variant="segmentedOption"
            haptic="select"
            disabled={disabled}
            onPress={() => handlePeriodChange('AM')}
            accessibilityRole="button"
            accessibilityLabel="Select AM"
            style={[
              styles.periodBtn,
              periodSegmentW <= 0 &&
                period === 'AM' && {
                  backgroundColor: isDark ? '#0ea5e9' : '#0284c7',
                },
            ]}
          >
            <Text
              variant="label"
              weight={period === 'AM' ? 'semibold' : 'medium'}
              style={{
                color: period === 'AM' ? '#ffffff' : colors.mute,
              }}
            >
              AM
            </Text>
          </Pressable>

          <Pressable
            variant="segmentedOption"
            haptic="select"
            disabled={disabled}
            onPress={() => handlePeriodChange('PM')}
            accessibilityRole="button"
            accessibilityLabel="Select PM"
            style={[
              styles.periodBtn,
              periodSegmentW <= 0 &&
                period === 'PM' && {
                  backgroundColor: isDark ? '#0ea5e9' : '#0284c7',
                },
            ]}
          >
            <Text
              variant="label"
              weight={period === 'PM' ? 'semibold' : 'medium'}
              style={{
                color: period === 'PM' ? '#ffffff' : colors.mute,
              }}
            >
              PM
            </Text>
          </Pressable>
        </View>
      </View>

      {/* Inline Validation Error Message (Micro size) */}
      {validation.errorMessage ? (
        <Text variant="micro" style={[styles.errorText, { color: '#ef4444' }]}>
          {validation.errorMessage}
        </Text>
      ) : helperText ? (
        <Text variant="micro" style={[styles.helperText, { color: colors.mute }]}>
          {helperText}
        </Text>
      ) : null}

      {/* Canonical Material 3 Time Picker Dialog */}
      {showClockPicker && (
        <TimePickerDialog
          visible={isClockModalOpen}
          initialTime={{
            hour: parseInt(hour, 10) || 8,
            minute: parseInt(minute, 10) || 0,
            period,
          }}
          helpText={label ? `Select ${label}` : undefined}
          onConfirm={handleConfirmClockDialog}
          onClose={() => setIsClockModalOpen(false)}
        />
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    marginBottom: 10,
    width: '100%',
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 5,
  },
  stackedCol: {
    flexDirection: 'column',
    width: '100%',
    gap: 6,
  },
  sideBySideRow: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
    gap: 8,
  },
  timeBoxShell: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minWidth: 0,
    height: 46,
    paddingLeft: 12,
    paddingRight: 6,
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
  },
  digitalCluster: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    flexShrink: 1,
  },
  digitInput: {
    textAlign: 'center',
    width: 34,
    height: 38,
    padding: 0,
    fontVariant: ['tabular-nums'],
    ...Platform.select({
      web: {
        outlineStyle: 'none',
      } as any,
    }),
  },
  clockIconBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  periodContainer: {
    flexDirection: 'row',
    position: 'relative',
    borderWidth: 1,
    borderRadius: radiusNumeric.md,
    padding: 3,
    alignItems: 'center',
    overflow: 'hidden',
  },
  periodSlidingPill: {
    position: 'absolute',
    left: 0,
    top: 3,
    bottom: 3,
    borderRadius: 9,
    zIndex: 0,
    ...Platform.select({
      ios: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 1 },
        shadowOpacity: 0.12,
        shadowRadius: 2,
      },
      web: {
        boxShadow: '0 1px 2px rgba(0, 0, 0, 0.10)',
      } as any,
      default: {},
    }),
  },
  periodContainerStacked: {
    width: '100%',
    height: 44,
  },
  periodContainerSide: {
    height: 46,
    minWidth: 96,
  },
  periodBtn: {
    flex: 1,
    height: '100%',
    minHeight: 34,
    minWidth: 44,
    paddingHorizontal: 10,
    borderRadius: 9,
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 1,
  },
  errorText: {
    marginTop: 3,
  },
  helperText: {
    marginTop: 3,
  },
});
