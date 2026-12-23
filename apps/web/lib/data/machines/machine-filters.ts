import "server-only";
import { cache } from "react";
import { unstable_cache } from "next/cache";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { chunkIds } from "@reachinternational/utils";
import { TAGS, CACHE_TIERS } from "@/lib/cache";
import type { User, ActiveOperatorOtherAssignment } from "@/lib/types/database";
import { getMachineScope } from "@reachinternational/permissions";

export interface MachineFilterOptions {
  supervisors: User[];
  operators: User[];
  statuses: Array<{ value: string; label: string }>;
  healthStatuses: Array<{ value: string; label: string }>;
}

export type { ActiveOperatorOtherAssignment };

/**
 * High-performance cached query returning ONLY users where role === 'supervisor'.
 * Excludes administrators, managers, and operators from supervisor assignment dropdowns.
 */
export const getActiveSupervisorsOnly = unstable_cache(
  async (): Promise<User[]> => {
    const supabase = createSupabaseAdminClient();

    const { data: usersData, error } = await supabase
      .from("users")
      .select("id, full_name, employee_id, phone, email, role, status, shift_start_time, shift_end_time")
      .eq("role", "supervisor")
      .eq("status", "active")
      .order("full_name", { ascending: true });

    if (error) {
      console.error("[machine-filters] Error fetching active supervisors only:", error.message || error);
      throw new Error(`Failed to fetch active supervisors only: ${error.message || "Database error"}`);
    }

    return (usersData || []).map((u: any) => {
      const shiftTime =
        u.shift_start_time && u.shift_end_time
          ? `${String(u.shift_start_time).slice(0, 5)} - ${String(u.shift_end_time).slice(0, 5)}`
          : null;

      return {
        id: u.id,
        full_name: u.full_name || u.email || "Supervisor",
        employee_id: u.employee_id || null,
        phone: u.phone,
        email: u.email,
        role: "supervisor",
        shift_time: shiftTime,
        shift_start_time: u.shift_start_time,
        shift_end_time: u.shift_end_time,
        status: u.status || "active",
      } as User;
    });
  },
  ["active-supervisors-only-v2"],
  { revalidate: CACHE_TIERS.CLASS_B_DIRECTORY, tags: [TAGS.machinesMeta, TAGS.users] }
);

export const getActiveSupervisors = unstable_cache(
  async (): Promise<User[]> => {
    const supabase = createSupabaseAdminClient();

    const { data: usersData, error } = await supabase
      .from("users")
      .select("id, full_name, employee_id, phone, email, role, status, shift_start_time, shift_end_time")
      .in("role", ["supervisor", "manager", "admin", "super_admin"])
      .eq("status", "active")
      .order("full_name", { ascending: true });

    if (error) {
      console.error("[machine-filters] Error fetching active supervisors:", error.message || error);
      throw new Error(`Failed to fetch active supervisors: ${error.message || "Database error"}`);
    }

    return (usersData || []).map((u: any) => {
      const shiftTime =
        u.shift_start_time && u.shift_end_time
          ? `${String(u.shift_start_time).slice(0, 5)} - ${String(u.shift_end_time).slice(0, 5)}`
          : null;

      return {
        id: u.id,
        full_name: u.full_name || u.email || "Supervisor",
        employee_id: u.employee_id || null,
        phone: u.phone,
        email: u.email,
        role: u.role,
        shift_time: shiftTime,
        shift_start_time: u.shift_start_time,
        shift_end_time: u.shift_end_time,
        status: u.status || "active",
      } as User;
    });
  },
  ["active-supervisors-v12"],
  { revalidate: CACHE_TIERS.CLASS_B_DIRECTORY, tags: [TAGS.machinesMeta, TAGS.users] }
);

