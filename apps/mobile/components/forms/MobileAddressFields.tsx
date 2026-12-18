import React, { useMemo } from 'react';
import { View, StyleSheet, useWindowDimensions, type ViewStyle } from 'react-native';
import { Input } from '../ui/Input';
import { SearchableSelect, type SelectOption } from '../ui/SearchableSelect';
import { useTheme } from '../ui/ThemeProvider';
import { INDIAN_STATES } from '@reachinternational/utils';
import { MapPin } from '../ui/icon';

export interface MobileAddressFieldsProps {
  street: string;
  city: string;
  district: string;
  stateName: string;
  stateId?: string | number | null;
  onStreetChange: (val: string) => void;
  onCityChange: (val: string) => void;
  onDistrictChange: (val: string) => void;
  onStateChange: (stateId: number, stateName: string) => void;
  errors?: {
    street?: string;
    city?: string;
    district?: string;
    state?: string;
  };
  required?: boolean;
  disabled?: boolean;
  style?: ViewStyle;
  idPrefix?: string;
  fieldSurface?: 'canvas' | 'elevated';
}

export const MobileAddressFields: React.FC<MobileAddressFieldsProps> = ({
  street,
  city,
  district,
  stateName,
  stateId,
  onStreetChange,
  onCityChange,
  onDistrictChange,
  onStateChange,
  errors = {},
  required = true,
  disabled = false,
  style,
  fieldSurface = 'canvas',
}) => {
  const { isDark } = useTheme();
  const { width: windowWidth } = useWindowDimensions();
  const isWide = windowWidth >= 641;

  // Canonical Indian states mapped to SelectOption
  const stateOptions = useMemo<SelectOption[]>(() => {
    return INDIAN_STATES.map((s) => ({
      value: String(s.id),
      label: s.name,
    }));
  }, []);

  // Determine current active state value
  const currentStateValue = useMemo(() => {
    if (stateId !== null && stateId !== undefined && String(stateId).trim() !== '') {
      return String(stateId);
    }
    if (stateName && stateName.trim()) {
      const match = INDIAN_STATES.find(
        (s) => s.name.toLowerCase() === stateName.trim().toLowerCase()
      );
      if (match) return String(match.id);
    }
    return '';
  }, [stateId, stateName]);

  const iconColor = isDark ? '#737373' : '#9ca3af';
  const noBottomMarginStyle = fieldSurface === 'elevated' ? styles.noBottomMargin : undefined;

  return (
    <View style={[styles.container, fieldSurface === 'elevated' && styles.elevatedGap, style]}>
      {/* 1. Street Address */}
      <Input
        label="Street / Building / Locality Address"
        placeholder="e.g. Plot No. 42, MIDC, Chakan"
        value={street}
        onChangeText={onStreetChange}
        editable={!disabled}
        required={required}
        surface={fieldSurface}
        containerStyle={noBottomMarginStyle}
        error={errors.street}
        leftIcon={<MapPin size={16} color={iconColor} />}
      />

      {/* 2. City / Town / Village | 3. District | 4. State */}
      <View style={isWide ? styles.wideRow : styles.stackedCol}>
        <View style={isWide ? styles.wideCol : undefined}>
          <Input
            label="City / Town / Village"
            placeholder="e.g. Pune"
            value={city}
            onChangeText={onCityChange}
            editable={!disabled}
            required={required}
            surface={fieldSurface}
            containerStyle={noBottomMarginStyle}
            error={errors.city}
            leftIcon={<MapPin size={16} color={iconColor} />}
          />
        </View>

        <View style={isWide ? styles.wideCol : undefined}>
          <Input
            label="District"
            placeholder="e.g. Pune"
            value={district}
            onChangeText={onDistrictChange}
            editable={!disabled}
            required={required}
            surface={fieldSurface}
            containerStyle={noBottomMarginStyle}
            error={errors.district}
            leftIcon={<MapPin size={16} color={iconColor} />}
          />
        </View>

        <View style={isWide ? styles.wideCol : undefined}>
          <SearchableSelect
            label="State"
            required={required}
            options={stateOptions}
            value={currentStateValue}
            onChange={(val, opt) => {
              const matched = INDIAN_STATES.find((s) => String(s.id) === val);
              if (matched) {
                onStateChange(matched.id, matched.name);
              } else if (opt) {
                onStateChange(Number(val) || 0, opt.label);
              }
            }}
            placeholder="Select state..."
            leftIcon={<MapPin size={16} color={iconColor} />}
            error={errors.state}
            disabled={disabled}
            searchable
            searchPlaceholder="Search state name..."
            presentation="dropdown"
            surface={fieldSurface}
            containerStyle={{ marginBottom: 0, zIndex: 100 }}
          />
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    width: '100%',
    position: 'relative',
  },
  elevatedGap: {
    gap: 12,
  },
  noBottomMargin: {
    marginBottom: 0,
  },
  stackedCol: {
    width: '100%',
    gap: 12,
  },
  wideRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    width: '100%',
  },
  wideCol: {
    flex: 1,
    minWidth: 0,
  },
});
