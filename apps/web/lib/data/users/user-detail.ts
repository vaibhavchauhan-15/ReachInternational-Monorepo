import "server-only";
import { cache } from "react";
import { unstable_cache } from "next/cache";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { requireRole, getCurrentUser } from "@/lib/dal";
import { TAGS, CACHE_TIERS } from "@/lib/cache";
import type { User } from "@/lib/types/database";
import { hydrateUsersPersonnel } from "./user-list";
import { isOperatorUnderSupervisor } from "@/lib/data/operations/supervisor-operators";

const PRIVILEGED_SALARY_ROLES = new Set(["super_admin", "admin", "hr"]);
const USER_MANAGEMENT_ROLES = new Set(["super_admin", "admin", "manager", "hr"]);

/**
 * Complete column projection for single user view, edit modal, and user details page.
 * Includes sensitive and heavy fields: employee_id, aadhaar_number, license_number, address, shift details.
 */
export const USER_DETAIL_COLUMNS =
  "id, employee_id, full_name, email, phone, role, status, city, district, state, state_id, aadhaar_number, license_number, machine_category, street, shift_start_time, shift_end_time, complete_profile, supervisor_id, monthly_salary, daily_rate, ot_hourly_rate, doj, bank_account_number, bank_ifsc_code, total_pl_quota, pl_used_as_on_date, created_at, updated_at";

export interface UserMachineItem {
  id: string;
  machine_id: string;
  machine_name: string;
  model: string;
  status: string;
  serial_number?: string | null;
  manufacturer?: string | null;
  year_of_mfg?: string | null | number;
  hour_meter?: number | null;
  assigned_operator_name?: string | null;
  assigned_operator_code?: string | null;
}

export interface SupervisedOperatorItem {
  id: string;
  employee_id: string | null;
  full_name: string;
  email: string | null;
  phone: string | null;
  role: string;
  status: string;
  machine_category: string | null;
  city: string | null;
  state: string | null;
  shift_start_time: string | null;
  shift_end_time: string | null;
  doj: string | null;
  created_at: string;
  active_machine_id: string | null;
  active_machine_code: string | null;
  active_machine_name: string | null;
  active_machine_model: string | null;
}

export interface UserRunningLogItem {
  id: string;
  machine_id: string;
  machine_code: string;
  machine_name: string;
  model: string;
  log_date: string;
  start_time: string | null;
  end_time: string | null;
  start_meter: number | null;
  end_meter: number | null;
  running_hours: number;
  normal_working_hours: number | null;
  overtime_hours: number | null;
  is_breakdown: boolean;
  location: string | null;
  remarks: string | null;
  created_at: string;
}

export interface UserAssignmentItem {
  id: string;
  machine_id: string;
  machine_code: string;
  machine_name: string;
  model: string;
  shift_code?: string | null;
  shift_start_time: string | null;
  shift_end_time: string | null;
  is_active: boolean;
  assigned_at: string;
  ended_at: string | null;
}

export interface UserAuditItem {
  id: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  actor_name: string | null;
  actor_role: string | null;
  severity: "info" | "warning" | "critical";
  category: string | null;
  details: Record<string, unknown> | null;
  before_state: Record<string, unknown> | null;
  after_state: Record<string, unknown> | null;
  created_at: string;
}