export const getActiveOperators = unstable_cache(
  async (): Promise<User[]> => {
    const supabase = createSupabaseAdminClient();

    const { data: usersData, error } = await supabase
      .from("users")
      .select("id, full_name, employee_id, phone, email, role, status, supervisor_id, shift_start_time, shift_end_time")
      .eq("role", "operator")
      .eq("status", "active")
      .order("full_name", { ascending: true });

    if (error) {
      console.error("[machine-filters] Error fetching active operators:", error.message || error);
      throw new Error(`Failed to fetch active operators: ${error.message || "Database error"}`);
    }

    return (usersData || []).map((u: any) => {
      const shiftTime =
        u.shift_start_time && u.shift_end_time
          ? `${String(u.shift_start_time).slice(0, 5)} - ${String(u.shift_end_time).slice(0, 5)}`
          : null;

      return {
        id: u.id,
        full_name: u.full_name || u.email || "Operator",
        employee_id: u.employee_id || null,
        phone: u.phone,
        email: u.email,
        role: u.role,
        supervisor_id: u.supervisor_id || null,
        shift_time: shiftTime,
        shift_start_time: u.shift_start_time,
        shift_end_time: u.shift_end_time,
        status: u.status || "active",
      } as User;
    });
  },
  ["active-operators-v12"],
  { revalidate: CACHE_TIERS.CLASS_B_DIRECTORY, tags: [TAGS.machinesMeta, TAGS.users] }
);

/**
 * Resolves active operators reporting to or managed by a specific supervisor.
 * Includes operators directly reporting via users.supervisor_id, junction table user_supervisors,
 * active machine assignments on equipment supervised by this supervisor, or deployed at clients supervised by this supervisor.
 */
