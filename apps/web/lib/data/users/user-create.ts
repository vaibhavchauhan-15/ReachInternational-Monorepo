import "server-only";
import { revalidateTag } from "next/cache";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { CACHE_TAGS } from "@/lib/cache";
import { logAudit } from "@/lib/audit";
import {
  extractNormalizedPhone10,
  formatAadhaar,
  normalizeMachineCategory,
  validateAadhaarNumber,
  validateLicenseNumber,
} from "@reachinternational/utils";
import { CANONICAL_ROLES, type UserRole } from "@reachinternational/permissions";

export interface ManagedUserCaller {
  id: string;
  role: UserRole;
  full_name: string;
  email: string;
}

export interface CreateManagedUserInput {
  full_name: string;
  email: string;
  phone: string;
  password?: string;
  role: UserRole | string;
  status?: "active" | "pending";
  street?: string | null;
  city: string;
  district: string;
  state: string;
  state_id?: number | string | null;
  supervisor_id?: string | null;
  machine_category?: string | null;
  monthly_salary?: number | string | null;
  shift_start_time?: string | null;
  shift_end_time?: string | null;
  shift_time?: string | null;
  aadhaar_number?: string | null;
  license_number?: string | null;
}

export interface CreateManagedUserResult {
  error?: string;
  code?: string;
  status?: number;
  message?: string;
  generatedPassword?: string;
  user?: Record<string, unknown>;
}

const ELIGIBLE_SUPERVISOR_ROLES = new Set(["supervisor", "manager", "admin", "super_admin"]);
const CAN_CREATE_ROLES = new Set<string>(["super_admin", "admin", "hr"]);

function generateFormattedUserPassword(fullName?: string): string {
  const baseName = (fullName || "User").trim();
  const alphaOnly = baseName.replace(/[^a-zA-Z]/g, "");
  let prefix = "Us";
  if (alphaOnly.length >= 2) {
    prefix = alphaOnly.charAt(0).toUpperCase() + alphaOnly.charAt(1).toLowerCase();
  } else if (alphaOnly.length === 1) {
    prefix = alphaOnly.charAt(0).toUpperCase() + "x";
  }
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  const digits = Array.from(bytes, (b) => (b % 10).toString()).join("");
  return `${prefix}@${digits}`;
}

async function resolveStateInfo(
  adminSupabase: ReturnType<typeof createSupabaseAdminClient>,
  stateName: string,
  stateIdInput?: number | string | null
): Promise<{ state: string; state_id: number | null }> {
  const cleanState = stateName.trim();
  const stateIdNum = stateIdInput !== undefined && stateIdInput !== null && stateIdInput !== "" ? Number(stateIdInput) : NaN;

  if (!Number.isNaN(stateIdNum) && stateIdNum > 0) {
    const { data } = await adminSupabase
      .from("states")
      .select("id, name")
      .eq("id", stateIdNum)
      .maybeSingle();
    if (data) return { state: data.name, state_id: data.id };
  }

  if (cleanState) {
    const { data } = await adminSupabase
      .from("states")
      .select("id, name")
      .ilike("name", cleanState)
      .limit(1)
      .maybeSingle();
    if (data) return { state: data.name, state_id: data.id };
  }

  return { state: cleanState, state_id: Number.isNaN(stateIdNum) ? null : stateIdNum };
}

function parseShiftTimes(
  startInput?: string | null,
  endInput?: string | null,
  legacyShiftTime?: string | null
): { shiftStartTime: string | null; shiftEndTime: string | null } {
  const normTime = (v?: string | null): string | null => {
    const t = v?.trim();
    if (!t) return null;
    if (/^\d{2}:\d{2}$/.test(t)) return `${t}:00`;
    if (/^\d{2}:\d{2}:\d{2}$/.test(t)) return t;
    return null;
  };

  let shiftStartTime = normTime(startInput);
  let shiftEndTime = normTime(endInput);

  if ((!shiftStartTime || !shiftEndTime) && legacyShiftTime?.trim()) {
    const parts = legacyShiftTime.split(/\s*[-–—]\s*/);
    if (parts.length === 2) {
      shiftStartTime = shiftStartTime || normTime(parts[0]);
      shiftEndTime = shiftEndTime || normTime(parts[1]);
    }
  }

  return { shiftStartTime, shiftEndTime };
}

