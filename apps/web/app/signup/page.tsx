"use client";

import { useState, useRef, useMemo, useEffect, useCallback } from "react";
import { useFormDraft, saveFileDraft, removeFileDraft, readFileDraft, clearFileDrafts } from "@/lib/hooks/useFormDraft";
import Link from "next/link";
import Image from "next/image";
import { motion } from "framer-motion";
import { Info, Check, CheckCircle2, AlertCircle, ArrowLeft } from "lucide-react";
import { useSignupDocumentUploads } from "@/lib/hooks/useSignupDocumentUploads";
import type { DocType } from "@reachinternational/utils";
import { DocumentUploadCard } from "@/components/documents/DocumentUploadCard";
import {
  AnimatedMail,
  AnimatedLock,
  AnimatedUser,
  AnimatedPhone,
  AnimatedShieldCheck,
  AnimatedCreditCard,
  AnimatedBuilding2,
  AnimatedBriefcase,
} from "@/components/ui/animated-icons";
import { signup, getSupervisorsAction, type AuthFormState } from "@/app/actions/auth";
import { isSupervisedRole } from "@reachinternational/permissions";
import {
  isSignupSection1Complete,
  isSignupSection2Complete,
  isSignupSection3Complete,
  isSignupSection4Complete,
  isSignupSection5Complete,
  isSignupSection6Complete,
  validateSignupFormData,
} from "@reachinternational/validation";
import { useRouter } from "next/navigation";
import {
  Input,
  Alert,
  Breadcrumb,
  SearchableSelect,
  CustomTimePicker,
  ReachInternationalLogo,
  useToast,
  type SelectOption,
} from "@/components/ui";
import {
  UserAddressSection,
  FormSectionCard,
  FormSubmitButton,
} from "@/components/forms";
import {
  validateAadhaarNumber,
  validateLicenseNumber,
  formatAadhaar,
  validateBankAccountNumber,
  validateIfscCode,
  formatIfscCode,
  getStateById,
  computeShiftTiming,
  MACHINE_CATEGORY_SELECT_OPTIONS,
  normalizeMachineCategory,
  classifyError,
} from "@reachinternational/utils";

const signupRoleOptions: SelectOption[] = [
  { value: "operator", label: "Operator" },
  { value: "supervisor", label: "Supervisor" },
  { value: "manager", label: "Manager" },
  { value: "hr", label: "HR" },
];

// Allowlist for draft persistence — passwords are strictly excluded for security
const DRAFT_FIELDS = [
  "full_name", "email", "phone", "role", "supervisor_id", "machine_category",
  "shift_start_time", "shift_end_time",
  "street", "city", "district", "state", "state_id", "address",
  "bank_account_number", "bank_ifsc_code",
  "aadhaar_number", "license_number",
  "agreed_to_terms",
] as const;

const DRAFT_KEY = "signup_draft_v1";

