import React, { useState, useEffect, useMemo } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  useWindowDimensions,
} from 'react-native';
import { Text, Button, Input, useTheme, SearchableSelect, type SelectOption, AppModal, Touchable, showToast } from '../ui';
import { Pressable } from '../ui/touch/Pressable';
import { haptics } from '../../lib/haptics';
import { supabase } from '../../lib/supabase';
import { spacingNumeric, radiusNumeric } from '@reachinternational/design-tokens';
import {
  validateAadhaarNumber,
  validateLicenseNumber,
  formatAadhaar,
  formatTo12Hour,
  parseProfileShiftTime,
  getStateById,
  getStateByName,
  sanitizeDatabaseError,
  MACHINE_CATEGORY_SELECT_OPTIONS,
} from '@reachinternational/utils';
import { isSupervisedRole } from '@reachinternational/permissions';
import { notifyUserUpdated } from '../../lib/notifications';
import {
  MobileFormSectionCard,
  MobileAddressFields,
  MobileSalaryField,
  MobileSubmitButton,
} from '../forms';
import {
  X,
  User,
  Phone,
  ShieldCheck,
  CreditCard,
  Clock,
  ChevronDown,
  Check,
  Wrench,
} from '../ui/icon';
import type { UserRecord } from './UserDetailModal';

export interface UserEditModalProps {
  visible: boolean;
  onClose: () => void;
  user: UserRecord | null;
  onSuccess: (updatedFields?: Partial<UserRecord>) => void;
  isSuperAdmin?: boolean;
  canEditRole?: boolean;
}

const ALL_ROLES = [
  { value: 'super_admin', label: 'Super Admin' },
  { value: 'admin', label: 'Admin' },
  { value: 'manager', label: 'Manager' },
  { value: 'supervisor', label: 'Supervisor' },
  { value: 'hr', label: 'HR' },
  { value: 'operator', label: 'Operator' },
];