export const getSupervisorScopedOperators = (supervisorId: string) =>
  unstable_cache(
    async (): Promise<User[]> => {
      const supabase = createSupabaseAdminClient();
      const todayDate = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

      // Run parallel lookups for all operator pathways under this supervisor
      const [directUsersRes, junctionUsersRes, supervisedMachinesRes, clientSupervisedRes] = await Promise.all([
        // Pathway 1: Direct supervisor_id in users
        supabase
          .from("users")
          .select("id, full_name, employee_id, phone, email, role, status, supervisor_id, shift_start_time, shift_end_time")
          .eq("supervisor_id", supervisorId)
          .eq("role", "operator")
          .eq("status", "active")
          .order("full_name", { ascending: true }),
        // Pathway 2: user_supervisors junction table
        supabase
          .from("user_supervisors")
          .select("user_id")
          .eq("supervisor_id", supervisorId),
        // Pathway 3: Machines supervised by this supervisor (current or array)
        supabase
          .from("machines")
          .select("id, current_operator_id, operator_ids")
          .or(`current_supervisor_id.eq.${supervisorId},supervisor_ids.cs.{${supervisorId}}`),
        // Pathway 4: Clients supervised by this supervisor
        supabase
          .from("client_supervisors")
          .select("client_id")
          .eq("supervisor_id", supervisorId),
      ]);

      const operatorIdSet = new Set<string>();

      if (directUsersRes.error) {
        console.error("[machine-filters] Error fetching direct supervisor operators:", directUsersRes.error.message || directUsersRes.error);
        throw new Error(`Failed to fetch supervisor operators: ${directUsersRes.error.message || "Database error"}`);
      }

      // Collect from direct users
      (directUsersRes.data || []).forEach((u) => operatorIdSet.add(u.id));

      // Collect from junction table
      const junctionIds = (junctionUsersRes.data || []).map((j: any) => j.user_id).filter(Boolean);
      junctionIds.forEach((id: string) => operatorIdSet.add(id));

      // Collect from supervised machines current operator / operator_ids
      const supervisedMachineIds: string[] = [];
      (supervisedMachinesRes.data || []).forEach((m: any) => {
        if (m.id) supervisedMachineIds.push(m.id);
        if (m.current_operator_id) operatorIdSet.add(m.current_operator_id);
        if (Array.isArray(m.operator_ids)) {
          m.operator_ids.forEach((id: string) => operatorIdSet.add(id));
        }
      });

      // Also collect active assignment operators on these machines (chunked safely)
      for (const machineBatch of chunkIds(supervisedMachineIds)) {
        const { data: assignments, error: assignErr } = await supabase
          .from("operator_machine_assignments")
          .select("operator_id")
          .in("machine_id", machineBatch)
          .eq("is_active", true)
          .lte("valid_from", todayDate)
          .or(`valid_to.is.null,valid_to.gte.${todayDate}`);

        if (assignErr) {
          throw new Error(`Failed to fetch supervised machine assignments: ${assignErr.message}`);
        }
        (assignments || []).forEach((a: any) => {
          if (a.operator_id) operatorIdSet.add(a.operator_id);
        });
      }

      // Collect from client supervised machines
      const clientIds = (clientSupervisedRes.data || []).map((c: any) => c.client_id).filter(Boolean);
      const clientMachineIds: string[] = [];
      for (const clientBatch of chunkIds(clientIds)) {
        const { data: clientMachines, error: cmErr } = await supabase
          .from("machines")
          .select("id, current_operator_id, operator_ids")
          .in("client_id", clientBatch);

        if (cmErr) {
          throw new Error(`Failed to fetch client supervised machines: ${cmErr.message}`);
        }
        (clientMachines || []).forEach((m: any) => {
          if (m.id) clientMachineIds.push(m.id);
          if (m.current_operator_id) operatorIdSet.add(m.current_operator_id);
          if (Array.isArray(m.operator_ids)) {
            m.operator_ids.forEach((id: string) => operatorIdSet.add(id));
          }
        });
      }

      for (const machineBatch of chunkIds(clientMachineIds)) {
        const { data: clientAssignments, error: caErr } = await supabase
          .from("operator_machine_assignments")
          .select("operator_id")
          .in("machine_id", machineBatch)
          .eq("is_active", true)
          .lte("valid_from", todayDate)
          .or(`valid_to.is.null,valid_to.gte.${todayDate}`);

        if (caErr) {
          throw new Error(`Failed to fetch client supervised assignments: ${caErr.message}`);
        }
        (clientAssignments || []).forEach((a: any) => {
          if (a.operator_id) operatorIdSet.add(a.operator_id);
        });
      }

      if (operatorIdSet.size === 0) {
        return [];
      }

      // Fetch full operator user profiles for these IDs in safe PostgREST chunks
      const operators: any[] = [];
      for (const idBatch of chunkIds(Array.from(operatorIdSet))) {
        const { data: batchOps, error: opError } = await supabase
          .from("users")
          .select("id, full_name, employee_id, phone, email, role, status, supervisor_id, shift_start_time, shift_end_time")
          .in("id", idBatch)
          .eq("role", "operator")
          .eq("status", "active")
          .order("full_name", { ascending: true });

        if (opError) {
          console.error("[machine-filters] Error fetching supervisor scoped operators:", opError);
          throw new Error(`Failed to fetch supervisor scoped operators: ${opError.message}`);
        }
        if (batchOps) {
          operators.push(...batchOps);
        }
      }
      operators.sort((a, b) => String(a.full_name || "").localeCompare(String(b.full_name || "")));

      return operators.map((u: any) => {
        const shiftTime =
          u.shift_start_time && u.shift_end_time
            ? `${String(u.shift_start_time).slice(0, 5)} - ${String(u.shift_end_time).slice(0, 5)}`
            : null;

        return {
          id: u.id,
          full_name: u.full_name || u.email || "Operator",
          employee_id: u.employee_id || null,
          phone: u.phone,
          email: u.email,
          role: u.role,
          supervisor_id: u.supervisor_id || null,
          supervisor_ids: [supervisorId],
          shift_time: shiftTime,
          shift_start_time: u.shift_start_time,
          shift_end_time: u.shift_end_time,
          status: u.status || "active",
        } as User;
      });
    },
    [`supervisor-operators-v2-${supervisorId}`],
    { revalidate: CACHE_TIERS.CLASS_B_DIRECTORY, tags: [TAGS.machinesMeta, TAGS.users, TAGS.assignments] }
  )();

/**
 * High-level RBAC-aware operator resolver.
 * For supervisors: returns ONLY operators under that supervisor's authority.
 * For admins/managers/super_admins/HR: returns all active operators.
 */
export async function getActiveOperatorsForUser(userId?: string, userRole?: string): Promise<User[]> {
  if (userRole === "supervisor" && userId) {
    return getSupervisorScopedOperators(userId);
  }
  return getActiveOperators();
}

