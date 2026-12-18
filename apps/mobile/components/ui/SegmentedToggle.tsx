/**
 * ReachInternational Mobile — Canonical SegmentedToggle & SegmentedControl
 * Re-exports the Reanimated UI-thread sliding ToggleSwitch primitive while preserving
 * backward-compatible types and helper styles across the monorepo.
 */

import { StyleSheet } from 'react-native';
import {
  ToggleSwitch,
  type ToggleSwitchOption,
  type ToggleSwitchProps,
  type ToggleSwitchSize,
  type ToggleSwitchTone,
  areToggleSwitchPropsEqual,
} from './ToggleSwitch';

export type SegmentedToggleItem<T extends string = string> = ToggleSwitchOption<T>;
export type SegmentedToggleProps<T extends string = string> = ToggleSwitchProps<T>;
export type SegmentedToggleSize = ToggleSwitchSize;
export type SegmentedToggleTone = ToggleSwitchTone;

export const areSegmentedTogglePropsEqual = areToggleSwitchPropsEqual;

export const SegmentedToggle = ToggleSwitch;
export const SegmentedControl = ToggleSwitch;

export type SegmentedControlProps<T extends string = string> = ToggleSwitchProps<T>;
export type SegmentedControlItem<T extends string = string> = ToggleSwitchOption<T>;
export type SegmentedControlSize = ToggleSwitchSize;

export const segmentedToggleStyles = StyleSheet.create({
  container: {
    width: '100%',
  },
  scrollContent: {
    alignSelf: 'flex-start',
  },
  itemInline: {
    minWidth: 64,
  },
});

export default SegmentedToggle;