/**
 * Shared server-only user provisioning pipeline invoked by both `POST /api/users`
 * (mobile/API Bearer requests) and `createUser` Server Action (web).
 * Executes duplicate checks in parallel against B-tree unique indexes in O(1),
 * creates the Auth identity with `auth.admin.createUser`, syncs profile/supervisor
 * records cleanly, closes auto-triggered pending registration rows when active,
 * logs audit telemetry, and revalidates user cache tags.
 */
export async function createManagedUserAccount(
  adminSupabase: ReturnType<typeof createSupabaseAdminClient>,
  caller: ManagedUserCaller,
  input: CreateManagedUserInput
): Promise<CreateManagedUserResult> {
  if (!CAN_CREATE_ROLES.has(caller.role)) {
    return {
      error: "Permission denied. Only Super Admins, Admins, and HR can create user accounts.",
      code: "FORBIDDEN",
      status: 403,
    };
  }

  const fullName = input.full_name?.trim() || "";
  const email = input.email?.trim().toLowerCase() || "";
  const phone = input.phone?.trim() || "";
  const role = String(input.role || "operator").trim().toLowerCase() as UserRole;
  const initialStatus = input.status === "pending" ? "pending" : "active";

  const street = input.street?.trim() || null;
  const city = input.city?.trim() || "";
  const district = input.district?.trim() || "";
  const rawState = input.state?.trim() || "";

  if (!fullName || fullName.length < 2) {
    return { error: "Full name must be at least 2 characters.", code: "VALIDATION_ERROR", status: 400 };
  }
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { error: "Please provide a valid email address.", code: "VALIDATION_ERROR", status: 400 };
  }

  const phoneNormalized = extractNormalizedPhone10(phone);
  if (!phoneNormalized) {
    return { error: "Please provide a valid 10-digit mobile phone number.", code: "VALIDATION_ERROR", status: 400 };
  }

  if (!(CANONICAL_ROLES as readonly string[]).includes(role)) {
    return { error: "Invalid user role specified.", code: "INVALID_ROLE", status: 400 };
  }

  // Role hierarchy protections
  if (caller.role !== "super_admin" && role === "super_admin") {
    return {
      error: "Only Super Admins can create Super Admin accounts.",
      code: "SUPER_ADMIN_PROTECTED",
      status: 403,
    };
  }
  if (caller.role === "hr" && (role === "admin" || role === "super_admin")) {
    return {
      error: "HR cannot create Administrator accounts.",
      code: "FORBIDDEN",
      status: 403,
    };
  }

  if (!city || !district || !rawState) {
    return { error: "City, District, and State are required address fields.", code: "VALIDATION_ERROR", status: 400 };
  }

  const rawMachineCategory = input.machine_category?.trim() || "";
  const machineCategory =
    role === "operator"
      ? normalizeMachineCategory(rawMachineCategory) || rawMachineCategory || null
      : null;

  if (role === "operator" && !machineCategory) {
    return {
      error: "Please select a Machine Category / Specialization for Operators.",
      code: "VALIDATION_ERROR",
      status: 400,
    };
  }

  let cleanAadhaar: string | null = null;
  let formattedAadhaar: string | null = null;
  const aadhaarInput = input.aadhaar_number?.trim() || "";
  if (aadhaarInput) {
    const aadhaarCheck = validateAadhaarNumber(aadhaarInput);
    if (!aadhaarCheck.isValid) {
      return { error: aadhaarCheck.error || "Invalid Aadhaar number.", code: "VALIDATION_ERROR", status: 400 };
    }
    cleanAadhaar = aadhaarCheck.clean || aadhaarInput.replace(/[\s-]/g, "");
    formattedAadhaar = aadhaarCheck.formatted || formatAadhaar(cleanAadhaar);
  }

  let formattedLicense: string | null = null;
  const licenseInput = input.license_number?.trim() || "";
  if (licenseInput) {
    const licenseCheck = validateLicenseNumber(licenseInput);
    if (!licenseCheck.isValid) {
      return { error: licenseCheck.error || "Invalid driving licence number.", code: "VALIDATION_ERROR", status: 400 };
    }
    formattedLicense = licenseCheck.formatted || licenseCheck.clean || licenseInput.toUpperCase();
  }

  const rawPassword = input.password?.trim() || "";
  if (rawPassword && rawPassword.length < 6) {
    return { error: "Password must be at least 6 characters long.", code: "VALIDATION_ERROR", status: 400 };
  }
  const password = rawPassword || generateFormattedUserPassword(fullName);
  const autoGeneratedPassword = rawPassword ? undefined : password;

  const monthlySalary =
    input.monthly_salary !== undefined && input.monthly_salary !== null && input.monthly_salary !== ""
      ? Number(input.monthly_salary)
      : null;
  if (monthlySalary !== null && (Number.isNaN(monthlySalary) || monthlySalary < 0)) {
    return { error: "Monthly salary must be a valid non-negative number.", code: "VALIDATION_ERROR", status: 400 };
  }

  const { shiftStartTime, shiftEndTime } = parseShiftTimes(
    input.shift_start_time,
    input.shift_end_time,
    input.shift_time
  );

  const supervisorId = role === "operator" ? (input.supervisor_id?.trim() || null) : null;

  // Execute O(1) uniqueness checks + reference lookups concurrently
  const [
    emailDupRes,
    phoneDupRes,
    aadhaarDupRes,
    licenseDupRes,
    stateInfo,
    supervisorRes,
  ] = await Promise.all([
    adminSupabase.from("users").select("id").ilike("email", email).limit(1).maybeSingle(),
    adminSupabase.from("users").select("id").eq("phone_normalized", phoneNormalized).limit(1).maybeSingle(),
    cleanAadhaar
      ? adminSupabase
          .from("users")
          .select("id")
          .or(`aadhaar_number.eq.${cleanAadhaar},aadhaar_number.eq.${formattedAadhaar}`)
          .limit(1)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    formattedLicense
      ? adminSupabase
          .from("users")
          .select("id")
          .ilike("license_number", formattedLicense)
          .limit(1)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    resolveStateInfo(adminSupabase, rawState, input.state_id),
    supervisorId
      ? adminSupabase
          .from("users")
          .select("id, full_name, role, status")
          .eq("id", supervisorId)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);

  if (emailDupRes.data) {
    return { error: "A user account with this email address already exists.", code: "DUPLICATE_EMAIL", status: 409 };
  }
  if (phoneDupRes.data) {
    return { error: "A user account with this mobile phone number already exists.", code: "DUPLICATE_PHONE", status: 409 };
  }
  if (aadhaarDupRes.data) {
    return { error: "A user account with this Aadhaar number already exists.", code: "DUPLICATE_AADHAAR", status: 409 };
  }
  if (licenseDupRes.data) {
    return { error: "A user account with this driving licence number already exists.", code: "DUPLICATE_LICENSE", status: 409 };
  }
  if (supervisorId) {
    const sup = supervisorRes.data;
    if (!sup || sup.status !== "active" || !ELIGIBLE_SUPERVISOR_ROLES.has(String(sup.role).toLowerCase())) {
      return { error: "Selected reporting supervisor is invalid or inactive.", code: "INVALID_SUPERVISOR", status: 400 };
    }
  }

  const { data: authData, error: authErr } = await adminSupabase.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: {
      full_name: fullName,
      phone,
      role,
      street,
      city,
      district,
      state: stateInfo.state,
      state_id: stateInfo.state_id,
      aadhaar_number: cleanAadhaar,
      license_number: formattedLicense,
      supervisor_id: supervisorId,
      machine_category: machineCategory,
      status: initialStatus,
    },
  });

  if (authErr || !authData.user) {
    return {
      error: authErr?.message || "Failed to create authentication user account.",
      code: "AUTH_CREATE_FAILED",
      status: 400,
    };
  }

  const newUserId = authData.user.id;
  const completeProfile = Boolean(
    fullName &&
      phone &&
      city &&
      district &&
      stateInfo.state &&
      street &&
      cleanAadhaar &&
      (role !== "operator" || machineCategory)
  );

  // Sync full profile (handle_new_user defaults status='pending' & restricts admin roles)
  const { data: syncedUser, error: syncErr } = await adminSupabase
    .from("users")
    .update({
      full_name: fullName,
      phone,
      role,
      status: initialStatus,
      street,
      city,
      district,
      state: stateInfo.state,
      state_id: stateInfo.state_id,
      supervisor_id: supervisorId,
      machine_category: machineCategory,
      monthly_salary: monthlySalary,
      shift_start_time: shiftStartTime,
      shift_end_time: shiftEndTime,
      aadhaar_number: cleanAadhaar,
      license_number: formattedLicense,
      complete_profile: completeProfile,
    })
    .eq("id", newUserId)
    .select(
      "id, employee_id, full_name, email, phone, role, status, city, district, state, state_id, street, shift_start_time, shift_end_time, machine_category, supervisor_id, complete_profile, created_at, updated_at"
    )
    .single();

  if (syncErr) {
    // Compensate by removing orphan auth user if profile sync fails
    await adminSupabase.auth.admin.deleteUser(newUserId).catch(() => undefined);
    return {
      error: syncErr.message || "Failed to persist employee profile details.",
      code: "PROFILE_SYNC_FAILED",
      status: 500,
    };
  }

  // Parallel post-insert synchronization & audit log
  const postTasks: Promise<unknown>[] = [];

  if (role === "operator" && supervisorId) {
    postTasks.push(
      Promise.resolve(
        adminSupabase
          .from("user_supervisors")
          .upsert({ user_id: newUserId, supervisor_id: supervisorId }, { onConflict: "user_id,supervisor_id" })
      )
    );
  }

  if (initialStatus === "active") {
    postTasks.push(
      Promise.resolve(
        adminSupabase
          .from("approval_requests")
          .update({
            status: "approved",
            decided_by: caller.id,
            decided_at: new Date().toISOString(),
            decision_note: "Auto-approved upon administrator creation",
          })
          .eq("type_key", "registration")
          .eq("subject_id", newUserId)
          .eq("status", "pending")
      )
    );
  }

  postTasks.push(
    logAudit({
      action: "user.created",
      entity_type: "user",
      entity_id: newUserId,
      target_user_id: newUserId,
      user_id: caller.id,
      actor_name: caller.full_name,
      actor_role: caller.role,
      entity_name: fullName,
      metadata: {
        role,
        status: initialStatus,
        email,
        employee_id: syncedUser?.employee_id || null,
        supervisor_id: supervisorId,
        created_by: caller.email,
      },
    })
  );

  await Promise.all(postTasks);

  revalidateTag(CACHE_TAGS.users, { expire: 0 });
  revalidateTag(CACHE_TAGS.dashboard, { expire: 0 });
  revalidateTag(CACHE_TAGS.machineMeta, { expire: 0 });

  return {
    message: `User ${fullName} has been created successfully${initialStatus === "active" ? " with active access." : "."}`,
    generatedPassword: autoGeneratedPassword,
    status: 201,
    user: {
      ...syncedUser,
      has_aadhaar: Boolean(cleanAadhaar),
      has_license: Boolean(formattedLicense),
      supervisor_name: supervisorRes.data?.full_name || null,
    },
  };
}