const getCachedActiveOperatorCandidates = unstable_cache(
  async (): Promise<Array<Pick<User, "id" | "full_name" | "employee_id" | "role" | "status" | "supervisor_id">>> => {
    const supabase = createSupabaseAdminClient();
    const { data, error } = await supabase
      .from("users")
      .select("id, full_name, employee_id, role, status, supervisor_id")
      .eq("role", "operator")
      .eq("status", "active")
      .order("full_name", { ascending: true });

    if (error) {
      throw new Error(`Failed to fetch active operator candidates: ${error.message}`);
    }

    return (data || []).map((u: any) => ({
      id: u.id,
      full_name: u.full_name || "Operator",
      employee_id: u.employee_id || null,
      role: "operator",
      status: u.status || "active",
      supervisor_id: u.supervisor_id || null,
    }));
  },
  ["active-operator-candidates-v1"],
  { revalidate: CACHE_TIERS.CLASS_B_DIRECTORY, tags: [TAGS.machinesMeta, TAGS.users] }
);

/**
 * Minimal-column PII-free candidate pool (id, full_name, employee_id, role, status, supervisor_id)
 * strictly scoped by caller RBAC — excludes phone, email, and shift timing bloat.
 */
export async function getActiveOperatorCandidatesForUser(
  userId?: string,
  userRole?: string
): Promise<Array<Pick<User, "id" | "full_name" | "employee_id" | "role" | "status" | "supervisor_id">>> {
  if (userRole === "supervisor" && userId) {
    const ops = await getSupervisorScopedOperators(userId);
    return ops.map((u) => ({
      id: u.id,
      full_name: u.full_name || "Operator",
      employee_id: u.employee_id || null,
      role: "operator",
      status: u.status || "active",
      supervisor_id: u.supervisor_id || null,
    }));
  }
  return getCachedActiveOperatorCandidates();
}

export const getActiveOperatorMachineAssignments = unstable_cache(
  async (targetDate?: string | null, scopeUserId?: string | null, scopeRole?: string | null): Promise<ActiveOperatorOtherAssignment[]> => {
    const supabase = createSupabaseAdminClient();
    const scope = getMachineScope(scopeRole ?? null);
    // Never return fleet-wide assignment data to a scoped caller. Managers pass null scope;
    // supervisors are limited to supervised clients/direct machines, operators to their own rows.
    if (scope === "supervised" || scope === "assigned") {
      if (!scopeUserId) return [];
    } else if (scope === "none") {
      return [];
    }
    const todayIst = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
    const dateFilter =
      targetDate && /^\d{4}-\d{2}-\d{2}$/.test(targetDate)
        ? targetDate
        : todayIst;
    // Past dates are resolved by RANGE only: the legacy sync trigger force-deactivates every
    // row whose valid_to < today, so filtering is_active would hide all historical coverage.
    const isPastDate = dateFilter < todayIst;
    const baseQuery = supabase
      .from("operator_machine_assignments")
      .select(`
          id,
          operator_id,
          machine_id,
          shift_code,
          shift_start_time,
          shift_end_time,
          machines!inner(id, machine_id, client_id, client:clients(shift_type, company_name)),
          users!operator_machine_assignments_operator_id_fkey(id, full_name)
        `)
      .lte("valid_from", dateFilter)
      .or(`valid_to.is.null,valid_to.gte.${dateFilter}`);
    let scopedQuery = isPastDate ? baseQuery : baseQuery.eq("is_active", true);

    if (scope === "assigned") {
      scopedQuery = scopedQuery.eq("operator_id", scopeUserId);
    } else if (scope === "supervised") {
      const { data: supervisedClients } = await supabase
        .from("client_supervisors")
        .select("client_id")
        .eq("supervisor_id", scopeUserId);
      const clientIds = (supervisedClients || [])
        .map((row: { client_id: string | null }) => row.client_id)
        .filter((id): id is string => Boolean(id));
      const machineFilters = [
        `current_supervisor_id.eq.${scopeUserId}`,
        `supervisor_ids.cs.{${scopeUserId}}`,
        clientIds.length > 0 ? `client_id.in.(${clientIds.join(",")})` : null,
      ].filter(Boolean) as string[];
      scopedQuery = scopedQuery.or(machineFilters.join(","), { foreignTable: "machines" });
    }

    const [{ data, error }, { data: shiftCodes }] = await Promise.all([
      scopedQuery,
      supabase
        .from("client_shift_codes")
        .select("client_id, code, name, start_time, end_time")
        .eq("is_active", true),
    ]);

    if (error || !data) {
      console.error("[machine-filters] Error fetching active operator assignments:", error?.message || error);
      return [];
    }

    const shiftMap = new Map<string, { name: string; start_time: string; end_time: string }>();
    (shiftCodes || []).forEach((sc: any) => {
      if (sc.client_id && sc.code) {
        shiftMap.set(`${sc.client_id}:${sc.code.trim().toUpperCase()}`, {
          name: sc.name || `Shift ${sc.code}`,
          start_time: sc.start_time,
          end_time: sc.end_time,
        });
      }
    });

    return data
      .filter((row: any) => row.operator_id && row.machine_id)
      .map((row: any) => {
        const machineClient = Array.isArray(row.machines?.client) ? row.machines.client[0] : row.machines?.client;
        const isVariable = machineClient?.shift_type === "variable" || !row.shift_code;
        const clientShift = !isVariable && row.machines?.client_id && row.shift_code
          ? shiftMap.get(`${row.machines.client_id}:${row.shift_code.trim().toUpperCase()}`)
          : null;

        const rawStart = isVariable ? "" : (clientShift?.start_time || row.shift_start_time || "06:00:00");
        const rawEnd = isVariable ? "" : (clientShift?.end_time || row.shift_end_time || "14:00:00");

        return {
          id: row.id,
          operatorId: row.operator_id,
          operatorName: row.users?.full_name || "Operator",
          machineId: row.machine_id,
          machineCode: row.machines?.machine_id || "Machine",
          clientId: row.machines?.client_id || null,
          clientName: machineClient?.company_name || null,
          shiftCode: isVariable ? null : (row.shift_code || null),
          shiftName: isVariable ? null : ((clientShift as any)?.name || (row.shift_code ? `Shift ${row.shift_code}` : null)),
          clientShiftType: isVariable ? ("variable" as const) : ("fixed" as const),
          shiftStartTime: isVariable ? "" : String(rawStart).slice(0, 8),
          shiftEndTime: isVariable ? "" : String(rawEnd).slice(0, 8),
        };
      });
  },
  ["active-operator-machine-assignments-v5"],
  { revalidate: CACHE_TIERS.CLASS_B_FLEET, tags: [TAGS.machines, TAGS.users, TAGS.clients] }
);


