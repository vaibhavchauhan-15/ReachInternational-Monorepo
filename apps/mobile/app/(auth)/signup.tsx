/**
 * Reach International Mobile — Signup / Registration Screen
 * Clean, minimal, responsive, enterprise-grade native sign-up screen matching
 * Web & Mobile 100% parity across all 8 dimensions:
 * - Enterprise branding with clean Reach International wordmark & tagline
 * - Clear 6-section hierarchy (Account & Role, Work Shift Schedule, Address, Banking, Identity, Credentials)
 * - TanStack Query caching for supervisor dropdown with graceful loading, empty, and retry states
 * - Centralized form validation via @reachinternational/validation with instant error clearing on edit
 * - Comprehensive shift schedule validation including overnight shift duration and duplicate start/end detection
 * - Sanitized auth error mapping preventing raw database or internal disclosure
 * - Mutex-guarded submissions preventing double-taps while preserving all entered form state on recoverable errors
 * - Native keyboard awareness, accessible touch targets (min 44px), and tactile haptics
 */

import React, { useState, useRef, useMemo, useCallback } from 'react';
import {
  View,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Image,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';
import { Input, TimeInput, SearchableSelect, useTheme, Text, useToast, Badge, Alert } from '../../components/ui';
import { useMobileFormDraft, type MobileSignupDraftValues } from '../../lib/hooks/useFormDraft';
import { Pressable } from '../../components/ui/touch/Pressable';
import { haptics } from '../../lib/haptics';
import { ReachInternationalLogo } from '../../components/branding/ReachInternationalLogo';
import { ReachLongLogo } from '../../components/branding/ReachLongLogo';
import {
  validateAadhaarNumber,
  validateLicenseNumber,
  formatAadhaar,
  validateBankAccountNumber,
  validateIfscCode,
  formatIfscCode,
  computeShiftTiming,
  finalizeSignupDocuments,
  registerSignupUser,
  MACHINE_CATEGORY_SELECT_OPTIONS,
  normalizeMachineCategory,
} from '@reachinternational/utils';
import { isSupervisedRole } from '@reachinternational/permissions';
import { validateSignupFormData } from '@reachinternational/validation';
import { mapSignupError } from '../../lib/auth/authErrors';
import { MobileDocumentUploadCard } from '../../components/documents/MobileDocumentUploadCard';
import { useMobileSignupDocumentUploads } from '../../lib/hooks/useMobileSignupDocumentUploads';
import { getAppUrl } from '../../lib/env';
import {
  MobileFormSectionCard,
  MobileAddressFields,
  MobileSubmitButton,
} from '../../components/forms';
import {
  User,
  Mail,
  Phone,
  Lock,
  ShieldCheck,
  CreditCard,
  Building2,
  Check,
  Info,
  RotateCw,
  AlertCircle,
  ArrowLeft,
  Wrench,
  CheckCircle2,
  X,
} from '../../components/ui/icon';

const loginPageImage = require('../../assets/loginpageimage.png');

const SIGNUP_ROLES = [
  { value: 'operator', label: 'Operator' },
  { value: 'supervisor', label: 'Supervisor' },
  { value: 'manager', label: 'Manager' },
  { value: 'hr', label: 'HR' },
];

export default function SignupScreen() {
  const router = useRouter();
  const { isDark } = useTheme();
  const { toast } = useToast();
  const { width: rawWidth, height: rawHeight } = useWindowDimensions();
  const width =
    rawWidth ||
    (Platform.OS === 'web' && typeof window !== 'undefined'
      ? window.innerWidth
      : 390);
  const height =
    rawHeight ||
    (Platform.OS === 'web' && typeof window !== 'undefined'
      ? window.innerHeight
      : 844);
  const isDesktop = width >= 1024;
  const isTablet = width >= 641 && width < 1024;
  const isWideForm = width >= 641;
  const isShortScreen = height < 740;
  const isTinyScreen = width < 360;
  const showcaseWidth = isDesktop
    ? Math.min(540, Math.max(380, Math.round(width * 0.4)))
    : 0;
  const scrollViewRef = useRef<React.ElementRef<typeof ScrollView>>(null);
  const sectionYPositions = useRef<Record<number, number>>({});
  const [draftDismissed, setDraftDismissed] = useState(false);
  const [isSubmittedSuccess, setIsSubmittedSuccess] = useState(false);

  const handleNavigateBack = useCallback(() => {
    haptics.select();
    if (typeof router.canGoBack === 'function' && router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(auth)/login');
    }
  }, [router]);

  // Section 1: Account & Role
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [selectedRole, setSelectedRole] = useState('operator');
  const [selectedSupervisorId, setSelectedSupervisorId] = useState('');
  const [selectedMachineCategory, setSelectedMachineCategory] = useState('');

  // Section 2: Work Shift Schedule
  const [shiftStartTime, setShiftStartTime] = useState('08:00 AM');
  const [shiftEndTime, setShiftEndTime] = useState('08:00 PM');

  // Section 3: Address Details
  const [street, setStreet] = useState('');
  const [city, setCity] = useState('');
  const [district, setDistrict] = useState('');
  const [stateVal, setStateVal] = useState('');
  const [stateId, setStateId] = useState<number | null>(null);

  // Section 4: Banking Details
  const [bankAccountNumber, setBankAccountNumber] = useState('');
  const [bankIfscCode, setBankIfscCode] = useState('');

  // Section 5: Identity Verification
  const [aadhaarNumber, setAadhaarNumber] = useState('');
  const [licenseNumber, setLicenseNumber] = useState('');

  // Phase 5: Zero-Byte Staging Uploads Hook
  const {
    slots: docSlots,
    sessionToken: stagingSessionToken,
    pickAndUpload: pickAndUploadDoc,
    retryUpload: retryDocUpload,
    removeFile: removeDocFile,
    ensureFreshSessionForSubmit,
    clearAll: clearDocUploads,
    isMandatoryReady,
    isAnyUploading,
  } = useMobileSignupDocumentUploads();

  // Section 6: Security Credentials
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [agreedToTerms, setAgreedToTerms] = useState(false);

  // Draft persistence: bundle non-credential fields
  const currentDraftValues = useMemo<MobileSignupDraftValues>(
    () => ({
      fullName,
      email,
      phone,
      selectedRole,
      selectedSupervisorId,
      selectedMachineCategory,
      shiftStartTime,
      shiftEndTime,
      street,
      city,
      district,
      stateVal,
      stateId,
      bankAccountNumber,
      bankIfscCode,
      aadhaarNumber,
      licenseNumber,
      agreedToTerms,
      bankDoc: null,
      aadhaarDoc: null,
      licenseDoc: null,
    }),
    [
      fullName,
      email,
      phone,
      selectedRole,
      selectedSupervisorId,
      selectedMachineCategory,
      shiftStartTime,
      shiftEndTime,
      street,
      city,
      district,
      stateVal,
      stateId,
      bankAccountNumber,
      bankIfscCode,
      aadhaarNumber,
      licenseNumber,
      agreedToTerms,
    ]
  );

  const handleRestoreDraft = useCallback((draft: Partial<MobileSignupDraftValues>) => {
    if (draft.fullName !== undefined) setFullName(draft.fullName);
    if (draft.email !== undefined) setEmail(draft.email);
    if (draft.phone !== undefined) setPhone(draft.phone);
    if (draft.selectedRole !== undefined) setSelectedRole(draft.selectedRole);
    if (draft.selectedSupervisorId !== undefined) setSelectedSupervisorId(draft.selectedSupervisorId);
    if (draft.selectedMachineCategory !== undefined) {
      const cleanCat = normalizeMachineCategory(draft.selectedMachineCategory) || draft.selectedMachineCategory;
      setSelectedMachineCategory(cleanCat);
    }
    if (draft.shiftStartTime !== undefined) setShiftStartTime(draft.shiftStartTime);
    if (draft.shiftEndTime !== undefined) setShiftEndTime(draft.shiftEndTime);
    if (draft.street !== undefined) setStreet(draft.street);
    if (draft.city !== undefined) setCity(draft.city);
    if (draft.district !== undefined) setDistrict(draft.district);
    if (draft.stateVal !== undefined) setStateVal(draft.stateVal);
    if (draft.stateId !== undefined) setStateId(draft.stateId);
    if (draft.bankAccountNumber !== undefined) setBankAccountNumber(draft.bankAccountNumber);
    if (draft.bankIfscCode !== undefined) setBankIfscCode(draft.bankIfscCode);
    if (draft.aadhaarNumber !== undefined) setAadhaarNumber(draft.aadhaarNumber);
    if (draft.licenseNumber !== undefined) setLicenseNumber(draft.licenseNumber);
    if (draft.agreedToTerms !== undefined) setAgreedToTerms(draft.agreedToTerms);
  }, []);

  const { restoredAt, clearDraft } = useMobileFormDraft(currentDraftValues, handleRestoreDraft);

  const handleStartFresh = useCallback(async () => {
    haptics.select();
    await clearDraft();
    clearDocUploads();
    setDraftDismissed(true);
    setIsSubmittedSuccess(false);
    setFullName('');
    setEmail('');
    setPhone('');
    setSelectedRole('operator');
    setSelectedSupervisorId('');
    setSelectedMachineCategory('');
    setShiftStartTime('08:00 AM');
    setShiftEndTime('08:00 PM');
    setStreet('');
    setCity('');
    setDistrict('');
    setStateVal('');
    setStateId(null);
    setBankAccountNumber('');
    setBankIfscCode('');
    setAadhaarNumber('');
    setLicenseNumber('');
    setPassword('');
    setConfirmPassword('');
    setAgreedToTerms(false);
    setFieldErrors({});
  }, [clearDraft, clearDocUploads]);

  // Validation & Mutex State
  const [isLoading, setIsLoading] = useState(false);
  const isSubmittingRef = useRef(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  // Centralized inline field error dismissal
  const clearFieldError = useCallback((fieldName: string) => {
    setFieldErrors((prev) => {
      if (!prev[fieldName]) return prev;
      const copy = { ...prev };
      delete copy[fieldName];
      return copy;
    });
  }, []);

  // TanStack Query: Fetch active supervisors with background caching & stale handling
  const {
    data: supervisors = [],
    isLoading: loadingSupervisors,
    isError: supervisorError,
    refetch: refetchSupervisors,
  } = useQuery({
    queryKey: ['active_supervisors_public'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_active_supervisors_public');
      if (error) {
        console.warn('[Signup] RPC get_active_supervisors_public error:', error.message);
        throw error;
      }
      return (data || []) as Array<{ id: string; full_name: string }>;
    },
    staleTime: 60 * 1000,
    retry: 2,
  });

  const supervisorOptions = useMemo(() => {
    const seen = new Set<string>();
    const opts: Array<{ value: string; label: string }> = [];
    for (const s of supervisors) {
      if (s.id && !seen.has(s.id)) {
        seen.add(s.id);
        opts.push({ value: s.id, label: s.full_name });
      }
    }
    return opts;
  }, [supervisors]);

  // Real-time Shift Duration & Schedule Computation
  const shiftSummary = useMemo(() => {
    if (!shiftStartTime || !shiftEndTime) return null;
    return computeShiftTiming({
      startTime: shiftStartTime,
      endTime: shiftEndTime,
    });
  }, [shiftStartTime, shiftEndTime]);

  // Section 1 Handlers (Memoized for high performance)
  const handleFullNameChange = useCallback((val: string) => {
    setFullName(val);
    clearFieldError('full_name');
  }, [clearFieldError]);

  const handleEmailChange = useCallback((val: string) => {
    setEmail(val);
    clearFieldError('email');
  }, [clearFieldError]);

  const handlePhoneChange = useCallback((val: string) => {
    setPhone(val);
    clearFieldError('phone');
  }, [clearFieldError]);

  const handleRoleChange = useCallback((val: string) => {
    setSelectedRole(val);
    clearFieldError('role');
    if (val !== 'operator') {
      setSelectedMachineCategory('');
      clearFieldError('machine_category');
      setLicenseNumber('');
      clearFieldError('license_number');
      clearFieldError('license_doc');
      removeDocFile('driving_license');
    }
    if (!isSupervisedRole(val)) {
      setSelectedSupervisorId('');
      clearFieldError('supervisor_id');
    }
  }, [clearFieldError, removeDocFile]);

  const handleMachineCategoryChange = useCallback((val: string) => {
    const clean = normalizeMachineCategory(val) || val;
    setSelectedMachineCategory(clean);
    clearFieldError('machine_category');
  }, [clearFieldError]);

  const handleSupervisorChange = useCallback((val: string) => {
    setSelectedSupervisorId(val);
    clearFieldError('supervisor_id');
  }, [clearFieldError]);

  // Section 2 Handlers: Real-time Shift Timing Validation
  const handleShiftStartChange = useCallback((val: string) => {
    setShiftStartTime(val);
    clearFieldError('shift_time');
    clearFieldError('shift_start_time');
    if (val && shiftEndTime) {
      const res = computeShiftTiming({ startTime: val, endTime: shiftEndTime });
      if (!res.isValid) {
        setFieldErrors((prev) => ({
          ...prev,
          shift_time:
            res.errorMessage === 'Start time and end time cannot be identical.'
              ? 'End time must be after start time'
              : res.errorMessage || 'End time must be after start time',
        }));
      } else {
        clearFieldError('shift_time');
      }
    }
  }, [shiftEndTime, clearFieldError]);

  const handleShiftEndChange = useCallback((val: string) => {
    setShiftEndTime(val);
    clearFieldError('shift_time');
    clearFieldError('shift_end_time');
    if (shiftStartTime && val) {
      const res = computeShiftTiming({ startTime: shiftStartTime, endTime: val });
      if (!res.isValid) {
        setFieldErrors((prev) => ({
          ...prev,
          shift_time:
            res.errorMessage === 'Start time and end time cannot be identical.'
              ? 'End time must be after start time'
              : res.errorMessage || 'End time must be after start time',
        }));
      } else {
        clearFieldError('shift_time');
      }
    }
  }, [shiftStartTime, clearFieldError]);

  // Section 4 Handlers
  const handleBankAccountChange = useCallback((val: string) => {
    const clean = val.replace(/\D/g, '').slice(0, 18);
    setBankAccountNumber(clean);
    clearFieldError('bank_account_number');
    if (clean.length > 0 && (clean.length < 9 || clean.length > 18)) {
      setFieldErrors((prev) => ({
        ...prev,
        bank_account_number: 'Account number required (9–18 digits)',
      }));
    } else if (clean.length >= 9) {
      const res = validateBankAccountNumber(clean);
      if (!res.isValid) {
        setFieldErrors((prev) => ({
          ...prev,
          bank_account_number: res.error || 'Account number required (9–18 digits)',
        }));
      }
    }
  }, [clearFieldError]);

  const handleBankIfscChange = useCallback((val: string) => {
    const formatted = formatIfscCode(val);
    setBankIfscCode(formatted);
    clearFieldError('bank_ifsc_code');
    if (formatted.length === 11) {
      const res = validateIfscCode(formatted);
      if (!res.isValid) {
        setFieldErrors((prev) => ({
          ...prev,
          bank_ifsc_code: res.error || '11-character IFSC required',
        }));
      }
    }
  }, [clearFieldError]);

  // Section 5 Handlers
  const handleAadhaarChange = useCallback((val: string) => {
    const formatted = formatAadhaar(val);
    setAadhaarNumber(formatted);
    clearFieldError('aadhaar_number');
    const clean = formatted.replace(/\D/g, '');
    if (clean.length === 12) {
      const res = validateAadhaarNumber(clean);
      if (!res.isValid) {
        setFieldErrors((prev) => ({
          ...prev,
          aadhaar_number: res.error || '12-digit Aadhaar required',
        }));
      }
    }
  }, [clearFieldError]);

  const handleLicenseChange = useCallback((val: string) => {
    const formatted = val.toUpperCase();
    setLicenseNumber(formatted);
    clearFieldError('license_number');
    if (formatted.trim()) {
      const res = validateLicenseNumber(formatted);
      if (!res.isValid) {
        setFieldErrors((prev) => ({
          ...prev,
          license_number: res.error || 'Invalid licence format',
        }));
      }
    }
  }, [clearFieldError]);

  // Section 6 Handlers
  const handlePasswordChange = useCallback((val: string) => {
    setPassword(val);
    clearFieldError('password');
    if (confirmPassword && val === confirmPassword) {
      clearFieldError('confirm_password');
    }
  }, [confirmPassword, clearFieldError]);

  const handleConfirmPasswordChange = useCallback((val: string) => {
    setConfirmPassword(val);
    clearFieldError('confirm_password');
    if (password && val === password) {
      clearFieldError('confirm_password');
    }
  }, [password, clearFieldError]);

  const passwordsMatch = useMemo(() => {
    return Boolean(
      password.length >= 8 &&
      confirmPassword.length >= 8 &&
      password === confirmPassword
    );
  }, [password, confirmPassword]);

  const scrollToSection = useCallback((secNum: number) => {
    haptics.select();
    const y = sectionYPositions.current[secNum];
    if (typeof y === 'number') {
      scrollViewRef.current?.scrollTo({ y: Math.max(0, y - 16), animated: true });
    }
  }, []);

  // Real-time Password Strength & Pattern Metrics
  const passwordMetrics = useMemo(() => {
    const hasMinLen = password.length >= 8;
    const hasUpper = /[A-Z]/.test(password);
    const hasLower = /[a-z]/.test(password);
    const hasNum = /\d/.test(password);
    const hasSpecial = /[^A-Za-z0-9]/.test(password);

    let score = 0;
    if (password.length > 0) {
      if (hasMinLen) score += 1;
      if (hasUpper && hasLower) score += 1;
      if (hasNum) score += 1;
      if (hasSpecial) score += 1;
    }

    let strengthLabel = 'Weak';
    let strengthColor = '#ef4444';
    if (score >= 4) {
      strengthLabel = 'Strong';
      strengthColor = '#10b981';
    } else if (score === 3) {
      strengthLabel = 'Good';
      strengthColor = '#0ea5e9';
    } else if (score === 2) {
      strengthLabel = 'Fair';
      strengthColor = '#f59e0b';
    } else {
      strengthLabel = 'Weak';
      strengthColor = '#ef4444';
    }

    return {
      score,
      strengthLabel,
      strengthColor,
      hasMinLen,
      hasUpperLower: hasUpper && hasLower,
      hasNum,
    };
  }, [password]);

  const cleanPhone = phone.replace(/[^0-9+]/g, '');
  const cleanBankAcc = bankAccountNumber.replace(/\D/g, '');
  const cleanIfsc = bankIfscCode.trim().toUpperCase();

  // Completion Criteria per Section
  const section1Complete = Boolean(
    fullName.trim().length >= 2 &&
    email.trim().length > 0 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim().toLowerCase()) &&
    cleanPhone.length >= 10 &&
    (!isSupervisedRole(selectedRole) || Boolean(selectedSupervisorId)) &&
    (selectedRole !== 'operator' || Boolean(selectedMachineCategory))
  );

  const section2Complete = Boolean(
    shiftStartTime.trim().length > 0 &&
    shiftEndTime.trim().length > 0 &&
    shiftSummary?.isValid
  );

  const section3Complete = Boolean(
    street.trim().length >= 2 &&
    city.trim().length >= 2 &&
    district.trim().length >= 2 &&
    (stateVal.trim().length > 0 || stateId !== null)
  );

  const section4Complete = Boolean(
    cleanBankAcc.length >= 9 &&
    cleanBankAcc.length <= 18 &&
    validateBankAccountNumber(cleanBankAcc).isValid &&
    cleanIfsc.length === 11 &&
    validateIfscCode(cleanIfsc).isValid &&
    docSlots.bank_document.status === 'ready'
  );

  const section5Complete = Boolean(
    aadhaarNumber.replace(/\D/g, '').length === 12 &&
    docSlots.aadhaar.status === 'ready' &&
    (selectedRole !== 'operator' ||
      (licenseNumber.trim().length > 0 &&
       validateLicenseNumber(licenseNumber.trim()).isValid &&
       docSlots.driving_license.status === 'ready'))
  );

  const isDocReady = Boolean(
    docSlots.bank_document.status === 'ready' &&
    docSlots.aadhaar.status === 'ready' &&
    (selectedRole !== 'operator' || docSlots.driving_license.status === 'ready')
  );

  const section6Complete = Boolean(
    password.length >= 8 &&
    confirmPassword.length >= 8 &&
    password === confirmPassword &&
    agreedToTerms
  );

  const isAllMandatoryFilled = Boolean(
    section1Complete &&
    section2Complete &&
    section3Complete &&
    section4Complete &&
    section5Complete &&
    section6Complete &&
    isDocReady &&
    !isAnyUploading
  );

  const completedSectionsCount = useMemo(() => {
    return [
      section1Complete,
      section2Complete,
      section3Complete,
      section4Complete,
      section5Complete,
      section6Complete,
    ].filter(Boolean).length;
  }, [
    section1Complete,
    section2Complete,
    section3Complete,
    section4Complete,
    section5Complete,
    section6Complete,
  ]);

  const progressPercent = Math.round((completedSectionsCount / 6) * 100);

  // Missing fields list for gated submit indicator
  const missingFields = useMemo(() => {
    const list: string[] = [];
    if (!fullName.trim() || fullName.trim().length < 2) list.push('Full Name');
    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim().toLowerCase())) list.push('Email Address');
    if (cleanPhone.length < 10) list.push('Mobile Number');
    if (selectedRole === 'operator' && !selectedMachineCategory) list.push('Machine Category');
    if (isSupervisedRole(selectedRole) && !selectedSupervisorId) list.push('Supervisor');
    if (!shiftStartTime.trim() || !shiftEndTime.trim() || !shiftSummary?.isValid) list.push('Shift Schedule');
    if (!street.trim()) list.push('Street Address');
    if (!city.trim() || city.trim().length < 2) list.push('City');
    if (!district.trim() || district.trim().length < 2) list.push('District');
    if (!stateVal.trim() && !stateId) list.push('State');
    if (!cleanBankAcc || !validateBankAccountNumber(cleanBankAcc).isValid) list.push('Bank Account Number');
    if (!cleanIfsc || !validateIfscCode(cleanIfsc).isValid) list.push('IFSC Code');
    if (docSlots.bank_document.status !== 'ready') list.push('Bank Document');
    if (aadhaarNumber.replace(/\D/g, '').length !== 12) list.push('Aadhaar Number');
    if (docSlots.aadhaar.status !== 'ready') list.push('Aadhaar Document');
    if (selectedRole === 'operator') {
      if (!licenseNumber.trim() || !validateLicenseNumber(licenseNumber.trim()).isValid) {
        list.push('Driving Licence Number');
      }
      if (docSlots.driving_license.status !== 'ready') {
        list.push('Licence Document');
      }
    }
    if (isAnyUploading) list.push('Documents uploading...');
    if (!password || password.length < 8) list.push('Password');
    if (password !== confirmPassword) list.push('Confirm Password');
    if (!agreedToTerms) list.push('Terms of Service');
    return list;
  }, [
    fullName,
    email,
    cleanPhone,
    selectedRole,
    selectedSupervisorId,
    selectedMachineCategory,
    shiftStartTime,
    shiftEndTime,
    shiftSummary?.isValid,
    street,
    city,
    district,
    stateVal,
    stateId,
    cleanBankAcc,
    cleanIfsc,
    docSlots.bank_document.status,
    docSlots.aadhaar.status,
    docSlots.driving_license.mainUri,
    docSlots.driving_license.status,
    isAnyUploading,
    aadhaarNumber,
    password,
    confirmPassword,
    agreedToTerms,
  ]);

  const missingMandatoryCount = missingFields.length;

  // Safe Account Creation Flow with Mutex & Error Mapping
  const handleSignup = async () => {
    if (isSubmittingRef.current || isLoading) return;

    // 1. Centralized Form Validation Check across all mandatory fields
    const validationRes = validateSignupFormData({
      fullName,
      email,
      phone,
      role: selectedRole,
      supervisorId: isSupervisedRole(selectedRole) ? selectedSupervisorId : null,
      machineCategory: selectedRole === 'operator' ? selectedMachineCategory : null,
      shiftStartTime,
      shiftEndTime,
      street,
      city,
      district,
      state: stateVal,
      bankAccountNumber,
      bankIfscCode,
      hasBankDoc: docSlots.bank_document.status === 'ready',
      aadhaarNumber,
      hasAadhaarDoc: docSlots.aadhaar.status === 'ready',
      licenseNumber: selectedRole === 'operator' ? licenseNumber : (licenseNumber || null),
      hasLicenseDoc: docSlots.driving_license.status === 'ready',
      password,
      confirmPassword,
      agreedToTerms,
    });

    if (!validationRes.isValid) {
      setFieldErrors(validationRes.errors);
      toast('error', 'Please Fill Required Details', 'Highlighted fields below need your attention. Please fill them and tap submit.');
      haptics.reject();

      // Smooth auto-scroll to the first section that contains an error
      const errKeys = Object.keys(validationRes.errors);
      let targetSection = 1;
      if (errKeys.some((k) => ['full_name', 'email', 'phone', 'role', 'supervisor_id', 'machine_category'].includes(k))) {
        targetSection = 1;
      } else if (errKeys.some((k) => ['shift_start_time', 'shift_end_time', 'shift_time'].includes(k))) {
        targetSection = 2;
      } else if (errKeys.some((k) => ['street', 'city', 'district', 'state'].includes(k))) {
        targetSection = 3;
      } else if (errKeys.some((k) => ['bank_account_number', 'bank_ifsc_code', 'bank_doc'].includes(k))) {
        targetSection = 4;
      } else if (errKeys.some((k) => ['aadhaar_number', 'aadhaar_doc', 'license_number', 'license_doc'].includes(k))) {
        targetSection = 5;
      } else if (errKeys.some((k) => ['password', 'confirm_password', 'terms'].includes(k))) {
        targetSection = 6;
      }

      const targetY = sectionYPositions.current[targetSection];
      if (typeof targetY === 'number') {
        scrollViewRef.current?.scrollTo({ y: Math.max(0, targetY - 16), animated: true });
      }
      return;
    }

    if (isAnyUploading) {
      toast('info', 'Upload in Progress', 'Please wait until document photos finish uploading before submitting.');
      return;
    }

    if (!isDocReady) {
      toast('error', 'Documents Required', selectedRole === 'operator' ? 'Please attach bank, Aadhaar, and driving licence document photos.' : 'Please attach required bank and Aadhaar document photos.');
      haptics.reject();
      return;
    }

    setFieldErrors({});
    isSubmittingRef.current = true;
    setIsLoading(true);

    // 2. Ensure fresh session token (refresh if older than 1.5h)
    const sessionRes = await ensureFreshSessionForSubmit();
    if (!sessionRes.ok || !sessionRes.session) {
      toast('error', 'Upload Session Expired', sessionRes.error || 'Please re-upload documents.');
      isSubmittingRef.current = false;
      setIsLoading(false);
      haptics.reject();
      return;
    }
    const verifiedSession = sessionRes.session;

    const finalShift =
      shiftStartTime.trim() && shiftEndTime.trim()
        ? `${shiftStartTime.trim()} - ${shiftEndTime.trim()}`
        : shiftStartTime.trim() || shiftEndTime.trim() || null;

    const allowedRoleValues = SIGNUP_ROLES.map((r) => r.value);
    const safeRole = allowedRoleValues.includes(selectedRole) ? selectedRole : 'operator';

    try {
      // 3. Register user via dedicated server endpoint (admin createUser with email_confirm: true)
      // Eliminates GoTrue public email rate limits (429 over_email_send_rate_limit)
      const regPayload: any = {
        fullName: fullName.trim(),
        email: email.trim().toLowerCase(),
        phone: cleanPhone,
        role: safeRole,
        supervisorId: isSupervisedRole(safeRole) ? selectedSupervisorId || null : null,
        machineCategory: safeRole === 'operator' ? selectedMachineCategory || null : null,
        machine_category: safeRole === 'operator' ? selectedMachineCategory || null : null,
        shiftStartTime: shiftStartTime.trim(),
        shiftEndTime: shiftEndTime.trim(),
        street: street.trim(),
        city: city.trim(),
        district: district.trim(),
        state: stateVal.trim(),
        stateId,
        bankAccountNumber: bankAccountNumber.trim(),
        bankIfscCode: bankIfscCode.trim().toUpperCase(),
        aadhaarNumber: aadhaarNumber.replace(/\D/g, ''),
        licenseNumber: licenseNumber.trim().toUpperCase() || null,
        password,
        confirmPassword,
        agreedToTerms,
        session: verifiedSession,
      };

      await registerSignupUser({
        baseUrl: getAppUrl(),
        data: regPayload,
      });

      haptics.confirm();

      // On successful signup: clear uploads & draft from storage
      clearDocUploads();
      await clearDraft();
      setIsSubmittedSuccess(true);

      toast(
        'success',
        'Registration Request Submitted! 🎉',
        'Your account is pending administrator approval. After approval, you can log in.'
      );
      setTimeout(() => {
        router.replace('/(auth)/login');
      }, 1400);
    } catch (err: any) {
      const fieldErrors = err?.fieldErrors;
      const mapped = mapSignupError(err);
      toast(mapped.type, mapped.title, mapped.message);

      if (fieldErrors && typeof fieldErrors === 'object' && Object.keys(fieldErrors).length > 0) {
        setFieldErrors((prev) => ({ ...prev, ...fieldErrors }));

        // Smooth auto-scroll to the first section that contains an error
        const errKeys = Object.keys(fieldErrors);
        let targetSection = 1;
        if (errKeys.some((k) => ['full_name', 'email', 'phone', 'role', 'supervisor_id', 'machine_category'].includes(k))) {
          targetSection = 1;
        } else if (errKeys.some((k) => ['shift_start_time', 'shift_end_time', 'shift_time'].includes(k))) {
          targetSection = 2;
        } else if (errKeys.some((k) => ['street', 'city', 'district', 'state'].includes(k))) {
          targetSection = 3;
        } else if (errKeys.some((k) => ['bank_account_number', 'bank_ifsc_code', 'bank_doc'].includes(k))) {
          targetSection = 4;
        } else if (errKeys.some((k) => ['aadhaar_number', 'aadhaar_doc', 'license_number', 'license_doc'].includes(k))) {
          targetSection = 5;
        } else if (errKeys.some((k) => ['password', 'confirm_password', 'terms'].includes(k))) {
          targetSection = 6;
        }

        const targetY = sectionYPositions.current[targetSection];
        if (typeof targetY === 'number') {
          scrollViewRef.current?.scrollTo({ y: Math.max(0, targetY - 16), animated: true });
        }
      } else if (mapped.fieldErrors) {
        setFieldErrors((prev) => ({ ...prev, ...mapped.fieldErrors }));
      }

      isSubmittingRef.current = false;
      setIsLoading(false);
      haptics.reject();
    }
  };

  const canvasBackground = isDark ? '#0a0a0a' : '#fafafa';
  const cardBackground = isDark ? '#171717' : '#ffffff';
  const cardBorder = isDark ? '#262626' : '#ebebeb';
  const iconColor = isDark ? '#a1a1aa' : '#71717a';
  const primarySkyBlue = isDark ? '#0ea5e9' : '#0284c7';
  const showcaseBg = isDark ? '#111111' : '#ffffff';

  const cardMaxWidth = isDesktop
    ? 672
    : isTablet
    ? 600
    : Math.min(520, width - (isTinyScreen ? 20 : 24));

  const signupSteps = [
    { step: 1, label: 'Account', title: 'Account & Role', done: section1Complete },
    { step: 2, label: 'Shift', title: 'Work Shift Schedule', done: section2Complete },
    { step: 3, label: 'Address', title: 'Address Details', done: section3Complete },
    { step: 4, label: 'Bank', title: 'Banking Details', done: section4Complete },
    { step: 5, label: 'ID', title: 'Identity Verification', done: section5Complete },
    { step: 6, label: 'Security', title: 'Security Credentials', done: section6Complete },
  ];
  const currentActiveStep = signupSteps.find((s) => !s.done)?.step ?? 6;
  const activeStepInfo = signupSteps.find((s) => s.step === currentActiveStep);

  return (
    <SafeAreaView
      style={[
        styles.safeArea,
        {
          backgroundColor: canvasBackground,
          flexDirection: isDesktop ? 'row' : 'column',
        },
      ]}
    >
      <StatusBar style={isDark ? 'light' : 'dark'} />

      {/* Left: Visual & Industrial Fleet Showcase Panel (Desktop >= 1024px) */}
      {isDesktop && (
        <View
          style={[
            styles.desktopShowcasePanel,
            {
              width: showcaseWidth,
              backgroundColor: showcaseBg,
              borderRightColor: cardBorder,
            },
          ]}
        >
          <View
            style={[
              styles.showcaseGlow,
              {
                backgroundColor: isDark
                  ? 'rgba(14, 165, 233, 0.12)'
                  : 'rgba(2, 132, 199, 0.08)',
              },
            ]}
          />

          <View style={styles.showcaseLogoContainer}>
            <ReachLongLogo width={220} height={110} />
          </View>

          <View style={styles.showcaseHeroContent}>
            <View style={styles.showcaseHeadingBlock}>
              <Text
                variant="display"
                style={[styles.showcaseTitle, { color: isDark ? '#ffffff' : '#0f172a' }]}
              >
                Manage your fleet.
              </Text>
              <Text
                variant="display"
                style={[styles.showcaseSubtitle, { color: primarySkyBlue }]}
              >
                Track every hour.
              </Text>
            </View>

            <View style={styles.machineStageContainer}>
              <View
                style={[
                  styles.machinePedestalShadow,
                  {
                    backgroundColor: isDark
                      ? 'rgba(0, 0, 0, 0.85)'
                      : 'rgba(0, 0, 0, 0.16)',
                  },
                ]}
              />
              <Image
                source={loginPageImage}
                style={[
                  styles.machineImage,
                  {
                    maxHeight: Math.min(260, Math.max(160, height * 0.32)),
                  },
                ]}
                resizeMode="contain"
                accessible={true}
                accessibilityLabel="Reach International Aerial Boom Lift Fleet Equipment"
              />
            </View>
          </View>

          <View style={styles.showcaseBottomSpacer} />
        </View>
      )}

      <View style={[styles.mainWorkspace, { backgroundColor: canvasBackground }]}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.keyboardContainer}
      >
        <ScrollView
          ref={scrollViewRef}
          contentContainerStyle={[
            styles.scrollContent,
            {
              paddingHorizontal: isDesktop ? 32 : isTablet ? 24 : isTinyScreen ? 10 : 12,
              paddingTop: isShortScreen ? 10 : 16,
              paddingBottom: 24,
            },
          ]}
          keyboardShouldPersistTaps="handled"
        >
          {/* Main Elevated Card Container */}
          <View style={styles.centerContainer}>
            <View
              style={[
                styles.card,
                {
                  maxWidth: cardMaxWidth,
                  backgroundColor: cardBackground,
                  borderColor: cardBorder,
                  paddingHorizontal: isWideForm ? 28 : isTinyScreen ? 14 : 16,
                  paddingTop: isWideForm ? 26 : 18,
                  paddingBottom: isWideForm ? 28 : 20,
                },
              ]}
            >
              {/* Back to Sign In Action */}
              <Pressable
                variant="plain"
                haptic="select"
                hitSlopToMin48={true}
                onPress={handleNavigateBack}
                style={styles.backRow}
                accessibilityRole="button"
                accessibilityLabel="Back to sign in"
              >
                <ArrowLeft size={14} color={isDark ? '#949494' : '#666666'} />
                <Text variant="caption" weight="medium" style={{ color: isDark ? '#949494' : '#666666' }}>
                  Back to sign in
                </Text>
              </Pressable>

              {/* Reach International Brand Wordmark (Mobile & Tablet; Desktop renders in showcase panel) */}
              {!isDesktop && (
                <View style={styles.logoContainer}>
                  <ReachInternationalLogo variant="full" size={26} showIcon={false} />
                </View>
              )}

              {/* Card Title & Brief Context */}
              <View style={styles.titleWrapper}>
                <Text variant="title" style={[styles.title, { color: isDark ? '#fafafa' : '#171717' }]}>
                  Create an account
                </Text>
                <Text variant="caption" style={[styles.subtitle, { color: isDark ? '#949494' : '#666666' }]}>
                  Enter your details to request platform access
                </Text>
              </View>

              {/* Draft Restored Notice Banner — 100% Parity with Web */}
              {Boolean(restoredAt) && !draftDismissed && (
                <View style={styles.draftNoticeWrapper}>
                  <Alert variant="info" style={styles.draftAlertBox}>
                    <View style={styles.draftNoticeContent}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
                        <Text variant="caption" style={styles.draftNoticeText}>
                          Draft restored from {new Date(restoredAt!).toLocaleString()}. Re-enter your password to continue.
                        </Text>
                        <Pressable
                          variant="plain"
                          haptic="select"
                          onPress={() => setDraftDismissed(true)}
                          hitSlopToMin48={true}
                          accessibilityRole="button"
                          accessibilityLabel="Dismiss draft alert"
                          style={{ padding: 4 }}
                        >
                          <X size={14} color={isDark ? '#38bdf8' : '#0284c7'} />
                        </Pressable>
                      </View>
                      <Pressable
                        variant="plain"
                        haptic="select"
                        onPress={handleStartFresh}
                        hitSlopToMin48={true}
                        accessibilityRole="button"
                        accessibilityLabel="Start fresh"
                        style={styles.startFreshButton}
                      >
                        <Text variant="caption" weight="semiBold" style={styles.startFreshText}>
                          Start fresh
                        </Text>
                      </Pressable>
                    </View>
                  </Alert>
                </View>
              )}

              {/* Registration Progress Stepper */}
              <View
                style={[
                  styles.progressContainer,
                  {
                    backgroundColor: isDark ? '#121212' : '#fafafa',
                    borderColor: cardBorder,
                  },
                ]}
              >
                <View style={styles.progressHeaderRow}>
                  <Text variant="mono" weight="medium" style={{ color: isDark ? '#949494' : '#666666' }}>
                    SETUP PROGRESS
                  </Text>
                  <Text
                    variant="mono"
                    weight="medium"
                    style={{ color: completedSectionsCount === 6 ? '#10b981' : primarySkyBlue }}
                  >
                    {completedSectionsCount}/6 completed ({progressPercent}%)
                  </Text>
                </View>

                {/* Progress Track */}
                <View style={[styles.progressTrack, { backgroundColor: cardBorder }]}>
                  <View
                    style={[
                      styles.progressFill,
                      {
                        width: `${Math.max(0, progressPercent)}%`,
                        backgroundColor: completedSectionsCount === 6 ? '#10b981' : primarySkyBlue,
                      },
                    ]}
                  />
                </View>

                {/* Step Chips */}
                <View style={styles.stepChipsRow}>
                  {signupSteps.map((s) => {
                    const isActiveStep = !s.done && s.step === currentActiveStep;
                    return (
                      <Pressable
                        key={s.step}
                        variant="plain"
                        haptic="select"
                        onPress={() => scrollToSection(s.step)}
                        style={[
                          styles.stepChipPill,
                          {
                            backgroundColor: s.done
                              ? isDark
                                ? 'rgba(16, 185, 129, 0.14)'
                                : 'rgba(16, 185, 129, 0.10)'
                              : isActiveStep
                              ? isDark
                                ? 'rgba(14, 165, 233, 0.16)'
                                : 'rgba(2, 132, 199, 0.08)'
                              : isDark
                              ? '#1a1a1a'
                              : '#f4f4f5',
                            borderColor: s.done
                              ? isDark
                                ? 'rgba(52, 211, 153, 0.3)'
                                : 'rgba(16, 185, 129, 0.3)'
                              : isActiveStep
                              ? isDark
                                ? 'rgba(56, 189, 248, 0.45)'
                                : 'rgba(2, 132, 199, 0.35)'
                              : cardBorder,
                          },
                        ]}
                        hitSlopToMin48={true}
                        accessibilityLabel={`Step ${s.step}: ${s.title}`}
                      >
                        {s.done ? (
                          <Check size={12} color={isDark ? '#34d399' : '#059669'} strokeWidth={2.5} />
                        ) : (
                          <Text
                            variant="micro"
                            weight={isActiveStep ? 'semibold' : 'medium'}
                            style={{
                              color: isActiveStep
                                ? primarySkyBlue
                                : isDark
                                ? '#949494'
                                : '#666666',
                            }}
                          >
                            {s.step}
                          </Text>
                        )}
                        {isWideForm && (
                          <Text
                            variant="micro"
                            weight={s.done || isActiveStep ? 'semibold' : 'medium'}
                            style={{
                              color: s.done
                                ? isDark
                                  ? '#34d399'
                                  : '#059669'
                                : isActiveStep
                                ? primarySkyBlue
                                : isDark
                                ? '#949494'
                                : '#666666',
                            }}
                            numberOfLines={1}
                          >
                            {s.label}
                          </Text>
                        )}
                      </Pressable>
                    );
                  })}
                </View>
                {!isWideForm && activeStepInfo && (
                  <Text
                    variant="caption"
                    style={[
                      styles.activeStepHint,
                      { color: isDark ? '#a1a1aa' : '#71717a' },
                    ]}
                    numberOfLines={1}
                  >
                    {completedSectionsCount === 6
                      ? 'All 6 sections complete · Ready to submit'
                      : `Step ${activeStepInfo.step} of 6 · ${activeStepInfo.title}`}
                  </Text>
                )}
              </View>

              {/* Section 1: Account & Role */}
              <View onLayout={(e) => { sectionYPositions.current[1] = e.nativeEvent.layout.y; }}>
                <MobileFormSectionCard
                  stepNumber={1}
                  title="ACCOUNT & ROLE"
                  surfaceTone="canvas"
                  isMandatory={true}
                  isCompleted={section1Complete}
                  style={{ zIndex: 60 }}
                >
                  <View style={isWideForm ? styles.twoColRow : styles.stackedFields}>
                    <View style={isWideForm ? styles.twoColCell : undefined}>
                      <Input
                        label="Full Name"
                        required
                        placeholder="Rahul Sharma"
                        value={fullName}
                        onChangeText={handleFullNameChange}
                        onBlur={() => {
                          if (!fullName.trim() || fullName.trim().length < 2) {
                            setFieldErrors((prev) => ({ ...prev, full_name: 'Full name required (min 2 chars)' }));
                          }
                        }}
                        autoCapitalize="words"
                        autoComplete="name"
                        importantForAutofill="yes"
                        surface="elevated"
                        containerStyle={styles.noBottomMargin}
                        error={fieldErrors.full_name}
                        leftIcon={<User size={15} color={iconColor} />}
                      />
                    </View>

                    <View style={isWideForm ? styles.twoColCell : undefined}>
                      <Input
                        label="Email Address"
                        required
                        placeholder="rahul@domain.com"
                        value={email}
                        onChangeText={handleEmailChange}
                        onBlur={() => {
                          const clean = email.trim().toLowerCase();
                          if (!clean || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
                            setFieldErrors((prev) => ({ ...prev, email: 'Valid email required' }));
                          }
                        }}
                        autoCapitalize="none"
                        keyboardType="email-address"
                        autoComplete="email"
                        importantForAutofill="yes"
                        surface="elevated"
                        containerStyle={styles.noBottomMargin}
                        error={fieldErrors.email}
                        leftIcon={<Mail size={15} color={iconColor} />}
                      />
                    </View>
                  </View>

                  <View style={isWideForm ? styles.twoColRow : styles.stackedFields}>
                    <View style={isWideForm ? styles.twoColCell : undefined}>
                      <Input
                        label="Mobile Number"
                        required
                        placeholder="+91 98765 43210"
                        value={phone}
                        onChangeText={handlePhoneChange}
                        onBlur={() => {
                          const clean = phone.replace(/\D/g, '');
                          if (!clean || clean.length < 10) {
                            setFieldErrors((prev) => ({ ...prev, phone: '10-digit mobile required' }));
                          }
                        }}
                        keyboardType="phone-pad"
                        autoComplete="tel"
                        importantForAutofill="yes"
                        surface="elevated"
                        containerStyle={styles.noBottomMargin}
                        error={fieldErrors.phone}
                        leftIcon={<Phone size={15} color={iconColor} />}
                      />
                    </View>

                    {/* Role Selector */}
                    <View style={isWideForm ? styles.twoColCell : undefined}>
                      <SearchableSelect
                        label="Role Requested"
                        required
                        options={SIGNUP_ROLES}
                        value={selectedRole}
                        onChange={handleRoleChange}
                        placeholder="Select role..."
                        leftIcon={<User size={15} color={iconColor} />}
                        error={fieldErrors.role}
                        modalTitle="Select Account Role"
                        presentation="dropdown"
                        surface="elevated"
                        containerStyle={{ marginBottom: 0, zIndex: 20 }}
                      />
                    </View>
                  </View>

                  {/* Conditional Supervisor & Machine Category Selectors */}
                  {(isSupervisedRole(selectedRole) || selectedRole === 'operator') && (
                    <View
                      style={[
                        styles.supervisorWrapper,
                        isWideForm && isSupervisedRole(selectedRole) && selectedRole === 'operator'
                          ? styles.twoColRow
                          : styles.stackedFields,
                        { borderTopColor: cardBorder, zIndex: 10 },
                      ]}
                    >
                      {isSupervisedRole(selectedRole) && (
                        <View style={isWideForm && selectedRole === 'operator' ? styles.twoColCell : undefined}>
                          <SearchableSelect
                            label="Select Supervisor"
                            required
                            options={supervisorOptions}
                            value={selectedSupervisorId}
                            onChange={handleSupervisorChange}
                            placeholder={
                              loadingSupervisors
                                ? 'Loading supervisors...'
                                : supervisorOptions.length === 0
                                  ? supervisorError
                                    ? 'Failed to load supervisors'
                                    : 'No active supervisors found'
                                  : 'Select supervisor...'
                            }
                            leftIcon={<ShieldCheck size={15} color={iconColor} />}
                            error={fieldErrors.supervisor_id}
                            modalTitle="Select Supervisor"
                            searchable
                            searchPlaceholder="Search supervisor..."
                            presentation="dropdown"
                            surface="elevated"
                            containerStyle={styles.noBottomMargin}
                          />
                          {Boolean(supervisorError) && (
                            <Pressable
                              variant="plain"
                              haptic="select"
                              onPress={() => refetchSupervisors()}
                              style={styles.retrySupervisorBtn}
                              hitSlopToMin48
                            >
                              <RotateCw size={12} color={primarySkyBlue} />
                              <Text variant="caption" style={{ color: primarySkyBlue }}>
                                Unable to load supervisors. Tap to retry.
                              </Text>
                            </Pressable>
                          )}
                        </View>
                      )}

                      {selectedRole === 'operator' && (
                        <View style={isWideForm && isSupervisedRole(selectedRole) ? styles.twoColCell : undefined}>
                          <SearchableSelect
                            label="Machine Category"
                            required
                            options={MACHINE_CATEGORY_SELECT_OPTIONS as unknown as { value: string; label: string }[]}
                            value={selectedMachineCategory}
                            onChange={handleMachineCategoryChange}
                            placeholder="Select machine category..."
                            leftIcon={<Wrench size={15} color={iconColor} />}
                            error={fieldErrors.machine_category}
                            modalTitle="Select Machine Category"
                            presentation="dropdown"
                            surface="elevated"
                            containerStyle={styles.noBottomMargin}
                          />
                        </View>
                      )}
                    </View>
                  )}
                </MobileFormSectionCard>
              </View>

              {/* Section 2: Work Shift Schedule */}
              <View onLayout={(e) => { sectionYPositions.current[2] = e.nativeEvent.layout.y; }}>
                <MobileFormSectionCard
                  stepNumber={2}
                  title="WORK SHIFT SCHEDULE"
                  surfaceTone="canvas"
                  isMandatory={true}
                  isCompleted={section2Complete}
                  style={{ zIndex: 50 }}
                  headerAction={
                    shiftSummary?.isValid ? (
                      <Badge
                        variant="info"
                        solid
                        size="sm"
                        shape="pill"
                        label={`${shiftSummary.durationMinutes % 60 === 0
                          ? `${shiftSummary.durationMinutes / 60}h`
                          : `${Number(shiftSummary.durationHours.toFixed(1))}h`}${shiftSummary.isOvernight ? ' · Overnight' : ''}`}
                      />
                    ) : null
                  }
                >
                  <View style={isWideForm ? styles.twoColRow : styles.stackedFields}>
                    <View style={isWideForm ? styles.twoColCell : undefined}>
                      <TimeInput
                        label="Shift Start Time"
                        value={shiftStartTime}
                        onChange={handleShiftStartChange}
                        required
                        surface="elevated"
                        toggleLayout="side-by-side"
                        containerStyle={styles.noBottomMargin}
                      />
                    </View>
                    <View style={isWideForm ? styles.twoColCell : undefined}>
                      <TimeInput
                        label="Shift End Time"
                        value={shiftEndTime}
                        onChange={handleShiftEndChange}
                        required
                        surface="elevated"
                        toggleLayout="side-by-side"
                        containerStyle={styles.noBottomMargin}
                      />
                    </View>
                  </View>

                  {Boolean(fieldErrors.shift_time || fieldErrors.shift_end_time) && (
                    <Text variant="caption" style={styles.inlineSectionError}>
                      {fieldErrors.shift_time || fieldErrors.shift_end_time}
                    </Text>
                  )}
                </MobileFormSectionCard>
              </View>

              {/* Section 3: Address Details */}
              <View onLayout={(e) => { sectionYPositions.current[3] = e.nativeEvent.layout.y; }}>
                <MobileFormSectionCard
                  stepNumber={3}
                  title="ADDRESS DETAILS"
                  surfaceTone="canvas"
                  isMandatory={true}
                  isCompleted={section3Complete}
                  style={{ zIndex: 40 }}
                >
                  <MobileAddressFields
                    street={street}
                    city={city}
                    district={district}
                    stateName={stateVal}
                    stateId={stateId}
                    onStreetChange={(val) => {
                      setStreet(val);
                      clearFieldError('street');
                    }}
                    onCityChange={(val) => {
                      setCity(val);
                      clearFieldError('city');
                    }}
                    onDistrictChange={(val) => {
                      setDistrict(val);
                      clearFieldError('district');
                    }}
                    onStateChange={(id, name) => {
                      setStateId(id);
                      setStateVal(name);
                      clearFieldError('state');
                    }}
                    errors={{
                      street: fieldErrors.street,
                      city: fieldErrors.city,
                      district: fieldErrors.district,
                      state: fieldErrors.state,
                    }}
                    required={true}
                    fieldSurface="elevated"
                  />
                </MobileFormSectionCard>
              </View>

              {/* Section 4: Banking Details */}
              <View onLayout={(e) => { sectionYPositions.current[4] = e.nativeEvent.layout.y; }}>
                <MobileFormSectionCard
                  stepNumber={4}
                  title="BANKING DETAILS"
                  surfaceTone="canvas"
                  isMandatory={true}
                  isCompleted={section4Complete}
                  style={{ zIndex: 30 }}
                >
                  <View
                    style={[
                      styles.sectionHintBox,
                      {
                        backgroundColor: isDark ? 'rgba(14, 165, 233, 0.08)' : 'rgba(2, 132, 199, 0.06)',
                        borderColor: isDark ? 'rgba(14, 165, 233, 0.2)' : 'rgba(2, 132, 199, 0.16)',
                      },
                    ]}
                  >
                    <Info size={15} color={primarySkyBlue} />
                    <Text variant="caption" style={{ flex: 1, color: isDark ? '#bae6fd' : '#0c4a6e' }}>
                      Salary is disbursed to this account. Match details with your passbook or cheque.
                    </Text>
                  </View>

                  <View style={isWideForm ? styles.twoColRow : styles.stackedFields}>
                    <View style={isWideForm ? styles.twoColCell : undefined}>
                      <Input
                        label="Bank Account Number"
                        required
                        placeholder="9 to 18-digit Account Number"
                        value={bankAccountNumber}
                        onChangeText={handleBankAccountChange}
                        keyboardType="numeric"
                        autoComplete="off"
                        importantForAutofill="no"
                        maxLength={18}
                        surface="elevated"
                        containerStyle={styles.noBottomMargin}
                        error={fieldErrors.bank_account_number}
                        leftIcon={<CreditCard size={15} color={iconColor} />}
                      />
                    </View>

                    <View style={isWideForm ? styles.twoColCell : undefined}>
                      <Input
                        label="IFSC Code"
                        required
                        placeholder="e.g. SBIN0001234"
                        value={bankIfscCode}
                        onChangeText={handleBankIfscChange}
                        autoCapitalize="characters"
                        autoComplete="off"
                        importantForAutofill="no"
                        maxLength={11}
                        surface="elevated"
                        containerStyle={styles.noBottomMargin}
                        error={fieldErrors.bank_ifsc_code}
                        leftIcon={<Building2 size={15} color={iconColor} />}
                      />
                    </View>
                  </View>

                  <MobileDocumentUploadCard
                    title="Bank Account Document"
                    subtitle="Upload passbook, cheque, or statement"
                    docTypeCode="bank_document"
                    required
                    surface="elevated"
                    slot={docSlots.bank_document}
                    onPickSlot={(src) => {
                      clearFieldError('bank_doc');
                      pickAndUploadDoc('bank_document', src);
                    }}
                    onRetrySlot={() => retryDocUpload('bank_document')}
                    onRemoveSlot={() => removeDocFile('bank_document')}
                    errorMessage={fieldErrors.bank_doc}
                  />
                </MobileFormSectionCard>
              </View>

              {/* Section 5: Identity Verification */}
              <View onLayout={(e) => { sectionYPositions.current[5] = e.nativeEvent.layout.y; }}>
                <MobileFormSectionCard
                  stepNumber={5}
                  title="IDENTITY VERIFICATION"
                  surfaceTone="canvas"
                  isMandatory={true}
                  isCompleted={section5Complete}
                  style={{ zIndex: 20 }}
                >
                  <View style={isWideForm && selectedRole === 'operator' ? styles.twoColRow : styles.stackedFields}>
                    <View style={isWideForm && selectedRole === 'operator' ? styles.twoColCell : undefined}>
                      <Input
                        label="Aadhaar Card Number"
                        required
                        placeholder="12-digit Aadhaar Number"
                        value={aadhaarNumber}
                        onChangeText={handleAadhaarChange}
                        keyboardType="numeric"
                        autoComplete="off"
                        importantForAutofill="no"
                        maxLength={14}
                        surface="elevated"
                        containerStyle={styles.noBottomMargin}
                        error={fieldErrors.aadhaar_number}
                        leftIcon={<ShieldCheck size={15} color={iconColor} />}
                      />
                    </View>

                    {selectedRole === 'operator' && (
                      <View style={isWideForm ? styles.twoColCell : undefined}>
                        <Input
                          label="Driving Licence Number"
                          required
                          placeholder="e.g. MH12 20110012345"
                          value={licenseNumber}
                          onChangeText={handleLicenseChange}
                          autoCapitalize="characters"
                          autoComplete="off"
                          importantForAutofill="no"
                          maxLength={25}
                          surface="elevated"
                          containerStyle={styles.noBottomMargin}
                          error={fieldErrors.license_number}
                          leftIcon={<CreditCard size={15} color={iconColor} />}
                        />
                      </View>
                    )}
                  </View>

                  <View style={isWideForm && selectedRole === 'operator' ? styles.twoColRow : styles.stackedFields}>
                    <View style={isWideForm && selectedRole === 'operator' ? styles.twoColCell : undefined}>
                      <MobileDocumentUploadCard
                        title="Aadhaar Document"
                        subtitle="Upload Aadhaar card photo"
                        docTypeCode="aadhaar"
                        required
                        surface="elevated"
                        slot={docSlots.aadhaar}
                        onPickSlot={(src) => {
                          clearFieldError('aadhaar_doc');
                          pickAndUploadDoc('aadhaar', src);
                        }}
                        onRetrySlot={() => retryDocUpload('aadhaar')}
                        onRemoveSlot={() => removeDocFile('aadhaar')}
                        errorMessage={fieldErrors.aadhaar_doc}
                      />
                    </View>

                    {selectedRole === 'operator' && (
                      <View style={isWideForm ? styles.twoColCell : undefined}>
                        <MobileDocumentUploadCard
                          title="Licence Document"
                          subtitle="Upload driving licence photo"
                          docTypeCode="driving_license"
                          required
                          surface="elevated"
                          slot={docSlots.driving_license}
                          onPickSlot={(src) => {
                            clearFieldError('license_doc');
                            pickAndUploadDoc('driving_license', src);
                          }}
                          onRetrySlot={() => retryDocUpload('driving_license')}
                          onRemoveSlot={() => removeDocFile('driving_license')}
                          errorMessage={fieldErrors.license_doc}
                        />
                      </View>
                    )}
                  </View>
                </MobileFormSectionCard>
              </View>

              {/* Section 6: Security Credentials */}
              <View onLayout={(e) => { sectionYPositions.current[6] = e.nativeEvent.layout.y; }}>
                <MobileFormSectionCard
                  stepNumber={6}
                  title="SECURITY CREDENTIALS"
                  surfaceTone="canvas"
                  isMandatory={true}
                  isCompleted={section6Complete}
                  style={{ zIndex: 10 }}
                >
                  <View style={isWideForm ? styles.twoColRow : styles.stackedFields}>
                    <View style={isWideForm ? styles.twoColCell : undefined}>
                      <Input
                        label="Password"
                        required
                        placeholder="••••••••••••"
                        value={password}
                        onChangeText={handlePasswordChange}
                        isPassword
                        autoCapitalize="none"
                        autoComplete="new-password"
                        importantForAutofill="yes"
                        surface="elevated"
                        containerStyle={styles.noBottomMargin}
                        error={fieldErrors.password}
                        isSuccess={passwordsMatch && !fieldErrors.password}
                        leftIcon={<Lock size={15} color={passwordsMatch && !fieldErrors.password ? '#10b981' : iconColor} />}
                      />
                    </View>

                    <View style={isWideForm ? styles.twoColCell : undefined}>
                      <Input
                        label="Confirm Password"
                        required
                        placeholder="••••••••••••"
                        value={confirmPassword}
                        onChangeText={handleConfirmPasswordChange}
                        isPassword
                        autoCapitalize="none"
                        autoComplete="new-password"
                        importantForAutofill="yes"
                        surface="elevated"
                        containerStyle={styles.noBottomMargin}
                        error={fieldErrors.confirm_password}
                        isSuccess={passwordsMatch && !fieldErrors.confirm_password}
                        leftIcon={<Lock size={15} color={passwordsMatch && !fieldErrors.confirm_password ? '#10b981' : iconColor} />}
                      />
                    </View>
                  </View>

                  {/* Password Strength & Pattern Requirements Indicator */}
                  {password.length > 0 && (
                    <View style={styles.passwordStrengthContainer}>
                      <View style={styles.passwordStrengthRow}>
                        <View style={styles.strengthSegments}>
                          {[1, 2, 3, 4].map((seg) => (
                            <View
                              key={seg}
                              style={[
                                styles.strengthSegment,
                                {
                                  backgroundColor:
                                    passwordMetrics.score >= seg
                                      ? passwordMetrics.strengthColor
                                      : isDark
                                        ? '#262626'
                                        : '#e5e7eb',
                                },
                              ]}
                            />
                          ))}
                        </View>
                        <Text
                          variant="micro"
                          weight="semibold"
                          style={[
                            styles.strengthLabel,
                            { color: passwordMetrics.strengthColor },
                          ]}
                        >
                          {passwordMetrics.strengthLabel}
                        </Text>
                      </View>

                      {/* Compact Requirement Pattern Chips */}
                      <View style={styles.patternChipsRow}>
                        <View
                          style={[
                            styles.patternChip,
                            {
                              backgroundColor: passwordMetrics.hasMinLen
                                ? isDark
                                  ? '#064e3b33'
                                  : '#ecfdf5'
                                : isDark
                                  ? '#1a1a1a'
                                  : '#ffffff',
                              borderColor: passwordMetrics.hasMinLen
                                ? isDark
                                  ? '#059669'
                                  : '#10b981'
                                : cardBorder,
                            },
                          ]}
                        >
                          {passwordMetrics.hasMinLen ? (
                            <Check size={10} color="#10b981" strokeWidth={2.5} />
                          ) : (
                            <View
                              style={[
                                styles.patternDot,
                                { backgroundColor: isDark ? '#525252' : '#9ca3af' },
                              ]}
                            />
                          )}
                          <Text
                            variant="micro"
                            weight={passwordMetrics.hasMinLen ? 'semibold' : 'normal'}
                            style={{
                              color: passwordMetrics.hasMinLen
                                ? isDark
                                  ? '#34d399'
                                  : '#059669'
                                : isDark
                                  ? '#949494'
                                  : '#666666',
                            }}
                          >
                            8+ chars
                          </Text>
                        </View>

                        <View
                          style={[
                            styles.patternChip,
                            {
                              backgroundColor: passwordMetrics.hasUpperLower
                                ? isDark
                                  ? '#064e3b33'
                                  : '#ecfdf5'
                                : isDark
                                  ? '#1a1a1a'
                                  : '#ffffff',
                              borderColor: passwordMetrics.hasUpperLower
                                ? isDark
                                  ? '#059669'
                                  : '#10b981'
                                : cardBorder,
                            },
                          ]}
                        >
                          {passwordMetrics.hasUpperLower ? (
                            <Check size={10} color="#10b981" strokeWidth={2.5} />
                          ) : (
                            <View
                              style={[
                                styles.patternDot,
                                { backgroundColor: isDark ? '#525252' : '#9ca3af' },
                              ]}
                            />
                          )}
                          <Text
                            variant="micro"
                            weight={passwordMetrics.hasUpperLower ? 'semibold' : 'normal'}
                            style={{
                              color: passwordMetrics.hasUpperLower
                                ? isDark
                                  ? '#34d399'
                                  : '#059669'
                                : isDark
                                  ? '#949494'
                                  : '#666666',
                            }}
                          >
                            Upper & lower
                          </Text>
                        </View>

                        <View
                          style={[
                            styles.patternChip,
                            {
                              backgroundColor: passwordMetrics.hasNum
                                ? isDark
                                  ? '#064e3b33'
                                  : '#ecfdf5'
                                : isDark
                                  ? '#1a1a1a'
                                  : '#ffffff',
                              borderColor: passwordMetrics.hasNum
                                ? isDark
                                  ? '#059669'
                                  : '#10b981'
                                : cardBorder,
                            },
                          ]}
                        >
                          {passwordMetrics.hasNum ? (
                            <Check size={10} color="#10b981" strokeWidth={2.5} />
                          ) : (
                            <View
                              style={[
                                styles.patternDot,
                                { backgroundColor: isDark ? '#525252' : '#9ca3af' },
                              ]}
                            />
                          )}
                          <Text
                            variant="micro"
                            weight={passwordMetrics.hasNum ? 'semibold' : 'normal'}
                            style={{
                              color: passwordMetrics.hasNum
                                ? isDark
                                  ? '#34d399'
                                  : '#059669'
                                : isDark
                                  ? '#949494'
                                  : '#666666',
                            }}
                          >
                            1+ number
                          </Text>
                        </View>
                      </View>
                    </View>
                  )}

                  {/* Confirm Password Real-time Match Indicator */}
                  {passwordsMatch && !fieldErrors.password && !fieldErrors.confirm_password && (
                    <View style={styles.passwordMatchBadge}>
                      <CheckCircle2 size={13} color="#10b981" />
                      <Text variant="caption" weight="medium" style={{ color: '#10b981' }}>
                        Passwords match
                      </Text>
                    </View>
                  )}
                  {confirmPassword.length > 0 && !passwordsMatch && (
                    <View style={styles.confirmMatchContainer}>
                      <View style={styles.confirmMatchRow}>
                        <AlertCircle size={12} color="#ef4444" strokeWidth={2.5} />
                        <Text variant="caption" weight="medium" style={{ color: '#ef4444' }}>
                          Passwords do not match
                        </Text>
                      </View>
                    </View>
                  )}
                </MobileFormSectionCard>
              </View>

              {/* Terms and Privacy Agreement Checkbox */}
              <View
                style={[
                  styles.termsCard,
                  {
                    borderColor: Boolean(fieldErrors.terms)
                      ? isDark
                        ? '#f87171'
                        : '#ee0000'
                      : agreedToTerms
                      ? isDark
                        ? 'rgba(52, 211, 153, 0.4)'
                        : 'rgba(16, 185, 129, 0.4)'
                      : cardBorder,
                    backgroundColor: Boolean(fieldErrors.terms)
                      ? isDark
                        ? 'rgba(239, 68, 68, 0.08)'
                        : '#fef2f2'
                      : agreedToTerms
                      ? isDark
                        ? 'rgba(16, 185, 129, 0.08)'
                        : 'rgba(16, 185, 129, 0.05)'
                      : isDark
                      ? '#121212'
                      : '#fafafa',
                  },
                ]}
              >
                <Pressable
                  variant="toggle"
                  haptic="toggle"
                  style={styles.termsRow}
                  onPress={() => {
                    setAgreedToTerms((prev) => {
                      const next = !prev;
                      if (next) clearFieldError('terms');
                      return next;
                    });
                  }}
                  hitSlopToMin48={true}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: agreedToTerms }}
                  accessibilityLabel="Agree to Terms of Service and Privacy Policy"
                >
                  <View
                    style={[
                      styles.checkboxBox,
                      {
                        borderColor: Boolean(fieldErrors.terms)
                          ? '#ef4444'
                          : agreedToTerms
                          ? primarySkyBlue
                          : isDark
                          ? '#404040'
                          : '#d4d4d8',
                        backgroundColor: agreedToTerms ? primarySkyBlue : 'transparent',
                      },
                    ]}
                  >
                    {agreedToTerms && <Check size={12} color="#ffffff" strokeWidth={3} />}
                  </View>
                  <Text variant="caption" style={{ flex: 1, color: isDark ? '#949494' : '#666666' }}>
                    I have read and agree to the{' '}
                    <Text
                      variant="caption"
                      style={{ color: primarySkyBlue }}
                      onPress={() => router.push('/terms')}
                    >
                      Terms of Service
                    </Text>{' '}
                    and{' '}
                    <Text
                      variant="caption"
                      style={{ color: primarySkyBlue }}
                      onPress={() => router.push('/privacy')}
                    >
                      Privacy Policy
                    </Text>
                    .
                  </Text>
                </Pressable>
                {Boolean(fieldErrors.terms) && (
                  <View style={styles.termsErrorRow}>
                    <AlertCircle size={13} color="#ef4444" />
                    <Text variant="caption" style={styles.termsErrorText}>
                      {fieldErrors.terms}
                    </Text>
                  </View>
                )}
              </View>

              {/* Account Status Info Note Banner — Shown ONLY upon submission success */}
              {isSubmittedSuccess && (
                <View
                  style={[
                    styles.noteBox,
                    {
                      backgroundColor: isDark ? '#064e3b' : '#ecfdf5',
                      borderColor: isDark ? '#047857' : '#a7f3d0',
                    },
                  ]}
                >
                  <CheckCircle2 size={16} color="#10b981" style={{ marginTop: 2 }} />
                  <Text
                    variant="caption"
                    style={[
                      styles.noteText,
                      { color: isDark ? '#ecfdf5' : '#065f46' },
                    ]}
                  >
                    <Text variant="label" style={{ color: isDark ? '#ecfdf5' : '#065f46' }}>Note: </Text>
                    Account status will be “pending” until approved by an administrator.
                  </Text>
                </View>
              )}

              {/* Gated Submit Button — ALWAYS clickable unless submitting */}
              <MobileSubmitButton
                isReady={isAllMandatoryFilled && isDocReady && !isAnyUploading}
                isLoading={isLoading || isAnyUploading}
                onPress={handleSignup}
                label={isAnyUploading ? 'Uploading Documents...' : 'Request Platform Access'}
                loadingLabel={isAnyUploading ? 'Uploading Documents...' : 'Submitting Registration Request...'}
                missingCount={missingMandatoryCount}
                missingFields={missingFields}
                showHelperChip={false}
              />

              {/* Card Footer: Sign In Link */}
              <View style={[styles.cardFooter, { borderTopColor: cardBorder }]}>
                <Text variant="label" style={[styles.cardFooterText, { color: isDark ? '#949494' : '#666666' }]}>
                  Already have an account?
                </Text>
                <Pressable
                  variant="plain"
                  haptic="select"
                  onPress={() => {
                    router.push('/(auth)/login');
                  }}
                  hitSlopToMin48={true}
                  accessibilityRole="button"
                  accessibilityLabel="Sign in"
                >
                  <Text variant="label" style={[styles.signInLinkText, { color: primarySkyBlue }]}>
                    Sign in
                  </Text>
                </Pressable>
              </View>
            </View>
          </View>

          {/* Screen Footer & Copyright */}
          <View style={styles.screenFooter}>
            <Text
              variant="micro"
              style={[
                styles.copyrightText,
                { color: isDark ? '#737373' : '#8f8f8f' },
              ]}
            >
              &copy; {new Date().getFullYear()} REACH INTERNATIONAL. ALL RIGHTS RESERVED.
            </Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  desktopShowcasePanel: {
    height: '100%',
    borderRightWidth: 1,
    paddingHorizontal: 36,
    paddingVertical: 32,
    justifyContent: 'space-between',
    position: 'relative',
    overflow: 'hidden',
  },
  showcaseGlow: {
    position: 'absolute',
    top: '30%',
    left: '15%',
    width: 380,
    height: 380,
    borderRadius: 190,
    opacity: 0.9,
  },
  showcaseLogoContainer: {
    alignItems: 'flex-start',
    zIndex: 10,
  },
  showcaseHeroContent: {
    marginVertical: 'auto',
    zIndex: 10,
    gap: 24,
  },
  showcaseHeadingBlock: {
    gap: 2,
  },
  showcaseTitle: {},
  showcaseSubtitle: {},
  machineStageContainer: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
  },
  machinePedestalShadow: {
    position: 'absolute',
    bottom: 6,
    width: '82%',
    height: 18,
    borderRadius: 999,
    opacity: 0.45,
  },
  machineImage: {
    width: '100%',
    height: 220,
    zIndex: 2,
  },
  showcaseBottomSpacer: {
    height: 16,
  },
  mainWorkspace: {
    flex: 1,
  },
  keyboardContainer: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'space-between',
  },
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    width: '100%',
    paddingVertical: 8,
  },
  card: {
    width: '100%',
    borderRadius: 20,
    borderWidth: 1,
    ...Platform.select({
      ios: {
        shadowColor: '#000000',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.04,
        shadowRadius: 12,
      },
      android: {
        elevation: 1,
      },
      web: {
        boxShadow: '0 4px 12px -2px rgba(0, 0, 0, 0.05), 0 1px 3px rgba(0, 0, 0, 0.04)',
      } as any,
    }),
  },
  backRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
    marginBottom: 12,
    minHeight: 36,
  },
  logoContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  titleWrapper: {
    marginBottom: 16,
  },
  title: {},
  subtitle: {
    marginTop: 4,
  },
  noBottomMargin: {
    marginBottom: 0,
  },
  stackedFields: {
    width: '100%',
    gap: 14,
  },
  twoColRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    width: '100%',
  },
  twoColCell: {
    flex: 1,
    minWidth: 0,
  },
  supervisorWrapper: {
    paddingTop: 14,
    borderTopWidth: 1,
    marginTop: 2,
  },
  retrySupervisorBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 6,
    alignSelf: 'flex-start',
  },
  inlineSectionError: {
    color: '#ef4444',
    marginTop: 4,
    marginBottom: 2,
  },
  noteBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    marginTop: 4,
    marginBottom: 8,
  },
  noteText: {
    flex: 1,
  },
  termsCard: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 14,
    marginTop: 4,
    marginBottom: 14,
  },
  termsRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  checkboxBox: {
    width: 18,
    height: 18,
    borderRadius: 5,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  termsErrorText: {
    color: '#ef4444',
    marginTop: 4,
    marginLeft: 28,
  },
  cardFooter: {
    marginTop: 18,
    paddingTop: 16,
    borderTopWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  cardFooterText: {},
  signInLinkText: {},
  screenFooter: {
    width: '100%',
    paddingTop: 14,
    paddingBottom: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  copyrightText: {
    textAlign: 'center',
  },
  passwordStrengthContainer: {
    width: '100%',
    gap: 8,
  },
  passwordStrengthRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  strengthSegments: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  strengthSegment: {
    flex: 1,
    height: 4,
    borderRadius: 2,
  },
  strengthLabel: {
    minWidth: 44,
    textAlign: 'right',
  },
  patternChipsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  patternChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
  },
  patternDot: {
    width: 4,
    height: 4,
    borderRadius: 2,
  },
  confirmMatchContainer: {
    marginTop: 2,
  },
  confirmMatchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  draftNoticeWrapper: {
    marginBottom: 16,
    width: '100%',
  },
  draftAlertBox: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  draftNoticeContent: {
    flex: 1,
    flexDirection: 'column',
    gap: 6,
  },
  draftNoticeText: {
    color: '#0284c7',
  },
  startFreshButton: {
    alignSelf: 'flex-start',
    minHeight: 44,
    justifyContent: 'center',
    paddingVertical: 4,
  },
  startFreshText: {
    color: '#0284c7',
    textDecorationLine: 'underline',
  },
  progressContainer: {
    width: '100%',
    marginBottom: 16,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  progressHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  progressTrack: {
    width: '100%',
    height: 4,
    borderRadius: 2,
    overflow: 'hidden',
    marginBottom: 10,
  },
  progressFill: {
    height: '100%',
    borderRadius: 2,
  },
  stepChipsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  stepChipPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    minHeight: 36,
    paddingHorizontal: 6,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
  },
  activeStepHint: {
    marginTop: 8,
    textAlign: 'center',
  },
  sectionHintBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 8,
    borderWidth: 1,
  },
  passwordMatchBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 2,
  },
  termsErrorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 6,
  },
});