export interface UserSummaryKPIs {
  assignedMachinesCount: number;
  totalRunningHours: number;
  totalDaysWorked: number;
  documentsCount: number;
  supervisedOperatorsCount?: number;
  supervisedShiftsCount?: number;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isValidUuid(id?: string | null): boolean {
  if (!id || typeof id !== "string") return false;
  return UUID_REGEX.test(id.trim());
}

/**
 * Resolves a raw URL parameter (UUID or Employee ID like EMP-0001) to a canonical user UUID.
 */
export const resolveUserId = cache(async (idOrCode: string): Promise<string | null> => {
  if (!idOrCode || typeof idOrCode !== "string") return null;
  const trimmed = idOrCode.trim();
  if (isValidUuid(trimmed)) return trimmed;

  const fn = unstable_cache(
    async (codeStr: string) => {
      const supabase = createSupabaseAdminClient();
      const { data, error } = await supabase
        .from("users")
        .select("id")
        .ilike("employee_id", codeStr)
        .maybeSingle();

      if (error) {
        console.error("[resolveUserId] Database error:", error.message || error);
        throw new Error(`Failed to resolve user ID: ${error.message || "Database error"}`);
      }

      return data?.id || null;
    },
    ["resolve_user_id", trimmed.toUpperCase()],
    {
      revalidate: CACHE_TIERS.CLASS_B_DIRECTORY,
      tags: [TAGS.users],
    }
  );

  return fn(trimmed);
});

/**
 * Fetches active/assigned machines for an operator or supervisor.
 * Uses high-performance Postgres RPC get_user_assigned_machines with fallback.
 */
export async function getUserAssignedMachines(userId: string, role?: string): Promise<UserMachineItem[]> {
  if (!userId) return [];
  try {
    const adminClient = createSupabaseAdminClient();

    // 1. Preferred path: high-performance PostgreSQL RPC
    const { data: rpcData, error: rpcError } = await adminClient.rpc("get_user_assigned_machines", {
      target_user_id: userId,
      user_role: role || null,
    });

    if (!rpcError && Array.isArray(rpcData)) {
      return rpcData.map((m: any) => ({
        id: m.id,
        machine_id: m.machine_id,
        machine_name: m.machine_name,
        model: m.model,
        status: m.status,
        serial_number: m.serial_number,
        manufacturer: m.manufacturer,
        year_of_mfg: m.year_of_mfg,
        hour_meter: m.hour_meter != null ? Number(m.hour_meter) : null,
        assigned_operator_name: m.assigned_operator_name || null,
        assigned_operator_code: m.assigned_operator_code || null,
      }));
    }
    
    // 2. Direct machine fields (current_operator_id, operator_ids, supervisor)
    const { data: directMachines } = await adminClient
      .from("machines")
      .select("id, machine_id, machine_name, model, status, serial_number, manufacturer, year_of_mfg, hour_meter")
      .or(`current_operator_id.eq.${userId},operator_ids.cs.{${userId}},current_supervisor_id.eq.${userId},supervisor_ids.cs.{${userId}}`)
      .order("machine_id");

    // 3. Active assignments from operator_machine_assignments
    const todayDate = (new Date()).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
    const { data: activeAssignments } = await adminClient
      .from("operator_machine_assignments")
      .select(`
        machine_id,
        machines (id, machine_id, machine_name, model, status, serial_number, manufacturer, year_of_mfg, hour_meter)
      `)
      .eq("operator_id", userId)
      .eq("is_active", true)
      .lte("valid_from", todayDate)
      .or(`valid_to.is.null,valid_to.gte.${todayDate}`);

    const machineMap = new Map<string, UserMachineItem>();
    (directMachines || []).forEach((m: any) => {
      machineMap.set(m.id, {
        id: m.id,
        machine_id: m.machine_id,
        machine_name: m.machine_name,
        model: m.model,
        status: m.status,
        serial_number: m.serial_number,
        manufacturer: m.manufacturer,
        year_of_mfg: m.year_of_mfg,
        hour_meter: m.hour_meter != null ? Number(m.hour_meter) : null,
      });
    });

    (activeAssignments || []).forEach((item: any) => {
      const m = Array.isArray(item.machines) ? item.machines[0] : item.machines;
      if (m && !machineMap.has(m.id)) {
        machineMap.set(m.id, {
          id: m.id,
          machine_id: m.machine_id,
          machine_name: m.machine_name,
          model: m.model,
          status: m.status,
          serial_number: m.serial_number,
          manufacturer: m.manufacturer,
          year_of_mfg: m.year_of_mfg,
          hour_meter: m.hour_meter != null ? Number(m.hour_meter) : null,
        });
      }
    });

    return Array.from(machineMap.values());
  } catch {
    return [];
  }
}

/**
 * Fetches all operators reporting to a specific supervisor.
 * Uses high-performance Postgres RPC get_supervisor_operators.
 */
export async function getUserSupervisedOperators(supervisorId: string): Promise<SupervisedOperatorItem[]> {
  if (!supervisorId) return [];
  try {
    const adminClient = createSupabaseAdminClient();
    const { data, error } = await adminClient.rpc("get_supervisor_operators", {
      target_supervisor_id: supervisorId,
    });

    if (!error && Array.isArray(data)) {
      return data.map((op: any) => ({
        id: op.id,
        employee_id: op.employee_id,
        full_name: op.full_name,
        email: op.email,
        phone: op.phone,
        role: op.role,
        status: op.status,
        machine_category: op.machine_category,
        city: op.city,
        state: op.state,
        shift_start_time: op.shift_start_time,
        shift_end_time: op.shift_end_time,
        doj: op.doj,
        created_at: op.created_at,
        active_machine_id: op.active_machine_id,
        active_machine_code: op.active_machine_code,
        active_machine_name: op.active_machine_name,
        active_machine_model: op.active_machine_model,
      }));
    }
    return [];
  } catch {
    return [];
  }
}

/**
 * Fetches machine running logs logged by or associated with this user.
 */
export async function getUserRunningLogs(userId: string, limit = 50): Promise<UserRunningLogItem[]> {
  if (!userId) return [];
  try {
    const adminClient = createSupabaseAdminClient();
    const { data } = await adminClient
      .from("machine_hour_logs")
      .select(`
        id, machine_id, log_date, start_time, end_time, start_meter, end_meter,
        running_hours, normal_working_hours, overtime_hours, is_breakdown, location, remarks, created_at,
        machines (id, machine_id, machine_name, model)
      `)
      .or(`operator_id.eq.${userId},supervisor_id.eq.${userId}`)
      .order("log_date", { ascending: false })
      .limit(limit);

    if (!data) return [];
    return data.map((log: any) => {
      const machine = Array.isArray(log.machines) ? log.machines[0] : log.machines;
      return {
        id: log.id,
        machine_id: log.machine_id,
        machine_code: machine?.machine_id || "—",
        machine_name: machine?.machine_name || "Machine",
        model: machine?.model || "",
        log_date: log.log_date,
        start_time: log.start_time,
        end_time: log.end_time,
        start_meter: log.start_meter,
        end_meter: log.end_meter,
        running_hours: Number(log.running_hours) || 0,
        normal_working_hours: log.normal_working_hours != null ? Number(log.normal_working_hours) : null,
        overtime_hours: log.overtime_hours != null ? Number(log.overtime_hours) : null,
        is_breakdown: Boolean(log.is_breakdown),
        location: log.location || null,
        remarks: log.remarks || null,
        created_at: log.created_at,
      };
    });
  } catch {
    return [];
  }
}

/**
 * Fetches machine assignment history for this operator.
 */
export async function getUserAssignments(userId: string): Promise<UserAssignmentItem[]> {
  if (!userId) return [];
  try {
    const adminClient = createSupabaseAdminClient();
    const { data } = await adminClient
      .from("operator_machine_assignments")
      .select(`
        id, machine_id, shift_code, shift_start_time, shift_end_time, is_active, valid_from, valid_to, assigned_at, ended_at,
        machines (id, machine_id, machine_name, model)
      `)
      .eq("operator_id", userId)
      .order("assigned_at", { ascending: false })
      .limit(50);

    if (!data) return [];
    return data.map((item: any) => {
      const machine = Array.isArray(item.machines) ? item.machines[0] : item.machines;
      return {
        id: item.id,
        machine_id: item.machine_id,
        machine_code: machine?.machine_id || "—",
        machine_name: machine?.machine_name || "Machine",
        model: machine?.model || "",
        shift_code: item.shift_code || null,
        shift_start_time: item.shift_start_time,
        shift_end_time: item.shift_end_time,
        is_active: Boolean(item.is_active),
        assigned_at: item.assigned_at,
        ended_at: item.ended_at,
      };
    });
  } catch {
    return [];
  }
}

/**
 * Fetches audit logs relating to this user.
 */
export async function getUserAuditLogs(userId: string, limit = 50): Promise<UserAuditItem[]> {
  if (!userId) return [];
  try {
    const adminClient = createSupabaseAdminClient();
    const { data } = await adminClient
      .from("audit_logs")
      .select("id, action, entity_type, entity_id, actor_name, actor_role, severity, category, details, before_state, after_state, created_at")
      .or(`user_id.eq.${userId},entity_id.eq.${userId}`)
      .order("created_at", { ascending: false })
      .limit(limit);

    if (!data) return [];
    return data.map((log: any) => ({
      id: log.id,
      action: log.action || "User Activity",
      entity_type: log.entity_type || "user",
      entity_id: log.entity_id,
      actor_name: log.actor_name,
      actor_role: log.actor_role,
      severity: (log.severity as any) || "info",
      category: log.category,
      details: log.details,
      before_state: log.before_state,
      after_state: log.after_state,
      created_at: log.created_at,
    }));
  } catch {
    return [];
  }
}

/**
 * Fetches lightweight KPI metrics for the user details header cards.
 * Uses role-aware get_user_summary_kpis RPC with fallback.
 */
export async function getUserSummaryKPIs(userId: string, role?: string): Promise<UserSummaryKPIs> {
  if (!userId) {
    return {
      assignedMachinesCount: 0,
      totalRunningHours: 0,
      totalDaysWorked: 0,
      documentsCount: 0,
      supervisedOperatorsCount: 0,
      supervisedShiftsCount: 0,
    };
  }

  try {
    const adminClient = createSupabaseAdminClient();

    // 1. Preferred path: high-performance PostgreSQL RPC
    const { data: rpcData, error: rpcError } = await adminClient.rpc("get_user_summary_kpis", {
      target_user_id: userId,
      user_role: role || null,
    });

    if (!rpcError && Array.isArray(rpcData) && rpcData[0]) {
      const row = rpcData[0];
      return {
        assignedMachinesCount: Number(row.assigned_machines_count) || 0,
        totalRunningHours: Number(row.total_running_hours) || 0,
        totalDaysWorked: Number(row.total_days_worked) || 0,
        documentsCount: Number(row.documents_count) || 0,
        supervisedOperatorsCount: Number(row.supervised_operators_count) || 0,
        supervisedShiftsCount: Number(row.supervised_shifts_count) || 0,
      };
    }

    // Fallback path
    const [machinesRes, logsRes, docsRes] = await Promise.all([
      adminClient
        .from("machines")
        .select("id", { count: "exact", head: true })
        .or(`current_operator_id.eq.${userId},operator_ids.cs.{${userId}},current_supervisor_id.eq.${userId},supervisor_ids.cs.{${userId}}`),
      adminClient
        .from("machine_hour_logs")
        .select("running_hours, log_date")
        .or(`operator_id.eq.${userId},supervisor_id.eq.${userId}`),
      adminClient
        .from("user_documents")
        .select("id", { count: "exact", head: true })
        .eq("user_id", userId),
    ]);

    const logs = logsRes.data || [];
    const totalRunningHours = logs.reduce((acc, row) => acc + (Number(row.running_hours) || 0), 0);
    const distinctDates = new Set(logs.map((l) => l.log_date).filter(Boolean));

    return {
      assignedMachinesCount: machinesRes.count || 0,
      totalRunningHours: Math.round(totalRunningHours * 10) / 10,
      totalDaysWorked: distinctDates.size,
      documentsCount: docsRes.count || 0,
      supervisedOperatorsCount: 0,
      supervisedShiftsCount: 0,
    };
  } catch {
    return {
      assignedMachinesCount: 0,
      totalRunningHours: 0,
      totalDaysWorked: 0,
      documentsCount: 0,
      supervisedOperatorsCount: 0,
      supervisedShiftsCount: 0,
    };
  }
}

async function fetchHydratedUserDetailRecord(
  userId: string,
  viewer: { id: string; role: string } | null,
  salaryRoles: Set<string> = PRIVILEGED_SALARY_ROLES
): Promise<User | null> {
  if (!userId) return null;

  const adminClient = createSupabaseAdminClient();
  const { data, error } = await adminClient
    .from("users")
    .select(USER_DETAIL_COLUMNS)
    .eq("id", userId)
    .single();

  if (error) {
    if (error.code === "PGRST116") return null;
    console.error("[getUserById] Database error:", error.message || error);
    throw new Error(`Failed to fetch user: ${error.message || "Database error"}`);
  }
  if (!data) {
    return null;
  }

  const machines = await getUserAssignedMachines(userId, data.role);

  const hydrated = await hydrateUsersPersonnel([data]);
  const user = hydrated[0] || null;
  if (user) {
    user.assigned_machines = machines;

    const normalizedRole = (viewer?.role || "").toLowerCase().trim();
    const isPrivileged = Boolean(normalizedRole && salaryRoles.has(normalizedRole));
    const isSelf = viewer?.id === userId;

    if (!isPrivileged && !isSelf) {
      user.monthly_salary = null;
      user.daily_rate = null;
      user.ot_hourly_rate = null;
      user.bank_account_number = null;
      user.bank_ifsc_code = null;
    }
  }
  return user;
}

/**
 * Checks whether an authenticated caller may inspect a target user profile:
 * - Self: always allowed for active users
 * - super_admin, admin, manager, hr: allowed org-wide
 * - supervisor: strictly limited to operators under their supervision
 */
export async function canInspectUserProfile(
  caller: { id: string; role?: string | null },
  targetUserId: string,
  knownTargetRole?: string | null
): Promise<boolean> {
  if (!caller?.id || !targetUserId) return false;
  if (caller.id === targetUserId) return true;

  const callerRole = (caller.role || "").toLowerCase().trim();
  if (USER_MANAGEMENT_ROLES.has(callerRole)) return true;
  if (callerRole !== "supervisor") return false;

  let targetRole = (knownTargetRole || "").toLowerCase().trim();
  if (!targetRole) {
    const adminClient = createSupabaseAdminClient();
    const { data: targetRow } = await adminClient
      .from("users")
      .select("role")
      .eq("id", targetUserId)
      .maybeSingle();
    targetRole = (targetRow?.role || "").toLowerCase().trim();
  }

  if (targetRole !== "operator") return false;
  return isOperatorUnderSupervisor(caller.id, targetUserId);
}

/**
 * Fetches hydrated user details for an already-authenticated API/service caller
 * without touching SSR cookies (`getCurrentUser` / `requireRole`).
 */
export async function getAuthorizedUserDetail(
  userId: string,
  viewer: { id: string; role: string },
  options?: { salaryRoles?: readonly string[] }
): Promise<User | null> {
  const allowedSalaryRoles = options?.salaryRoles
    ? new Set(options.salaryRoles.map((r) => r.toLowerCase().trim()))
    : PRIVILEGED_SALARY_ROLES;
  return fetchHydratedUserDetailRecord(userId, viewer, allowedSalaryRoles);
}

/**
 * Fetches a single user by ID with full column projection and in-memory relation hydration.
 * Used for detailed inspect and page views.
 */
export const getUserById = cache(async (userId: string): Promise<User | null> => {
  if (!userId) return null;
  await requireRole("admin", "super_admin", "manager", "hr", "supervisor");
  const currentUser = await getCurrentUser();
  if (currentUser && !(await canInspectUserProfile(currentUser, userId))) {
    return null;
  }
  return fetchHydratedUserDetailRecord(userId, currentUser, PRIVILEGED_SALARY_ROLES);
});

/**
 * Fetches a single user record with relation hydration without admin role check.
 * Used for authenticated user self-profile views (/profile).
 */
export const getUserDetail = cache(async (userId: string): Promise<User | null> => {
  if (!userId) return null;
  const currentUser = await getCurrentUser();
  return fetchHydratedUserDetailRecord(userId, currentUser, PRIVILEGED_SALARY_ROLES);
});

/**
 * Fetches the user's active pending profile change request (if any).
 */
export async function getMyPendingProfileRequest(userId: string) {
  if (!userId) return null;

  const adminClient = createSupabaseAdminClient();
  const { data, error } = await adminClient
    .from("profile_change_requests")
    .select("id, user_id, requester_role, current_data, requested_data, target_approver_role, status, reviewed_by, reviewed_at, rejection_reason, created_at, updated_at")
    .eq("user_id", userId)
    .eq("status", "pending")
    .order("created_at", { ascending: false })
    .maybeSingle();

  if (error || !data) {
    return null;
  }

  return data;
}