export const getMachineCities = unstable_cache(
  async (): Promise<string[]> => {
    return [];
  },
  ["machine-cities-v4"],
  { revalidate: CACHE_TIERS.CLASS_B_DIRECTORY, tags: [TAGS.machinesMeta] }
);

export const getMachineOptions = unstable_cache(
  async (): Promise<{ id: string; label: string; model?: string }[]> => {
    const supabase = createSupabaseAdminClient();
    const { data, error } = await supabase
      .from("machines")
      .select("id, machine_id, model")
      .order("machine_id", { ascending: true });

    if (error || !data) {
      throw new Error(`Failed to fetch machine options: ${error?.message || "Database error"}`);
    }

    return data.map((m: any) => {
      const code = m.machine_id || m.id;
      return {
        id: m.id,
        label: m.model ? `${code} (${m.model})` : code,
        model: m.model || undefined,
      };
    });
  },
  ["machine-options-v3"],
  { revalidate: CACHE_TIERS.CLASS_B_FLEET, tags: [TAGS.machines] }
);

const getCachedMachineFilterOptions = unstable_cache(
  async (): Promise<MachineFilterOptions> => {
    const [supervisors, operators] = await Promise.all([
      getActiveSupervisors(),
      getActiveOperators(),
    ]);

    return {
      supervisors,
      operators,
      statuses: [
        { value: "all", label: "All Statuses" },
        { value: "available", label: "Available" },
        { value: "rented", label: "On Rent" },
      ],
      healthStatuses: [
        { value: "all", label: "All Health" },
        { value: "active", label: "Active" },
        { value: "spare", label: "Spare" },
        { value: "under_maintenance", label: "Under Maintenance" },
        { value: "breakdown", label: "Breakdown" },
      ],
    };
  },
  ["machine-filter-options-master-v3"],
  {
    revalidate: CACHE_TIERS.CLASS_B_DIRECTORY,
    tags: [TAGS.machinesMeta, TAGS.machines, TAGS.users],
  }
);

/**
 * Aggregated master filter options for Machine Directory toolbars.
 * Deduplicated per-request via React cache() and cached across requests via unstable_cache().
 */
export const getMachineFilterOptions = cache(async (): Promise<MachineFilterOptions> => {
  return getCachedMachineFilterOptions();
});