export default function SignupPage() {
  const router = useRouter();
  const { toast } = useToast();
  const [state, setState] = useState<AuthFormState>({});
  const [pending, setPending] = useState(false);
  const isSubmittingRef = useRef(false);
  const [draftDismissed, setDraftDismissed] = useState(false);
  const [isSubmittedSuccess, setIsSubmittedSuccess] = useState(false);
  const [formValues, setFormValues] = useState({
    full_name: "",
    email: "",
    phone: "",
    role: "operator",
    supervisor_id: "",
    machine_category: "",
    shift_start_time: "08:00 AM",
    shift_end_time: "08:00 PM",
    street: "",
    city: "",
    district: "",
    state: "",
    state_id: "",
    address: "",
    bank_account_number: "",
    bank_ifsc_code: "",
    aadhaar_number: "",
    license_number: "",
    password: "",
    confirm_password: "",
  });
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [supervisorOptions, setSupervisorOptions] = useState<SelectOption[]>([]);
  const [loadingSupervisors, setLoadingSupervisors] = useState(false);
  const [supervisorError, setSupervisorError] = useState<string | null>(null);
  const [agreedToTerms, setAgreedToTerms] = useState(false);

  const draftValues = useMemo(
    () => ({
      ...formValues,
      agreed_to_terms: agreedToTerms,
    }),
    [formValues, agreedToTerms]
  );

  // Draft persistence: saves non-sensitive fields to localStorage (survives tab close/reload)
  const { restoredAt: textRestoredAt, clear: clearDraft } = useFormDraft(
    DRAFT_KEY,
    DRAFT_FIELDS,
    draftValues,
    (d) => {
      const cleanMachineCat = d.machine_category
        ? normalizeMachineCategory(d.machine_category) || d.machine_category
        : "";
      setFormValues((v) => ({
        ...v,
        ...d,
        machine_category: cleanMachineCat || v.machine_category,
        password: v.password,
        confirm_password: v.confirm_password,
      }));
      if (typeof d.agreed_to_terms === "boolean") {
        setAgreedToTerms(d.agreed_to_terms);
      }
    },
  );

  const [filesRestoredAt, setFilesRestoredAt] = useState<number | null>(null);
  const restoredAt = textRestoredAt || filesRestoredAt;

  const {
    slots: docSlots,
    uploadFile,
    retryUpload,
    ensureFreshSessionForSubmit,
    clearAll: clearDocumentSlots,
    isMandatoryReady,
    isAnyUploading,
  } = useSignupDocumentUploads();

  const handleSlotFileChange = useCallback(
    (docType: DocType, file: File | null) => {
      if (file) {
        saveFileDraft(DRAFT_KEY, docType === "driving_license" ? "license" : docType, file);
      } else {
        removeFileDraft(DRAFT_KEY, docType === "driving_license" ? "license" : docType);
      }
      uploadFile(docType, file);
      const errKey =
        docType === "bank_document"
          ? "bank_document_file"
          : docType === "aadhaar"
          ? "aadhaar_file"
          : "license_file";
      setFieldErrors((prev) => {
        if (!prev[errKey]) return prev;
        const copy = { ...prev };
        delete copy[errKey];
        return copy;
      });
    },
    [uploadFile]
  );

  // Restore files from IndexedDB on mount
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [bank, aadhaar, license] = await Promise.all([
          readFileDraft(DRAFT_KEY, "bank_document"),
          readFileDraft(DRAFT_KEY, "aadhaar"),
          readFileDraft(DRAFT_KEY, "license"),
        ]);
        if (cancelled) return;
        let restoredCount = 0;
        if (bank) {
          uploadFile("bank_document", bank);
          restoredCount++;
        }
        if (aadhaar) {
          uploadFile("aadhaar", aadhaar);
          restoredCount++;
        }
        if (license) {
          uploadFile("driving_license", license);
          restoredCount++;
        }
        if (restoredCount > 0) {
          setFilesRestoredAt(Date.now());
        }
      } catch (err) {
        console.warn("Draft file restore error:", err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [uploadFile]);

  const handleStartFresh = useCallback(() => {
    clearDraft();
    clearFileDrafts(DRAFT_KEY);
    clearDocumentSlots();
    setFilesRestoredAt(null);
    setDraftDismissed(true);
    setIsSubmittedSuccess(false);
    setFormValues({
      full_name: "",
      email: "",
      phone: "",
      role: "operator",
      supervisor_id: "",
      machine_category: "",
      shift_start_time: "08:00 AM",
      shift_end_time: "08:00 PM",
      street: "",
      city: "",
      district: "",
      state: "",
      state_id: "",
      address: "",
      bank_account_number: "",
      bank_ifsc_code: "",
      aadhaar_number: "",
      license_number: "",
      password: "",
      confirm_password: "",
    });
    setFieldErrors({});
    setState({});
    setAgreedToTerms(false);
  }, [clearDraft, clearDocumentSlots]);

  const loadSupervisors = useCallback(async () => {
    setLoadingSupervisors(true);
    setSupervisorError(null);
    try {
      const sups = await getSupervisorsAction();
      if (sups && sups.length > 0) {
        const uniqueSups = Array.from(
          new Map(sups.map((s) => [s.value, s])).values()
        );
        setSupervisorOptions(
          uniqueSups.map((s) => ({
            value: s.value,
            label: s.label,
          }))
        );
        setSupervisorError(null);
      } else {
        setSupervisorError("No active supervisors found.");
      }
    } catch (err) {
      console.error("Failed to load supervisors in signup page:", err);
      setSupervisorError("Unable to load supervisors. Tap to retry.");
    } finally {
      setLoadingSupervisors(false);
    }
  }, []);

  useEffect(() => {
    loadSupervisors();
  }, [loadSupervisors]);

  const shiftTimingSummary = useMemo(() => {
    if (!formValues.shift_start_time || !formValues.shift_end_time) return null;
    return computeShiftTiming({
      startTime: formValues.shift_start_time,
      endTime: formValues.shift_end_time,
    });
  }, [formValues.shift_start_time, formValues.shift_end_time]);

  const section1Complete = useMemo(() => {
    return isSignupSection1Complete({
      full_name: formValues.full_name,
      email: formValues.email,
      phone: formValues.phone,
      role: formValues.role,
      supervisor_id: formValues.supervisor_id,
      machine_category: formValues.machine_category,
    });
  }, [
    formValues.full_name,
    formValues.email,
    formValues.phone,
    formValues.role,
    formValues.supervisor_id,
    formValues.machine_category,
  ]);

  const section2Complete = useMemo(() => {
    return isSignupSection2Complete({
      shift_start_time: formValues.shift_start_time,
      shift_end_time: formValues.shift_end_time,
    });
  }, [formValues.shift_start_time, formValues.shift_end_time]);

  const section3Complete = useMemo(() => {
    return isSignupSection3Complete({
      street: formValues.street,
      address: formValues.address,
      city: formValues.city,
      district: formValues.district,
      state: formValues.state,
      state_id: formValues.state_id,
    });
  }, [
    formValues.street,
    formValues.address,
    formValues.city,
    formValues.district,
    formValues.state,
    formValues.state_id,
  ]);

  const section4Complete = useMemo(() => {
    return isSignupSection4Complete({
      bank_account_number: formValues.bank_account_number,
      bank_ifsc_code: formValues.bank_ifsc_code,
      has_bank_doc: docSlots.bank_document.status === "ready",
    });
  }, [formValues.bank_account_number, formValues.bank_ifsc_code, docSlots.bank_document.status]);

  const section5Complete = useMemo(() => {
    return isSignupSection5Complete({
      role: formValues.role,
      aadhaar_number: formValues.aadhaar_number,
      has_aadhaar_doc: docSlots.aadhaar.status === "ready",
      license_number: formValues.license_number,
      has_license_doc: docSlots.driving_license.status === "ready",
    });
  }, [
    formValues.role,
    formValues.aadhaar_number,
    docSlots.aadhaar.status,
    formValues.license_number,
    docSlots.driving_license.status,
  ]);

  const section6Complete = useMemo(() => {
    return isSignupSection6Complete({
      password: formValues.password,
      confirm_password: formValues.confirm_password,
      agreed_to_terms: agreedToTerms,
    });
  }, [formValues.password, formValues.confirm_password, agreedToTerms]);

  const passwordsMatch = useMemo(() => {
    return Boolean(
      formValues.password.length >= 8 &&
      formValues.confirm_password.length >= 8 &&
      formValues.password === formValues.confirm_password
    );
  }, [formValues.password, formValues.confirm_password]);

  const passwordMetrics = useMemo(() => {
    const pw = formValues.password;
    const hasMinLen = pw.length >= 8;
    const hasUpper = /[A-Z]/.test(pw);
    const hasLower = /[a-z]/.test(pw);
    const hasNum = /\d/.test(pw);
    const hasSpecial = /[^A-Za-z0-9]/.test(pw);

    let score = 0;
    if (pw.length > 0) {
      if (hasMinLen) score += 1;
      if (hasUpper && hasLower) score += 1;
      if (hasNum) score += 1;
      if (hasSpecial) score += 1;
    }

    let strengthLabel = "Weak";
    let barColor = "bg-rose-500";
    let labelColor = "text-rose-600 dark:text-rose-400";
    if (score >= 4) {
      strengthLabel = "Strong";
      barColor = "bg-emerald-500";
      labelColor = "text-emerald-600 dark:text-emerald-400";
    } else if (score === 3) {
      strengthLabel = "Good";
      barColor = "bg-sky-500";
      labelColor = "text-sky-600 dark:text-sky-400";
    } else if (score === 2) {
      strengthLabel = "Fair";
      barColor = "bg-amber-500";
      labelColor = "text-amber-600 dark:text-amber-400";
    }

    return {
      score,
      strengthLabel,
      barColor,
      labelColor,
      hasMinLen,
      hasUpperLower: hasUpper && hasLower,
      hasNum,
    };
  }, [formValues.password]);

  const isAllMandatoryFilled = useMemo(() => {
    return (
      section1Complete &&
      section2Complete &&
      section3Complete &&
      section4Complete &&
      section5Complete &&
      section6Complete
    );
  }, [
    section1Complete,
    section2Complete,
    section3Complete,
    section4Complete,
    section5Complete,
    section6Complete,
  ]);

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

  const scrollToSection = useCallback((secNum: number) => {
    const elementIdMap: Record<number, string> = {
      1: "section-account-role",
      2: "section-work-shift",
      3: "section-address-details",
      4: "section-banking-details",
      5: "section-identity-verification",
      6: "section-security-credentials",
    };
    const targetId = elementIdMap[secNum];
    if (targetId) {
      const elem = document.getElementById(targetId);
      if (elem) {
        elem.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }
  }, []);

  const missingMandatoryList = useMemo(() => {
    const list: string[] = [];
    if (!formValues.full_name.trim() || formValues.full_name.trim().length < 2) {
      list.push("Full Name");
    }
    if (!formValues.email.trim() || !formValues.email.includes("@")) {
      list.push("Email Address");
    }
    if (formValues.phone.trim().replace(/\D/g, "").length < 10) {
      list.push("Mobile Number");
    }
    if (isSupervisedRole(formValues.role) && !formValues.supervisor_id.trim()) {
      list.push("Supervisor");
    }
    if (formValues.role === "operator" && !formValues.machine_category.trim()) {
      list.push("Machine Category");
    }
    if (!formValues.shift_start_time.trim() || !formValues.shift_end_time.trim()) {
      list.push("Shift Timing");
    }
    if (!(formValues.street || formValues.address).trim()) {
      list.push("Street Address");
    }
    if (!formValues.city.trim()) {
      list.push("City");
    }
    if (!formValues.district.trim()) {
      list.push("District");
    }
    if (!formValues.state.trim() && !formValues.state_id) {
      list.push("State");
    }
    if (!formValues.bank_account_number.trim() || !validateBankAccountNumber(formValues.bank_account_number).isValid) {
      list.push("Bank Account Number");
    }
    if (!formValues.bank_ifsc_code.trim() || !validateIfscCode(formValues.bank_ifsc_code).isValid) {
      list.push("IFSC Code");
    }
    if (docSlots.bank_document.status !== "ready") {
      list.push(
        docSlots.bank_document.status === "uploading" || docSlots.bank_document.status === "compressing"
          ? "Bank Document (Uploading...)"
          : "Bank Document Photo"
      );
    }
    if (formValues.aadhaar_number.trim().replace(/\D/g, "").length !== 12) {
      list.push("Aadhaar Number");
    }
    if (docSlots.aadhaar.status !== "ready") {
      list.push(
        docSlots.aadhaar.status === "uploading" || docSlots.aadhaar.status === "compressing"
          ? "Aadhaar Document (Uploading...)"
          : "Aadhaar Document Photo"
      );
    }
    if (formValues.role === "operator") {
      if (!formValues.license_number.trim() || !validateLicenseNumber(formValues.license_number).isValid) {
        list.push("Driving Licence Number");
      }
      if (docSlots.driving_license.status !== "ready") {
        list.push(
          docSlots.driving_license.status === "uploading" || docSlots.driving_license.status === "compressing"
            ? "Licence Document (Uploading...)"
            : "Licence Document Photo"
        );
      }
    }
    if (formValues.password.length < 8) {
      list.push("Password");
    }
    if (formValues.confirm_password.length < 8 || formValues.password !== formValues.confirm_password) {
      list.push("Confirm Password");
    }
    if (!agreedToTerms) {
      list.push("Terms & Privacy Policy");
    }
    return list;
  }, [
    formValues.full_name,
    formValues.email,
    formValues.phone,
    formValues.role,
    formValues.supervisor_id,
    formValues.machine_category,
    formValues.shift_start_time,
    formValues.shift_end_time,
    formValues.street,
    formValues.address,
    formValues.city,
    formValues.district,
    formValues.state,
    formValues.state_id,
    formValues.bank_account_number,
    formValues.bank_ifsc_code,
    docSlots.bank_document.status,
    formValues.aadhaar_number,
    docSlots.aadhaar.status,
    formValues.license_number,
    docSlots.driving_license.status,
    formValues.password,
    formValues.confirm_password,
    agreedToTerms,
  ]);

  const handleAddressChange = (field: "street" | "city" | "district" | "state" | "state_id", value: string) => {
    if (field === "street") {
      setFormValues((prev) => ({ ...prev, street: value, address: value }));
    } else if (field === "state_id") {
      const matchedState = getStateById(value);
      setFormValues((prev) => ({
        ...prev,
        state_id: value,
        state: matchedState ? matchedState.name : prev.state,
      }));
    } else {
      setFormValues((prev) => ({ ...prev, [field]: value }));
    }

    if (
      fieldErrors[field] ||
      (field === "state_id" && fieldErrors.state) ||
      (field === "street" && (fieldErrors.street || fieldErrors.address))
    ) {
      setFieldErrors((prev) => {
        const copy = { ...prev };
        delete copy[field];
        if (field === "state_id") delete copy.state;
        if (field === "street") {
          delete copy.street;
          delete copy.address;
        }
        return copy;
      });
    }
  };

  const handleChange = (field: string, value: string) => {
    let formattedVal = value;
    if (field === "bank_account_number") {
      formattedVal = value.replace(/\D/g, "").slice(0, 20);
    } else if (field === "bank_ifsc_code") {
      formattedVal = formatIfscCode(value).slice(0, 11);
    } else if (field === "aadhaar_number") {
      formattedVal = formatAadhaar(value);
    } else if (field === "license_number") {
      formattedVal = value.toUpperCase();
    }

    if (field === "state_id") {
      const matchedState = getStateById(value);
      setFormValues((prev) => ({
        ...prev,
        state_id: value,
        state: matchedState ? matchedState.name : prev.state,
      }));
    } else if (field === "street") {
      setFormValues((prev) => ({ ...prev, street: formattedVal, address: formattedVal }));
    } else if (field === "address") {
      setFormValues((prev) => ({ ...prev, address: formattedVal, street: formattedVal }));
    } else if (field === "machine_category") {
      const norm = normalizeMachineCategory(value) || value;
      setFormValues((prev) => ({ ...prev, machine_category: norm }));
      setFieldErrors((prev) => {
        if (!prev.machine_category) return prev;
        const copy = { ...prev };
        delete copy.machine_category;
        return copy;
      });
      return;
    } else {
      setFormValues((prev) => ({ ...prev, [field]: formattedVal }));
    }

    if (field === "password" || field === "confirm_password") {
      const p = field === "password" ? formattedVal : formValues.password;
      const cp = field === "confirm_password" ? formattedVal : formValues.confirm_password;
      if (p && cp && p === cp) {
        setFieldErrors((prev) => {
          if (!prev.confirm_password) return prev;
          const copy = { ...prev };
          delete copy.confirm_password;
          return copy;
        });
      }
    }

    // Instant validation for Bank Account Number
    if (field === "bank_account_number") {
      if (formattedVal.length >= 9) {
        const res = validateBankAccountNumber(formattedVal);
        if (!res.isValid) {
          setFieldErrors((prev) => ({ ...prev, bank_account_number: res.error || "Invalid bank account number" }));
          return;
        }
      }
    }

    // Instant validation for IFSC Code
    if (field === "bank_ifsc_code") {
      if (formattedVal.length === 11) {
        const res = validateIfscCode(formattedVal);
        if (!res.isValid) {
          setFieldErrors((prev) => ({ ...prev, bank_ifsc_code: res.error || "Invalid IFSC code" }));
          return;
        }
      }
    }

    // Instant validation for Aadhaar
    if (field === "aadhaar_number") {
      const clean = formattedVal.replace(/\D/g, "");
      if (clean.length === 12) {
        const res = validateAadhaarNumber(clean);
        if (!res.isValid) {
          setFieldErrors((prev) => ({ ...prev, aadhaar_number: res.error || "Invalid Aadhaar number" }));
          return;
        }
      }
    }

    if (
      fieldErrors[field] ||
      (field === "state_id" && fieldErrors.state) ||
      ((field === "street" || field === "address") && (fieldErrors.street || fieldErrors.address))
    ) {
      setFieldErrors((prev) => {
        const copy = { ...prev };
        delete copy[field];
        if (field === "state_id") delete copy.state;
        if (field === "street" || field === "address") {
          delete copy.street;
          delete copy.address;
        }
        return copy;
      });
    }
  };

  const handleBlur = (field: string) => {
    if (field === "bank_account_number" && formValues.bank_account_number.trim()) {
      const res = validateBankAccountNumber(formValues.bank_account_number);
      if (!res.isValid) {
        setFieldErrors((prev) => ({ ...prev, bank_account_number: res.error || "Invalid bank account number" }));
      }
    } else if (field === "bank_ifsc_code" && formValues.bank_ifsc_code.trim()) {
      const res = validateIfscCode(formValues.bank_ifsc_code);
      if (!res.isValid) {
        setFieldErrors((prev) => ({ ...prev, bank_ifsc_code: res.error || "Invalid IFSC code format" }));
      }
    } else if (field === "aadhaar_number" && formValues.aadhaar_number.trim()) {
      const res = validateAadhaarNumber(formValues.aadhaar_number);
      if (!res.isValid) {
        setFieldErrors((prev) => ({ ...prev, aadhaar_number: res.error || "Invalid Aadhaar number" }));
      }
    } else if (field === "license_number" && formValues.license_number.trim()) {
      const res = validateLicenseNumber(formValues.license_number);
      if (!res.isValid) {
        setFieldErrors((prev) => ({ ...prev, license_number: res.error || "Invalid driving licence format" }));
      }
    }
  };

  function isRedirectError(error: unknown): boolean {
    if (typeof error !== "object" || error === null) return false;
    const err = error as Record<string, unknown>;
    if (typeof err.digest === "string" && err.digest.startsWith("NEXT_REDIRECT")) {
      return true;
    }
    if (err.message === "NEXT_REDIRECT") {
      return true;
    }
    return false;
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (isSubmittingRef.current || pending) return;

    // Client-side pre-flight checks using canonical monorepo validator
    const resolvedStreet = (formValues.street || formValues.address || "").trim();
    const validationRes = validateSignupFormData({
      fullName: formValues.full_name,
      email: formValues.email,
      phone: formValues.phone,
      role: formValues.role,
      supervisorId: isSupervisedRole(formValues.role) ? formValues.supervisor_id : null,
      machineCategory: formValues.role === "operator" ? formValues.machine_category : null,
      shiftStartTime: formValues.shift_start_time,
      shiftEndTime: formValues.shift_end_time,
      street: resolvedStreet,
      city: formValues.city,
      district: formValues.district,
      state: formValues.state,
      stateId: formValues.state_id ? Number(formValues.state_id) : null,
      bankAccountNumber: formValues.bank_account_number,
      bankIfscCode: formValues.bank_ifsc_code,
      hasBankDoc: docSlots.bank_document.status === "ready",
      aadhaarNumber: formValues.aadhaar_number,
      hasAadhaarDoc: docSlots.aadhaar.status === "ready",
      licenseNumber: formValues.license_number,
      hasLicenseDoc: docSlots.driving_license.status === "ready",
      password: formValues.password,
      confirmPassword: formValues.confirm_password,
      agreedToTerms: agreedToTerms,
    });

    const errors: Record<string, string> = {};
    if (!validationRes.isValid) {
      for (const [k, v] of Object.entries(validationRes.errors)) {
        if (k === "fullName") errors.full_name = v;
        else if (k === "supervisorId") errors.supervisor_id = v;
        else if (k === "machineCategory") errors.machine_category = v;
        else if (k === "shiftStartTime") errors.shift_start_time = v;
        else if (k === "shiftEndTime") errors.shift_end_time = v;
        else if (k === "bankAccountNumber") errors.bank_account_number = v;
        else if (k === "bankIfscCode") errors.bank_ifsc_code = v;
        else if (k === "bank_doc" || k === "hasBankDoc") errors.bank_document_file = v;
        else if (k === "aadhaarNumber") errors.aadhaar_number = v;
        else if (k === "aadhaar_doc" || k === "hasAadhaarDoc") errors.aadhaar_file = v;
        else if (k === "licenseNumber") errors.license_number = v;
        else if (k === "license_doc" || k === "hasLicenseDoc") errors.license_file = v;
        else if (k === "confirmPassword") errors.confirm_password = v;
        else errors[k] = v;
      }
    }

    if (docSlots.bank_document.status === "failed") {
      errors.bank_document_file = docSlots.bank_document.error || "Bank document upload failed. Please reselect.";
    }
    if (docSlots.aadhaar.status === "failed") {
      errors.aadhaar_file = docSlots.aadhaar.error || "Aadhaar document upload failed. Please reselect.";
    }
    const isOperator = formValues.role === "operator";
    if (isOperator && docSlots.driving_license.status === "failed") {
      errors.license_file = docSlots.driving_license.error || "Licence document upload failed. Please reselect.";
    }

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      isSubmittingRef.current = false;
      setPending(false);
      toast("error", "Please Complete All Required Fields", "Please fill in all highlighted fields to submit your registration.");

      // Auto-scroll to first error element
      const firstErrorKey = Object.keys(errors)[0];
      const elementIdMap: Record<string, string> = {
        full_name: "signup-full-name",
        email: "signup-email",
        phone: "signup-phone",
        role: "signup-role-container",
        supervisor_id: "signup-supervisor",
        machine_category: "signup-machine-category",
        shift_start_time: "signup-shift-start",
        shift_end_time: "signup-shift-end",
        street: "signup-street",
        address: "signup-street",
        city: "signup-city",
        district: "signup-district",
        state: "signup-state-container",
        bank_account_number: "signup-bank-account",
        bank_ifsc_code: "signup-bank-ifsc",
        bank_document_file: "doc-upload-bank_document",
        aadhaar_number: "signup-aadhaar",
        aadhaar_file: "doc-upload-aadhaar",
        license_number: "signup-license",
        license_file: "doc-upload-driving_license",
        password: "signup-password",
        confirm_password: "signup-confirm-password",
        terms: "agree_to_terms_container",
      };
      const targetId = elementIdMap[firstErrorKey] || `signup-${firstErrorKey}`;
      const elem = document.getElementById(targetId);
      if (elem) {
        elem.scrollIntoView({ behavior: "smooth", block: "center" });
        elem.focus?.();
      }
      return;
    }

    if (isAnyUploading) {
      toast("info", "Uploads in Progress", "Please wait for your documents to finish uploading.");
      return;
    }

    if (!isMandatoryReady) {
      toast("error", "Documents Required", "Please ensure your mandatory documents are uploaded.");
      return;
    }

    isSubmittingRef.current = true;
    setPending(true);
    setState({});
    setFieldErrors({});

    // Ensure session is fresh (< 1.5h) before finalizing
    let sessionToken: string | null = null;
    try {
      const sessionRes = await ensureFreshSessionForSubmit();
      if (!sessionRes.ok || !sessionRes.session) {
        isSubmittingRef.current = false;
        setPending(false);
        toast("error", "Upload Session Expired", sessionRes.error || "Please reselect your document photos.");
        return;
      }
      sessionToken = sessionRes.session;
    } catch (sessionErr: unknown) {
      isSubmittingRef.current = false;
      setPending(false);
      console.error("[Signup] Session refresh error:", sessionErr);
      toast("error", "Session Error", "Could not establish secure upload session. Please try again.");
      return;
    }

    const formData = new FormData();

    // Pass staging session tokens
    formData.set("staging_session_token", sessionToken);
    formData.set("session", sessionToken);

    formData.set("full_name", formValues.full_name.trim());
    formData.set("email", formValues.email.trim());
    formData.set("phone", formValues.phone.trim());
    formData.set("role", formValues.role);
    formData.set("supervisor_id", formValues.supervisor_id.trim());
    if (formValues.role === "operator" && formValues.machine_category.trim()) {
      formData.set("machine_category", formValues.machine_category.trim());
    }
    formData.set("shift_start_time", formValues.shift_start_time.trim());
    formData.set("shift_end_time", formValues.shift_end_time.trim());
    formData.set(
      "shift_time",
      formValues.shift_start_time.trim() && formValues.shift_end_time.trim()
        ? `${formValues.shift_start_time.trim()} - ${formValues.shift_end_time.trim()}`
        : formValues.shift_start_time.trim() || formValues.shift_end_time.trim() || ""
    );
    formData.set("street", resolvedStreet);
    formData.set("address", resolvedStreet);
    formData.set("city", formValues.city.trim());
    formData.set("district", formValues.district.trim());
    formData.set("state", formValues.state.trim());
    if (formValues.state_id) {
      formData.set("state_id", String(formValues.state_id));
    }
    formData.set("bank_account_number", formValues.bank_account_number.trim());
    formData.set("bank_ifsc_code", formValues.bank_ifsc_code.trim().toUpperCase());
    formData.set("aadhaar_number", formValues.aadhaar_number.trim());
    if (formValues.license_number.trim()) {
      formData.set("license_number", formValues.license_number.trim().toUpperCase());
    }
    formData.set("password", formValues.password);
    formData.set("confirm_password", formValues.confirm_password);

    try {
      const result = await signup({}, formData);
      setState(result);

      // On successful signup: clear draft, trigger toast notification, and redirect to login page
      if (result.message && !result.error) {
        setIsSubmittedSuccess(true);
        clearDraft();
        clearFileDrafts(DRAFT_KEY);
        clearDocumentSlots();
        setFilesRestoredAt(null);
        toast(
          "success",
          "Registration Request Submitted! 🎉",
          "Your account is pending administrator approval. After approval from the administrator, you can log in."
        );
        setTimeout(() => {
          router.push("/login?message=registration_submitted");
        }, 1200);
        return;
      }

      if (result.fieldErrors) {
        setFieldErrors(result.fieldErrors);
      } else {
        setFieldErrors({});
      }

      if (result.error) {
        const errInfo = classifyError(result.error);
        toast("error", errInfo.title || "Registration Error", errInfo.message);
      }

      if (result.fieldValues) {
        setFormValues((prev) => ({
          ...prev,
          full_name: result.fieldValues?.full_name ?? prev.full_name,
          email: result.fieldValues?.email ?? prev.email,
          phone: result.fieldValues?.phone ?? prev.phone,
          role: result.fieldValues?.role ?? prev.role,
          supervisor_id: result.fieldValues?.supervisor_id ?? prev.supervisor_id,
          machine_category: result.fieldValues?.machine_category ?? prev.machine_category,
          shift_start_time: result.fieldValues?.shift_start_time ?? prev.shift_start_time,
          shift_end_time: result.fieldValues?.shift_end_time ?? prev.shift_end_time,
          city: result.fieldValues?.city ?? prev.city,
          district: result.fieldValues?.district ?? prev.district,
          state: result.fieldValues?.state ?? prev.state,
          state_id: result.fieldValues?.state_id ?? prev.state_id,
          street: result.fieldValues?.street ?? result.fieldValues?.address ?? prev.street,
          address: result.fieldValues?.address ?? result.fieldValues?.street ?? prev.address,
          bank_account_number: result.fieldValues?.bank_account_number ?? prev.bank_account_number,
          bank_ifsc_code: result.fieldValues?.bank_ifsc_code ?? prev.bank_ifsc_code,
          aadhaar_number: result.fieldValues?.aadhaar_number ?? prev.aadhaar_number,
          license_number: result.fieldValues?.license_number ?? prev.license_number,
        }));
      }

      isSubmittingRef.current = false;
      setPending(false);
    } catch (err: unknown) {
      if (isRedirectError(err)) {
        throw err;
      }
      console.error("[Signup] Submission error:", err);
      isSubmittingRef.current = false;
      setPending(false);

      const errInfo = classifyError(err);
      toast("error", errInfo.title, errInfo.message);
      setState({ error: errInfo.message });
    }
  }

  return (
    <div className="min-h-screen min-h-[100dvh] w-full flex flex-col lg:flex-row bg-[var(--color-canvas)] text-[var(--color-ink)] lg:h-screen lg:max-h-screen lg:overflow-hidden select-none">
      {/* ============================================================
          Left: Visual & Industrial Fleet Showcase Panel (Desktop only)
          40% width, restrained dark charcoal/cool gray surface
          ============================================================ */}
      <div className="relative hidden lg:flex flex-col justify-between h-full lg:w-[40%] p-8 xl:p-10 2xl:p-12 border-r border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] overflow-hidden shrink-0">
        {/* Minimal atmospheric Reach Blue glow behind machine */}
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[440px] h-[440px] bg-[radial-gradient(circle_at_center,rgba(2,132,199,0.09)_0%,rgba(2,132,199,0.02)_50%,transparent_70%)] dark:bg-[radial-gradient(circle_at_center,rgba(14,165,233,0.12)_0%,rgba(14,165,233,0.03)_50%,transparent_70%)] rounded-full blur-3xl pointer-events-none" />

        {/* Top Header / Logo */}
        <div className="flex items-center justify-between z-10">
          <Link
            href="/"
            className="inline-flex items-center group focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 rounded-lg transition-transform hover:scale-[1.01]"
            aria-label="Reach International Home"
          >
            <ReachInternationalLogo variant="full" size={28} />
          </Link>
        </div>

        {/* Hero Central Content: Industrial & Fleet Platform Identity */}
        <div className="my-auto flex flex-col gap-6 xl:gap-8 max-w-md xl:max-w-lg z-10 py-4">
          <div className="flex flex-col gap-2">
            <h1 className="text-3xl sm:text-4xl xl:text-5xl font-bold tracking-tight text-[var(--color-ink)] leading-[1.1]">
              Manage your fleet.
              <br />
              <span className="text-sky-600 dark:text-sky-400">
                Track every hour.
              </span>
            </h1>
          </div>

          {/* Machine Showcase Stage with Ground Shadow Pedestal */}
          <div className="relative pt-2 pb-1 flex items-center justify-center">
            {/* Ground Shadow Pedestal under boom lift wheels */}
            <div className="absolute bottom-1 left-1/2 -translate-x-1/2 w-[90%] max-w-[360px] xl:max-w-[420px] h-6 bg-[radial-gradient(ellipse_at_center,rgba(0,0,0,0.18)_0%,rgba(0,0,0,0.04)_50%,transparent_70%)] dark:bg-[radial-gradient(ellipse_at_center,rgba(0,0,0,0.85)_0%,rgba(0,0,0,0.25)_50%,transparent_70%)] blur-[4px] pointer-events-none z-0" />

            {/* Industrial Machinery Transparent PNG Asset */}
            <div className="relative z-10 w-full max-w-[340px] xl:max-w-[400px] 2xl:max-w-[440px] transition-transform duration-500 hover:scale-[1.02]">
              <Image
                src="/loginpageimage.png"
                alt="Reach International Aerial Boom Lift Fleet Equipment"
                width={800}
                height={533}
                priority
                className="w-full h-auto max-h-[32vh] xl:max-h-[36vh] object-contain drop-shadow-sm dark:drop-shadow-[0_12px_24px_rgba(0,0,0,0.6)] select-none pointer-events-none"
              />
            </div>
          </div>
        </div>

        {/* Minimal Bottom Spacer */}
        <div className="h-4 z-10" />
      </div>

      {/* ============================================================
          Right: Dedicated Registration Workspace (60% width on desktop)
          Clean floating card, responsive single-focus view on mobile
          ============================================================ */}
      <div className="relative flex-1 lg:w-[60%] w-full min-h-screen lg:h-full flex flex-col justify-between items-center px-4 py-5 sm:px-6 sm:py-8 lg:px-8 lg:py-6 xl:px-10 xl:py-8 overflow-y-auto bg-[var(--color-canvas)]">
        {/* Top Spacer for balanced desktop vertical distribution */}
        <div className="hidden lg:block w-full h-1 shrink-0" />
        <div className="w-full flex items-center justify-center my-auto py-1 sm:py-2">
          <motion.div
            initial={{ opacity: 0, y: 8, scale: 0.99 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
            className="w-full max-w-xl lg:max-w-2xl bg-[var(--color-canvas-elevated)] rounded-2xl border border-[var(--color-hairline)] p-5 sm:p-7 lg:p-8 shadow-[var(--shadow-floating)] text-[var(--color-ink)] relative overflow-hidden"
          >
            {/* Desktop & Tablet Breadcrumb */}
            <Breadcrumb
              items={[
                { label: "Sign In", href: "/login" },
                { label: "Create Account" },
              ]}
              homeHref="/"
              className="mb-4"
            />

            {/* Mobile Only: Back to Sign In */}
            <Link
              href="/login"
              className="inline-flex md:hidden items-center gap-1.5 text-xs font-medium text-[var(--color-mute)] hover:text-[var(--color-ink)] transition-colors mb-4 group"
            >
              <ArrowLeft size={14} className="transition-transform group-hover:-translate-x-0.5" />
              <span>Back to sign in</span>
            </Link>

            {/* Mobile Only: Top Header Logo */}
            <div className="flex lg:hidden flex-col items-center justify-center mb-4">
              <Link href="/" className="flex items-center group focus:outline-none" aria-label="Reach International">
                <ReachInternationalLogo variant="full" size={26} />
              </Link>
            </div>

            {/* Card Header */}
            <div className="mb-5">
              <h2 className="text-xl sm:text-2xl font-semibold tracking-tight text-[var(--color-ink)]">
                Create an account
              </h2>
              <p className="text-xs sm:text-[13px] text-[var(--color-mute)] mt-1">
                Enter your details to request platform access
              </p>
            </div>

            {/* Global Error Banner */}
            {state.error && Object.keys(fieldErrors).length === 0 && (
              <div className="mb-4">
                <Alert
                  variant="error"
                  onDismiss={() => setState((prev) => ({ ...prev, error: undefined }))}
                >
                  {state.error}
                </Alert>
              </div>
            )}

            {/* Draft Restored Notice */}
            {restoredAt && !draftDismissed && (
              <div className="mb-4">
                <Alert
                  variant="info"
                  onDismiss={() => setDraftDismissed(true)}
                  action={
                    <button
                      type="button"
                      onClick={handleStartFresh}
                      className="text-xs font-semibold text-sky-700 dark:text-sky-300 hover:underline cursor-pointer"
                    >
                      Start fresh
                    </button>
                  }
                >
                  Draft restored from {new Date(restoredAt).toLocaleString()}. Re-enter your password to continue.
                </Alert>
              </div>
            )}

            {/* Registration Progress Stepper */}
            <div className="mb-5 p-3 sm:p-3.5 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas)]">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[11px] font-mono font-medium uppercase tracking-wider text-[var(--color-mute)]">
                  Setup Progress
                </span>
                <span
                  className={`text-[11px] font-mono font-medium tabular-nums ${
                    completedSectionsCount === 6
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-sky-600 dark:text-sky-400"
                  }`}
                >
                  {completedSectionsCount}/6 completed ({progressPercent}%)
                </span>
              </div>
              {/* Progress Bar Track */}
              <div className="w-full h-1 rounded-full bg-[var(--color-hairline)] overflow-hidden mb-2.5">
                <motion.div
                  className={`h-full rounded-full transition-colors ${
                    completedSectionsCount === 6 ? "bg-emerald-500" : "bg-[var(--color-primary)]"
                  }`}
                  initial={{ width: 0 }}
                  animate={{ width: `${progressPercent}%` }}
                  transition={{ duration: 0.3, ease: "easeOut" }}
                />
              </div>
              {/* Quick Section Jump Pills */}
              {(() => {
                const signupSteps = [
                  { num: 1, label: "Account", title: "Account & Role", done: section1Complete },
                  { num: 2, label: "Shift", title: "Work Shift Schedule", done: section2Complete },
                  { num: 3, label: "Address", title: "Address Details", done: section3Complete },
                  { num: 4, label: "Bank", title: "Banking Details", done: section4Complete },
                  { num: 5, label: "ID", title: "Identity Verification", done: section5Complete },
                  { num: 6, label: "Security", title: "Security Credentials", done: section6Complete },
                ];
                const currentActiveStep = signupSteps.find((s) => !s.done)?.num ?? 6;
                const activeStepInfo = signupSteps.find((s) => s.num === currentActiveStep);

                return (
                  <>
                    <div className="grid grid-cols-6 gap-1 sm:gap-1.5">
                      {signupSteps.map((step) => {
                        const isActiveStep = !step.done && step.num === currentActiveStep;
                        return (
                          <button
                            key={step.num}
                            type="button"
                            onClick={() => scrollToSection(step.num)}
                            className={`flex items-center justify-center gap-1 min-h-[36px] py-1 px-1.5 rounded-lg border text-[11px] font-medium transition-colors cursor-pointer ${
                              step.done
                                ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/15"
                                : isActiveStep
                                ? "bg-sky-500/10 border-sky-500/35 text-sky-700 dark:text-sky-300 font-semibold"
                                : "bg-[var(--color-hairline-soft)] border-[var(--color-hairline)] text-[var(--color-mute)] hover:bg-[var(--color-hairline)] hover:text-[var(--color-ink)]"
                            }`}
                            title={`Jump to step ${step.num}: ${step.title}`}
                          >
                            {step.done ? (
                              <Check size={12} className="shrink-0 stroke-[2.5]" />
                            ) : (
                              <span className="font-mono text-[10px]">{step.num}</span>
                            )}
                            <span className="truncate hidden sm:inline">{step.label}</span>
                          </button>
                        );
                      })}
                    </div>
                    {activeStepInfo && (
                      <p className="mt-2 text-center text-[11px] text-[var(--color-mute)] sm:hidden">
                        {completedSectionsCount === 6
                          ? "All 6 sections complete · Ready to submit"
                          : `Step ${activeStepInfo.num} of 6 · ${activeStepInfo.title}`}
                      </p>
                    )}
                  </>
                );
              })()}
            </div>

            {/* Registration Form */}
            <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-3.5 sm:gap-4">
              {/* Hidden Inputs for Shift Timing */}
              <input type="hidden" name="shift_start_time" value={formValues.shift_start_time} />
              <input type="hidden" name="shift_end_time" value={formValues.shift_end_time} />
              <input
                type="hidden"
                name="shift_time"
                value={
                  formValues.shift_start_time.trim() && formValues.shift_end_time.trim()
                    ? `${formValues.shift_start_time.trim()} - ${formValues.shift_end_time.trim()}`
                    : formValues.shift_start_time.trim() || formValues.shift_end_time.trim() || ""
                }
              />

              {/* Section 1: Account Information & Role */}
              <FormSectionCard
                id="section-account-role"
                stepNumber={1}
                title="Account & Role"
                isMandatory={true}
                isCompleted={section1Complete}
              >
                <div className="space-y-3">
                  {/* Row 1: Full Name | Email */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <Input
                      id="signup-full-name"
                      name="full_name"
                      label="Full Name"
                      type="text"
                      value={formValues.full_name}
                      onChange={(e) => handleChange("full_name", e.target.value)}
                      placeholder="Rahul Sharma"
                      required
                      autoComplete="name"
                      surface="elevated"
                      error={fieldErrors.full_name}
                      icon={<AnimatedUser size={15} />}
                    />

                    <Input
                      id="signup-email"
                      name="email"
                      label="Email Address"
                      type="email"
                      value={formValues.email}
                      onChange={(e) => handleChange("email", e.target.value)}
                      placeholder="rahul@domain.com"
                      required
                      autoComplete="email"
                      surface="elevated"
                      error={fieldErrors.email}
                      icon={<AnimatedMail size={15} />}
                    />
                  </div>

                  {/* Row 2: Mobile Number | Role */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <Input
                      id="signup-phone"
                      name="phone"
                      label="Mobile Number"
                      type="tel"
                      value={formValues.phone}
                      onChange={(e) => handleChange("phone", e.target.value)}
                      placeholder="+91 98765 43210"
                      required
                      autoComplete="tel"
                      surface="elevated"
                      error={fieldErrors.phone}
                      icon={<AnimatedPhone size={15} />}
                    />

                    {/* Account Role Dropdown */}
                    <div id="signup-role-container" className="flex flex-col gap-1 w-full">
                      <label className="text-[13px] sm:text-[13.5px] font-semibold text-[var(--color-ink)] select-none flex items-center gap-1">
                        <span>Role Requested</span>
                        <span className="text-rose-500 font-semibold">*</span>
                      </label>
                      <input type="hidden" name="role" value={formValues.role} />
                      <SearchableSelect
                        options={signupRoleOptions}
                        value={formValues.role}
                        onChange={(val) => {
                          handleChange("role", val);
                          if (!isSupervisedRole(val)) {
                            handleChange("supervisor_id", "");
                          }
                          if (val !== "operator") {
                            handleChange("machine_category", "");
                            handleChange("license_number", "");
                            handleSlotFileChange("driving_license", null);
                            setFieldErrors((prev) => {
                              const copy = { ...prev };
                              delete copy.machine_category;
                              delete copy.license_number;
                              delete copy.license_file;
                              return copy;
                            });
                          }
                        }}
                        placeholder="Select role..."
                        clearable={false}
                        surface="elevated"
                        ariaLabel="Role Requested"
                        error={fieldErrors.role}
                        icon={<AnimatedUser size={15} />}
                        className="w-full text-xs sm:text-[13px]"
                      />
                    </div>
                  </div>

                  {/* Row 3: Conditional Supervisor & Machine Category Selectors */}
                  {(isSupervisedRole(formValues.role) || formValues.role === "operator") && (
                    <div
                      className={`grid gap-3 pt-3 border-t border-[var(--color-hairline)] ${
                        isSupervisedRole(formValues.role) && formValues.role === "operator"
                          ? "grid-cols-1 sm:grid-cols-2"
                          : "grid-cols-1"
                      }`}
                    >
                      {isSupervisedRole(formValues.role) && (
                        <div id="signup-supervisor" className="flex flex-col gap-1 w-full">
                          <label className="text-[13px] sm:text-[13.5px] font-semibold text-[var(--color-ink)] select-none flex items-center gap-1">
                            <span>Select Supervisor</span>
                            <span className="text-rose-500 font-semibold">*</span>
                          </label>
                          <input type="hidden" name="supervisor_id" value={formValues.supervisor_id} />
                          <SearchableSelect
                            options={supervisorOptions}
                            value={formValues.supervisor_id}
                            onChange={(val) => handleChange("supervisor_id", val)}
                            placeholder={
                              loadingSupervisors
                                ? "Loading supervisors..."
                                : supervisorError
                                ? supervisorError
                                : supervisorOptions.length === 0
                                ? "No active supervisors found"
                                : "Select supervisor..."
                            }
                            clearable={true}
                            surface="elevated"
                            ariaLabel="Select Supervisor"
                            error={fieldErrors.supervisor_id}
                            icon={<AnimatedShieldCheck size={15} />}
                            className="w-full text-xs sm:text-[13px]"
                          />
                          {Boolean(supervisorError) && (
                            <button
                              type="button"
                              onClick={loadSupervisors}
                              className="text-xs text-rose-500 hover:text-rose-600 font-medium text-left cursor-pointer transition-colors"
                            >
                              {supervisorError} Click here to retry.
                            </button>
                          )}
                        </div>
                      )}

                      {formValues.role === "operator" && (
                        <div id="signup-machine-category" className="flex flex-col gap-1 w-full">
                          <label className="text-[13px] sm:text-[13.5px] font-semibold text-[var(--color-ink)] select-none flex items-center gap-1">
                            <span>Machine Category</span>
                            <span className="text-rose-500 font-semibold">*</span>
                          </label>
                          <input type="hidden" name="machine_category" value={formValues.machine_category} />
                          <SearchableSelect
                            options={MACHINE_CATEGORY_SELECT_OPTIONS}
                            value={formValues.machine_category}
                            onChange={(val) => handleChange("machine_category", val)}
                            placeholder="Select machine category..."
                            clearable={true}
                            surface="elevated"
                            ariaLabel="Machine Category"
                            error={fieldErrors.machine_category}
                            icon={<AnimatedBriefcase size={15} />}
                            className="w-full text-xs sm:text-[13px]"
                          />
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </FormSectionCard>

              {/* Section 2: Work Shift Schedule */}
              <FormSectionCard
                id="section-work-shift"
                stepNumber={2}
                title="Work Shift Schedule"
                isMandatory={true}
                isCompleted={section2Complete}
                headerAction={
                  shiftTimingSummary?.isValid ? (
                    <span className="inline-flex items-center text-[11px] font-semibold font-mono tabular-nums text-sky-600 dark:text-sky-400 bg-sky-500/10 px-2 py-0.5 rounded-md border border-sky-500/20">
                      {shiftTimingSummary.durationMinutes % 60 === 0
                        ? `${shiftTimingSummary.durationMinutes / 60}h`
                        : `${Number(shiftTimingSummary.durationHours.toFixed(1))}h`}
                      {shiftTimingSummary.isOvernight ? " · Overnight" : ""}
                    </span>
                  ) : null
                }
              >
                {/* Shift Start Time | Shift End Time */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div id="signup-shift-start">
                    <CustomTimePicker
                      label="Shift Start Time"
                      value={formValues.shift_start_time}
                      onChange={(val) => handleChange("shift_start_time", val)}
                      placeholder="08:00 AM"
                      required
                      hideIcon
                      surface="elevated"
                      error={fieldErrors.shift_start_time}
                    />
                  </div>
                  <div id="signup-shift-end">
                    <CustomTimePicker
                      label="Shift End Time"
                      value={formValues.shift_end_time}
                      onChange={(val) => handleChange("shift_end_time", val)}
                      placeholder="08:00 PM"
                      required
                      hideIcon
                      surface="elevated"
                      error={fieldErrors.shift_end_time}
                    />
                  </div>
                </div>
              </FormSectionCard>

              {/* Section 3: Address Details */}
              <FormSectionCard
                id="section-address-details"
                stepNumber={3}
                title="Address Details"
                isMandatory={true}
                isCompleted={section3Complete}
              >
                {/* Standardized Address Section: street + city/town/village + district + state */}
                <UserAddressSection
                  street={formValues.street || formValues.address}
                  city={formValues.city}
                  district={formValues.district}
                  state={formValues.state}
                  stateId={formValues.state_id}
                  onChange={handleAddressChange}
                  errors={fieldErrors}
                  required={true}
                  idPrefix="signup"
                  fieldSurface="elevated"
                />
              </FormSectionCard>

              {/* Section 4: Banking Details */}
              <FormSectionCard
                id="section-banking-details"
                stepNumber={4}
                title="Banking Details"
                isMandatory={true}
                isCompleted={section4Complete}
              >
                <div className="space-y-3">
                  {/* Salary Transfer Guidance Notice */}
                  <div className="flex items-start gap-2 px-3 py-2.5 rounded-lg bg-sky-500/[0.06] border border-sky-500/15 text-xs text-sky-900 dark:text-sky-200">
                    <Info className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" />
                    <span>Salary is disbursed to this account. Match details with your passbook or cheque.</span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <Input
                      id="signup-bank-account"
                      name="bank_account_number"
                      label="Bank Account Number"
                      type="text"
                      inputMode="numeric"
                      value={formValues.bank_account_number}
                      onChange={(e) => handleChange("bank_account_number", e.target.value)}
                      onBlur={() => handleBlur("bank_account_number")}
                      placeholder="9 to 18-digit Account Number"
                      maxLength={20}
                      required
                      surface="elevated"
                      error={fieldErrors.bank_account_number}
                      icon={<AnimatedCreditCard size={15} />}
                    />

                    <Input
                      id="signup-bank-ifsc"
                      name="bank_ifsc_code"
                      label="IFSC Code"
                      type="text"
                      value={formValues.bank_ifsc_code}
                      onChange={(e) => handleChange("bank_ifsc_code", e.target.value)}
                      onBlur={() => handleBlur("bank_ifsc_code")}
                      placeholder="e.g. SBIN0001234"
                      maxLength={11}
                      required
                      autoCapitalize="characters"
                      surface="elevated"
                      error={fieldErrors.bank_ifsc_code}
                      icon={<AnimatedBuilding2 size={15} />}
                    />
                  </div>

                  {/* Bank Document Upload Card (Mandatory: Passbook / Cheque / Statement) */}
                  <DocumentUploadCard
                    title="Bank Account Document"
                    required
                    helperText="Upload passbook, cheque, or statement"
                    docType="bank_document"
                    slot={docSlots.bank_document}
                    onFileSelect={(file) => handleSlotFileChange("bank_document", file)}
                    onRetry={() => retryUpload("bank_document")}
                    fieldError={fieldErrors.bank_document_file}
                    surface="elevated"
                  />
                </div>
              </FormSectionCard>

              {/* Section 5: Identity Verification */}
              <FormSectionCard
                id="section-identity-verification"
                stepNumber={5}
                title="Identity Verification"
                isMandatory={true}
                isCompleted={section5Complete}
              >
                <div className="space-y-3">
                  {/* Aadhaar Card Number | Driving Licence Number (Mandatory only for operators) */}
                  <div className={`grid ${formValues.role === "operator" ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1"} gap-3`}>
                    <Input
                      id="signup-aadhaar"
                      name="aadhaar_number"
                      label="Aadhaar Card Number"
                      type="text"
                      value={formValues.aadhaar_number}
                      onChange={(e) => handleChange("aadhaar_number", e.target.value)}
                      onBlur={() => handleBlur("aadhaar_number")}
                      placeholder="12-digit Aadhaar Number"
                      maxLength={14}
                      required
                      surface="elevated"
                      error={fieldErrors.aadhaar_number}
                      icon={<AnimatedShieldCheck size={15} />}
                    />

                    {formValues.role === "operator" && (
                      <Input
                        id="signup-license"
                        name="license_number"
                        label="Driving Licence Number"
                        type="text"
                        value={formValues.license_number}
                        onChange={(e) => handleChange("license_number", e.target.value)}
                        onBlur={() => handleBlur("license_number")}
                        placeholder="e.g. MH12 20110012345"
                        maxLength={25}
                        required
                        surface="elevated"
                        error={fieldErrors.license_number}
                        icon={<AnimatedCreditCard size={15} />}
                      />
                    )}
                  </div>

                  {/* Document Uploads: Aadhaar Card & Driving Licence (Mandatory only for operators) */}
                  <div className={`grid ${formValues.role === "operator" ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1"} gap-3`}>
                    {/* Aadhaar Upload Card */}
                    <DocumentUploadCard
                      title="Aadhaar Document"
                      required
                      helperText="Upload Aadhaar card photo"
                      docType="aadhaar"
                      slot={docSlots.aadhaar}
                      onFileSelect={(file) => handleSlotFileChange("aadhaar", file)}
                      onRetry={() => retryUpload("aadhaar")}
                      fieldError={fieldErrors.aadhaar_file}
                      surface="elevated"
                    />

                    {/* Licence Upload Card: Only for operators */}
                    {formValues.role === "operator" && (
                      <DocumentUploadCard
                        title="Licence Document"
                        required={true}
                        helperText="Upload driving licence photo"
                        docType="driving_license"
                        slot={docSlots.driving_license}
                        onFileSelect={(file) => handleSlotFileChange("driving_license", file)}
                        onRetry={() => retryUpload("driving_license")}
                        fieldError={fieldErrors.license_file}
                        surface="elevated"
                      />
                    )}
                  </div>
                </div>
              </FormSectionCard>

              {/* Section 6: Security Credentials */}
              <FormSectionCard
                id="section-security-credentials"
                stepNumber={6}
                title="Security Credentials"
                isMandatory={true}
                isCompleted={section6Complete}
              >
                <div className="space-y-3">
                  {/* Password | Confirm Password */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <Input
                      id="signup-password"
                      name="password"
                      label="Password"
                      type="password"
                      value={formValues.password}
                      onChange={(e) => handleChange("password", e.target.value)}
                      placeholder="••••••••••••"
                      required
                      autoComplete="new-password"
                      surface="elevated"
                      error={fieldErrors.password}
                      isSuccess={passwordsMatch && !fieldErrors.password}
                      icon={<AnimatedLock size={15} />}
                    />

                    <Input
                      id="signup-confirm-password"
                      name="confirm_password"
                      label="Confirm Password"
                      type="password"
                      value={formValues.confirm_password}
                      onChange={(e) => handleChange("confirm_password", e.target.value)}
                      placeholder="••••••••••••"
                      required
                      autoComplete="new-password"
                      surface="elevated"
                      error={fieldErrors.confirm_password}
                      isSuccess={passwordsMatch && !fieldErrors.confirm_password}
                      icon={<AnimatedLock size={15} />}
                    />
                  </div>

                  {/* Live Password Strength Meter (shown only while typing) */}
                  {formValues.password.length > 0 && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex-1 grid grid-cols-4 gap-1">
                          {[1, 2, 3, 4].map((seg) => (
                            <div
                              key={seg}
                              className={`h-1 rounded-full transition-colors ${
                                passwordMetrics.score >= seg
                                  ? passwordMetrics.barColor
                                  : "bg-[var(--color-hairline)]"
                              }`}
                            />
                          ))}
                        </div>
                        <span className={`text-[11px] font-semibold min-w-[44px] text-right ${passwordMetrics.labelColor}`}>
                          {passwordMetrics.strengthLabel}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {[
                          { label: "8+ chars", met: passwordMetrics.hasMinLen },
                          { label: "Upper & lower", met: passwordMetrics.hasUpperLower },
                          { label: "1+ number", met: passwordMetrics.hasNum },
                        ].map((chip) => (
                          <span
                            key={chip.label}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] border transition-colors ${
                              chip.met
                                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-medium"
                                : "border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] text-[var(--color-mute)]"
                            }`}
                          >
                            {chip.met ? (
                              <Check size={10} className="shrink-0 stroke-[2.5]" />
                            ) : (
                              <span className="w-1 h-1 rounded-full bg-[var(--color-faint)] shrink-0" />
                            )}
                            <span>{chip.label}</span>
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Real-time Password Match / Mismatch Status */}
                  {passwordsMatch && !fieldErrors.password && !fieldErrors.confirm_password && (
                    <p className="text-xs font-medium text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                      <CheckCircle2 size={13} className="shrink-0" />
                      <span>Passwords match</span>
                    </p>
                  )}
                  {formValues.confirm_password.length > 0 && !passwordsMatch && (
                    <p className="text-xs font-medium text-rose-600 dark:text-rose-400 flex items-center gap-1.5">
                      <AlertCircle size={13} className="shrink-0" />
                      <span>Passwords do not match</span>
                    </p>
                  )}
                </div>
              </FormSectionCard>

              {/* Note banner: Shown ONLY after successful submit */}
              {isSubmittedSuccess && (
                <div className="flex items-start gap-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 p-3 text-xs leading-relaxed text-emerald-800 dark:text-emerald-200">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <strong className="font-semibold text-emerald-900 dark:text-emerald-100">Note: </strong>
                    Account status will be &ldquo;pending&rdquo; until approved by an administrator.
                  </div>
                </div>
              )}

              {/* Terms and Privacy Policy Agreement Checkbox */}
              <div
                id="agree_to_terms_container"
                onClick={() => {
                  setAgreedToTerms((prev) => {
                    const next = !prev;
                    if (next) {
                      setFieldErrors((prevErr) => {
                        const copy = { ...prevErr };
                        delete copy.terms;
                        return copy;
                      });
                    }
                    return next;
                  });
                }}
                className={`p-3 rounded-xl border transition-colors cursor-pointer select-none ${
                  fieldErrors.terms
                    ? "border-rose-500/60 bg-rose-500/5 dark:bg-rose-500/10 ring-1 ring-rose-500/30"
                    : agreedToTerms
                    ? "border-emerald-500/40 bg-emerald-500/5 dark:bg-emerald-500/10"
                    : "border-[var(--color-hairline)] bg-[var(--color-canvas)] hover:border-[var(--color-hairline-hover)]"
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <input
                    type="checkbox"
                    id="agree_to_terms"
                    name="agree_to_terms"
                    checked={agreedToTerms}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setAgreedToTerms(checked);
                      if (checked) {
                        setFieldErrors((prev) => {
                          const copy = { ...prev };
                          delete copy.terms;
                          return copy;
                        });
                      }
                    }}
                    className="mt-0.5 h-4 w-4 rounded border-[var(--color-hairline)] text-sky-600 focus:ring-sky-500/20 focus:ring-2 focus:ring-offset-0 cursor-pointer accent-sky-600 shrink-0"
                  />
                  <div className="flex-1">
                    <label
                      htmlFor="agree_to_terms"
                      className="text-xs text-[var(--color-mute)] leading-relaxed cursor-pointer block"
                      onClick={(e) => e.stopPropagation()}
                    >
                      I have read and agree to the{" "}
                      <Link
                        href="/terms"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-medium text-sky-600 dark:text-sky-400 hover:underline"
                        onClick={(e) => e.stopPropagation()}
                      >
                        Terms of Service
                      </Link>{" "}
                      and{" "}
                      <Link
                        href="/privacy"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-medium text-sky-600 dark:text-sky-400 hover:underline"
                        onClick={(e) => e.stopPropagation()}
                      >
                        Privacy Policy
                      </Link>
                      .
                    </label>
                    {fieldErrors.terms && (
                      <p className="text-xs text-rose-600 dark:text-rose-400 font-medium mt-1 flex items-center gap-1">
                        <AlertCircle size={12} className="shrink-0" />
                        {fieldErrors.terms}
                      </p>
                    )}
                  </div>
                </div>
              </div>

              {/* Submit CTA Button with validation feedback & double-click guard */}
              <div className="pt-1">
                <FormSubmitButton
                  isReady={isAllMandatoryFilled && isMandatoryReady && !isAnyUploading}
                  loading={pending || isAnyUploading}
                  label={isAnyUploading ? "Uploading Documents..." : "Request Platform Access"}
                  loadingLabel={isAnyUploading ? "Uploading Documents to Secure Storage..." : "Submitting Registration Request..."}
                  missingCount={missingMandatoryList.length}
                  missingFields={missingMandatoryList}
                  showHelperChip={false}
                />
              </div>
            </form>

            {/* Footer */}
            <div className="mt-5 pt-4 border-t border-[var(--color-hairline)] flex items-center justify-center gap-1.5 text-xs sm:text-[13px]">
              <span className="text-[var(--color-mute)]">
                Already have an account?
              </span>
              <Link
                href="/login"
                className="font-semibold text-sky-600 dark:text-sky-400 hover:underline transition-colors"
              >
                Sign in
              </Link>
            </div>
          </motion.div>
        </div>

        {/* Minimal Bottom Footer */}
        <div className="w-full flex items-center justify-center text-[10px] sm:text-[11px] font-mono text-[var(--color-mute)] shrink-0 pt-2 pb-1 text-center">
          <span>&copy; {new Date().getFullYear()} REACH INTERNATIONAL. ALL RIGHTS RESERVED.</span>
        </div>
      </div>
    </div>
  );
}