export const UserEditModal: React.FC<UserEditModalProps> = ({
  visible,
  onClose,
  user,
  onSuccess,
  isSuperAdmin = false,
  canEditRole = true,
}) => {
  const { theme } = useTheme();
  const { width, height: windowHeight } = useWindowDimensions();
  const isDesktop = width >= 640;

  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState('operator');
  const [machineCategory, setMachineCategory] = useState('');
  const [shiftTime, setShiftTime] = useState('');
  const [street, setStreet] = useState('');
  const [city, setCity] = useState('');
  const [district, setDistrict] = useState('');
  const [stateName, setStateName] = useState('Maharashtra');
  const [stateId, setStateId] = useState<number>(27);
  const [aadhaarNumber, setAadhaarNumber] = useState('');
  const [licenseNumber, setLicenseNumber] = useState('');

  // Supervisor State
  const [supervisors, setSupervisors] = useState<Array<{ id: string; full_name: string; email?: string }>>([]);
  const [supervisorId, setSupervisorId] = useState('');
  const [monthlySalary, setMonthlySalary] = useState('');

  // Working Location State
  const [isLoading, setIsLoading] = useState(false);
  const hydratedFlagsRef = React.useRef({ salary: false, aadhaar: false, license: false });

  const hydrateFormFromRecord = React.useCallback((rec: Partial<UserRecord>) => {
    setFullName(rec.full_name || '');
    setPhone(rec.phone || '');
    setRole(rec.role || 'operator');
    setMachineCategory((rec as any).machine_category || '');
    const computedShift =
      rec.shift_time ||
      (rec.shift_start_time && rec.shift_end_time
        ? `${formatTo12Hour(rec.shift_start_time)} - ${formatTo12Hour(rec.shift_end_time)}`
        : '');
    setShiftTime(computedShift);
    setStreet(rec.street || rec.address || '');
    setCity(rec.city || '');
    setDistrict(rec.district || '');
    setMonthlySalary(rec.monthly_salary !== undefined && rec.monthly_salary !== null ? String(rec.monthly_salary) : '');

    const matchedState = rec.state_id
      ? getStateById(rec.state_id)
      : rec.state
      ? getStateByName(rec.state)
      : undefined;

    setStateName(matchedState ? matchedState.name : rec.state || 'Maharashtra');
    setStateId(matchedState ? matchedState.id : rec.state_id || 27);
    setAadhaarNumber(rec.aadhaar_number ? formatAadhaar(rec.aadhaar_number) : '');
    setLicenseNumber(rec.license_number || '');
    setSupervisorId(rec.supervisor_id || (rec.supervisor_ids && rec.supervisor_ids[0]) || '');

    hydratedFlagsRef.current = {
      salary: rec.monthly_salary !== undefined && rec.monthly_salary !== null,
      aadhaar: Boolean(rec.aadhaar_number),
      license: Boolean(rec.license_number),
    };
  }, []);

  useEffect(() => {
    if (user) {
      hydrateFormFromRecord(user);
    }
  }, [user, hydrateFormFromRecord]);

  useEffect(() => {
    let cancelled = false;
    async function loadMetadataAndSnapshot() {
      try {
        const needsSnapshot = Boolean(user?.id && (user.aadhaar_number === undefined || user.license_number === undefined || user.monthly_salary === undefined));
        const [supsRes, bootRes] = await Promise.all([
          supabase.rpc('get_active_supervisors_public'),
          needsSnapshot && user?.id
            ? supabase.rpc('get_user_edit_bootstrap', { p_target_user_id: user.id })
            : Promise.resolve({ data: null, error: null }),
        ]);
        if (cancelled) return;
        if (supsRes.data) {
          setSupervisors(supsRes.data as Array<{ id: string; full_name: string; email?: string }>);
        }
        if (bootRes.data?.success && bootRes.data?.user) {
          hydrateFormFromRecord(bootRes.data.user as Partial<UserRecord>);
        }
      } catch {
        // ignore
      }
    }
    if (visible) {
      void loadMetadataAndSnapshot();
    }
    return () => {
      cancelled = true;
    };
  }, [visible, user?.id, user?.aadhaar_number, user?.license_number, user?.monthly_salary, hydrateFormFromRecord]);

  const roleOptions = useMemo(
    () => (isSuperAdmin ? ALL_ROLES : ALL_ROLES.filter((r) => r.value !== 'super_admin')),
    [isSuperAdmin]
  );

  const roleSelectOptions = useMemo<SelectOption[]>(() => {
    return roleOptions.map((r) => ({
      value: r.value,
      label: r.label,
    }));
  }, [roleOptions]);

  const supervisorSelectOptions = useMemo<SelectOption[]>(() => {
    return [
      { value: '', label: 'None (Unassigned)' },
      ...supervisors.map((s) => ({
        value: s.id,
        label: s.full_name,
        description: s.email || undefined,
      })),
    ];
  }, [supervisors]);

  if (!user) return null;

  const isOperator = role === 'operator';
  const isSalaryRequired = isOperator;

  const cleanPhone = phone.replace(/[^0-9+]/g, '');
  const section1Complete = Boolean(fullName.trim().length >= 2 && cleanPhone.length >= 10);
  const section2Complete = Boolean(shiftTime.trim().length > 0);
  const section3Complete = Boolean(street.trim() && city.trim() && district.trim() && stateName.trim());
  const section4Complete = isSalaryRequired
    ? Boolean(machineCategory.trim() && monthlySalary && Number(monthlySalary) > 0)
    : true;

  const isAllMandatoryFilled = section1Complete && section2Complete && section3Complete && section4Complete;
  const missingMandatoryCount = [
    !section1Complete,
    !section2Complete,
    !section3Complete,
    isSalaryRequired && !section4Complete,
  ].filter(Boolean).length;

  const handleSave = async () => {
    if (!fullName.trim() || fullName.trim().length < 2) {
      showToast('warning', 'Validation Error', 'Full Name is required.');
      return;
    }
    if (cleanPhone.length < 10) {
      showToast('warning', 'Validation Error', 'Valid 10-digit mobile phone number is required.');
      return;
    }
    if (!street.trim() || !city.trim() || !district.trim() || !stateName.trim()) {
      showToast('warning', 'Validation Error', 'Street address, City, District, and State are required.');
      return;
    }

    if (role === 'operator') {
      if (!machineCategory.trim()) {
        showToast('warning', 'Validation Error', 'Machine category is mandatory for operator accounts.');
        return;
      }
      const sal = Number(monthlySalary);
      if (!monthlySalary || isNaN(sal) || sal <= 0) {
        showToast('warning', 'Validation Error', 'Monthly salary is mandatory for operator accounts and must be greater than 0.');
        return;
      }
    }

    let cleanAadhaar: string | null = null;
    if (aadhaarNumber.trim()) {
      const aadhaarRes = validateAadhaarNumber(aadhaarNumber);
      if (!aadhaarRes.isValid) {
        showToast('warning', 'Validation Error', aadhaarRes.error || 'Invalid Aadhaar number.');
        return;
      }
      cleanAadhaar = aadhaarRes.clean || null;
    }

    let formattedLic: string | null = null;
    if (licenseNumber.trim()) {
      const licRes = validateLicenseNumber(licenseNumber);
      if (!licRes.isValid) {
        showToast('warning', 'Validation Error', licRes.error || 'Invalid driving licence format.');
        return;
      }
      formattedLic = licRes.formatted || licenseNumber.trim().toUpperCase();
    }

    setIsLoading(true);
    try {
      const primarySupervisorId = isSupervisedRole(role) && supervisorId ? supervisorId : null;
      const parsedShift = shiftTime.trim() ? parseProfileShiftTime(shiftTime) : null;
      const parsedSalary = monthlySalary.trim() ? Number(monthlySalary) : null;
      const sal = parsedSalary !== null && !Number.isNaN(parsedSalary) && parsedSalary >= 0 ? parsedSalary : null;

      const { data: rpcRes, error: rpcErr } = await supabase.rpc('update_user_admin_atomic', {
        p_target_user_id: user.id,
        p_full_name: fullName.trim(),
        p_phone: cleanPhone,
        p_role: canEditRole ? role : null,
        p_status: null,
        p_street: street.trim() || null,
        p_city: city.trim(),
        p_district: district.trim(),
        p_state: stateName.trim(),
        p_state_id: stateId || null,
        p_supervisor_id: primarySupervisorId,
        p_clear_supervisor: !isSupervisedRole(role) || !primarySupervisorId,
        p_machine_category: role === 'operator' ? machineCategory.trim() || null : null,
        p_monthly_salary: sal,
        p_clear_salary: hydratedFlagsRef.current.salary && !monthlySalary.trim(),
        p_shift_start_time: parsedShift?.startTime || null,
        p_shift_end_time: parsedShift?.endTime || null,
        p_aadhaar_number: cleanAadhaar,
        p_clear_aadhaar: hydratedFlagsRef.current.aadhaar && !cleanAadhaar,
        p_license_number: formattedLic,
        p_clear_license: hydratedFlagsRef.current.license && !formattedLic,
      });

      if (rpcErr) throw rpcErr;
      if (!rpcRes?.success) {
        throw new Error(rpcRes?.error || 'Failed to update user account details.');
      }

      const savedUser = (rpcRes.user || {}) as Partial<UserRecord>;
      haptics.confirm();
      notifyUserUpdated(fullName.trim(), savedUser.role || role);
      showToast('success', 'Account Updated', rpcRes?.message || `Account details for ${fullName.trim()} saved.`);
      const updatedFields: Partial<UserRecord> = {
        ...savedUser,
        full_name: savedUser.full_name || fullName.trim(),
        phone: savedUser.phone || cleanPhone,
        role: (savedUser.role || role) as any,
        machine_category: savedUser.machine_category ?? (role === "operator" ? machineCategory.trim() || null : null),
        shift_start_time: savedUser.shift_start_time ?? parsedShift?.startTime ?? null,
        shift_end_time: savedUser.shift_end_time ?? parsedShift?.endTime ?? null,
        shift_time: shiftTime.trim() || null,
        street: savedUser.street ?? (street.trim() || null),
        monthly_salary: savedUser.monthly_salary ?? sal,
        city: savedUser.city || city.trim(),
        district: savedUser.district || district.trim(),
        state: savedUser.state || stateName.trim(),
        state_id: savedUser.state_id ?? stateId ?? null,
        supervisor_id: savedUser.supervisor_id ?? primarySupervisorId,
        supervisor:
          savedUser.supervisor ??
          (primarySupervisorId
            ? supervisors.find((s) => s.id === primarySupervisorId) ?? user.supervisor ?? null
            : null),
      };
      onSuccess(updatedFields);
      onClose();
    } catch (err: any) {
      haptics.reject();
      const msg = err?.message || sanitizeDatabaseError(err).error || "Failed to update user account details.";
      showToast('error', 'Update Failed', msg);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <AppModal
      visible={visible}
      onClose={onClose}
      variant={isDesktop ? 'center' : 'bottom'}
      panelStyle={
        isDesktop
          ? {
              maxWidth: 580,
              width: '100%',
              alignSelf: 'center',
              maxHeight: '90%',
              borderRadius: radiusNumeric.lg,
              overflow: 'hidden',
            }
          : {
              maxHeight: '92%',
              borderTopLeftRadius: 20,
              borderTopRightRadius: 20,
              overflow: 'hidden',
            }
      }
      persistent={isLoading}
      testID="user-edit-modal"
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={{ width: '100%', flexShrink: 1 }}
      >
        <View
          style={[
            styles.drawerContainer,
            { backgroundColor: theme.colors.canvasElevated },
            isDesktop && {
              borderRadius: radiusNumeric.lg,
              borderWidth: 1,
              borderColor: theme.colors.hairline,
              maxWidth: 580,
              width: '100%',
              alignSelf: 'center',
              overflow: 'hidden',
            },
          ]}
        >
          {/* Header (Clean & Pinned) */}
          <View style={[styles.header, { borderBottomColor: theme.colors.hairline }]}>
            <View style={styles.headerLeft}>
              <View style={[styles.iconWrap, { backgroundColor: isDesktop ? theme.colors.link + '14' : theme.colors.link + '18' }]}>
                <User size={18} color={theme.colors.link} />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text variant="heading" weight="semibold" style={{ color: theme.colors.ink }}>
                  Edit User Account
                </Text>
                <Text variant="caption" style={{ color: theme.colors.mute }} numberOfLines={1}>
                  {user.full_name} {user.employee_id ? `• ${user.employee_id} ` : ''}({user.email})
                </Text>
              </View>
            </View>
            <Pressable
              variant="iconButton"
              haptic="tap"
              hitSlopToMin48
              onPress={onClose}
              style={[styles.closeBtn, { backgroundColor: theme.colors.canvas }]}
              accessibilityLabel="Close dialog"
            >
              <X size={16} color={theme.colors.mute} />
            </Pressable>
          </View>

          {/* Smooth Scrollable Body with bounded height */}
          <ScrollView
            style={[styles.scrollArea, { maxHeight: Math.min(windowHeight * 0.65, 560) }]}
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
          >
            {/* Section 1: Contact & Identity Info */}
            <MobileFormSectionCard
              stepNumber={1}
              title="Contact Details"
              description="Full name and verified mobile phone"
              isMandatory={true}
              isCompleted={section1Complete}
            >
              <Input
                label="Full Name *"
                placeholder="e.g. Ramesh Verma"
                value={fullName}
                onChangeText={setFullName}
                leftIcon={<User size={16} color={theme.colors.mute} />}
              />

              <Input
                label="Mobile Phone Number *"
                placeholder="+91 98765 43210"
                value={phone}
                onChangeText={setPhone}
                keyboardType="phone-pad"
                leftIcon={<Phone size={16} color={theme.colors.mute} />}
              />
            </MobileFormSectionCard>

            {/* Section 2: Shift Schedule */}
            <MobileFormSectionCard
              stepNumber={2}
              title="Shift Schedule"
              description="Operating work schedule window"
              isMandatory={true}
              isCompleted={section2Complete}
            >
              <Input
                label="Shift Schedule *"
                placeholder="e.g. Day Shift (08:00 AM - 08:00 PM)"
                value={shiftTime}
                onChangeText={setShiftTime}
                leftIcon={<Clock size={16} color={theme.colors.mute} />}
              />
            </MobileFormSectionCard>

            {/* Section 3: Work Location & Address */}
            <MobileFormSectionCard
              stepNumber={3}
              title="Work Location & Address"
              description="Street + City/Town/Village + District + State"
              isMandatory={true}
              isCompleted={section3Complete}
            >
              <MobileAddressFields
                street={street}
                city={city}
                district={district}
                stateName={stateName}
                stateId={stateId}
                onStreetChange={setStreet}
                onCityChange={setCity}
                onDistrictChange={setDistrict}
                onStateChange={(id, name) => {
                  setStateId(id);
                  setStateName(name);
                }}
                required={true}
              />
            </MobileFormSectionCard>

            {/* Section 4: Role, Compensation & Regulatory Documents */}
            <MobileFormSectionCard
              stepNumber={4}
              title="Role, Compensation & KYC"
              description={
                isOperator
                  ? 'Designated role, mandatory operator base salary & official KYC'
                  : 'Designated role, base salary & official KYC (Optional)'
              }
              isMandatory={isOperator}
              isCompleted={section4Complete}
            >
              {/* Designated Role Selector */}
              <SearchableSelect
                label="Designated Role"
                required
                disabled={!canEditRole}
                options={roleSelectOptions}
                value={role}
                onChange={(val) => {
                  setRole(val);
                  if (val !== 'operator') {
                    setMachineCategory('');
                  }
                }}
                placeholder="Select designated role..."
                modalTitle="Select System Role"
                leftIcon={<ShieldCheck size={16} color={theme.colors.mute} />}
              />

              {/* Conditional Machine Category Selector for Operators */}
              {role === 'operator' && (
                <SearchableSelect
                  label="Machine Category"
                  required
                  options={MACHINE_CATEGORY_SELECT_OPTIONS as unknown as SelectOption[]}
                  value={machineCategory}
                  onChange={(val) => setMachineCategory(val)}
                  placeholder="Select designated machine category..."
                  modalTitle="Select Machine Category"
                  leftIcon={<Wrench size={16} color={theme.colors.mute} />}
                />
              )}

              {/* Conditional Supervisor Selector */}
              {isSupervisedRole(role) && (
                <SearchableSelect
                  label="Assign Supervisor"
                  options={supervisorSelectOptions}
                  value={supervisorId}
                  onChange={(val) => setSupervisorId(val)}
                  placeholder="Select supervisor..."
                  modalTitle="Select Supervisor"
                  leftIcon={<User size={16} color={theme.colors.mute} />}
                />
              )}

              {/* Operator Monthly Salary */}
              <MobileSalaryField
                value={monthlySalary}
                onChangeText={setMonthlySalary}
                role={role}
              />

              <Input
                label="Aadhaar Card Number"
                placeholder="12-digit Aadhaar Number"
                value={aadhaarNumber}
                onChangeText={(val: string) => setAadhaarNumber(formatAadhaar(val))}
                keyboardType="number-pad"
                maxLength={14}
                leftIcon={<ShieldCheck size={16} color={theme.colors.mute} />}
              />

              <Input
                label="Driving Licence Number"
                placeholder="e.g. MH12 20110012345"
                value={licenseNumber}
                onChangeText={(val: string) => setLicenseNumber(val.toUpperCase())}
                autoCapitalize="characters"
                maxLength={25}
                leftIcon={<CreditCard size={16} color={theme.colors.mute} />}
              />
            </MobileFormSectionCard>
          </ScrollView>

          {/* Footer Actions (Pinned at Bottom) */}
          <View style={[styles.footer, { borderTopColor: theme.colors.hairline }]}>
            <Button label="Cancel" onPress={onClose} variant="outline" size="md" style={{ flex: 1, marginRight: 8 }} />
            <View style={{ flex: 1.5 }}>
              <MobileSubmitButton
                isReady={isAllMandatoryFilled}
                isLoading={isLoading}
                label="Save Changes"
                loadingLabel="Saving Changes..."
                missingCount={missingMandatoryCount}
                onPress={handleSave}
              />
            </View>
          </View>
        </View>
      </KeyboardAvoidingView>
    </AppModal>
  );
};

const styles = StyleSheet.create({
  drawerContainer: {
    width: '100%',
    flexShrink: 1,
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacingNumeric.lg,
    paddingVertical: spacingNumeric.md,
    borderBottomWidth: 1,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacingNumeric.sm,
    flex: 1,
  },
  iconWrap: {
    width: 36,
    height: 36,
    borderRadius: radiusNumeric.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollArea: {
    maxHeight: 560,
  },
  scrollContent: {
    padding: spacingNumeric.lg,
    gap: spacingNumeric.md,
    paddingBottom: 28,
  },
  footer: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: spacingNumeric.sm,
    paddingHorizontal: spacingNumeric.lg,
    paddingVertical: spacingNumeric.md,
    borderTopWidth: 1,
  },
});
