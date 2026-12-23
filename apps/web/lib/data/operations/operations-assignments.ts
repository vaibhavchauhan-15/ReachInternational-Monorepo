import "server-only";

import { cache } from "react";
import { unstable_cache } from "next/cache";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { TAGS } from "@/lib/cache/tags";
import {
  parseProfileShiftTime,
  parseTimeToMinutes,
  OPERATIONS_CACHE_TTLS,
} from "@reachinternational/utils";

export interface OperationsAssignmentsResult {
  machines: any[];
  operators: any[];
  assignments: any[];
  stats: {
    totalMachines: number;
    activeAssignments: number;
    fullyAssigned: number;
    unassigned: number;
  };
}

const MACHINE_EXACT_PROJECTION = `
  id,
  machine_id,
  model,
  serial_number,
  hour_meter,
  status,
  manufacturer,
  current_operator_id,
  current_supervisor_id,
  client_id,
  client:clients!machines_client_id_fkey(id, company_name)
`;

const ASSIGNMENT_EXACT_PROJECTION = `
  id,
  machine_id,
  operator_id,
  shift_start_time,
  shift_end_time,
  shift_code,
  crosses_midnight,
  is_active,
  valid_from,
  valid_to,
  assigned_by,
  assigned_at,
  ended_at,
  ended_by,
  end_reason,
  created_at,
  updated_at,
  operator:users!operator_machine_assignments_operator_id_fkey(id, full_name, employee_id, phone, email, shift_start_time, shift_end_time, role),
  assigner:users!operator_machine_assignments_assigned_by_fkey(id, full_name, phone, role),
  machine:machines!operator_machine_assignments_machine_id_fkey(id, machine_id, model, serial_number, hour_meter, status)
`;

const ASSIGNMENT_HISTORY_PROJECTION = `
  id,
  machine_id,
  operator_id,
  shift_start_time,
  shift_end_time,
  shift_code,
  crosses_midnight,
  is_active,
  valid_from,
  valid_to,
  assigned_by,
  assigned_at,
  ended_at,
  ended_by,
  end_reason,
  created_at,
  updated_at,
  operator:users!operator_machine_assignments_operator_id_fkey(id, full_name, employee_id, phone, email, shift_start_time, shift_end_time, role),
  assigner:users!operator_machine_assignments_assigned_by_fkey(id, full_name, phone, role),
  ender:users!operator_machine_assignments_ended_by_fkey(id, full_name)
`;

/**
 * Internal uncached fetcher for operations assignments.
 */
async function fetchOperationsAssignmentsData(): Promise<OperationsAssignmentsResult> {
  const supabase = createSupabaseAdminClient();
  const todayDate = (new Date()).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

  const [machinesRes, operatorsRes, assignmentsRes] = await Promise.all([
    supabase
      .from("machines")
      .select(MACHINE_EXACT_PROJECTION)
      .order("machine_id", { ascending: true })
      .limit(1000),
    supabase
      .from("users")
      .select("id, full_name, employee_id, email, phone, role, status, shift_start_time, shift_end_time")
      .in("role", ["operator", "supervisor", "manager", "admin", "super_admin"])
      .eq("status", "active")
      .order("full_name", { ascending: true }),
    supabase
      .from("operator_machine_assignments")
      .select(ASSIGNMENT_EXACT_PROJECTION)
      .eq("is_active", true)
      .lte("valid_from", todayDate)
      .or(`valid_to.is.null,valid_to.gte.${todayDate}`)
      .is("ended_at", null)
      .order("assigned_at", { ascending: false }),
  ]);

  const rawMachines = machinesRes.data || [];
  const rawOperators = (operatorsRes.data || []).filter((u: any) => u.role === "operator");
  const allStaffUsers = operatorsRes.data || [];
  const staffMap = new Map(allStaffUsers.map((u: any) => [u.id, u]));

  // Hydrate assignments
  const rawAssignments = assignmentsRes.data || [];
  const assignments = rawAssignments.map((ass: any) => {
    const matchedOperator = ass.operator || staffMap.get(ass.operator_id) || null;
    const matchedAssigner = ass.assigner || staffMap.get(ass.assigned_by) || null;
    const opStartTime = matchedOperator?.shift_start_time || (matchedOperator?.shift_time ? parseProfileShiftTime(matchedOperator.shift_time)?.startTime : null);
    const opEndTime = matchedOperator?.shift_end_time || (matchedOperator?.shift_time ? parseProfileShiftTime(matchedOperator.shift_time)?.endTime : null);
    const startTime = ass.shift_start_time || opStartTime || "08:00:00";
    const endTime = ass.shift_end_time || opEndTime || "17:00:00";
    const startMins = parseTimeToMinutes(startTime) ?? 480;
    const endMins = parseTimeToMinutes(endTime) ?? 1020;
    const isOvernight = ass.crosses_midnight ?? (endMins <= startMins);

    return {
      ...ass,
      shift_start_time: startTime,
      shift_end_time: endTime,
      crosses_midnight: isOvernight,
      operator: matchedOperator,
      assigner: matchedAssigner,
    };
  });

  // Calculate statistics in O(machines + assignments) using a single roll-up map
  // (previously machines × assignments — 3M+ comparisons on a 1k-machine / 3k-assignment fleet).
  const totalMachines = rawMachines.length;
  const activeAssignments = assignments.length;

  const assignmentsPerMachine = new Map<string, number>();
  for (const a of assignments) {
    const machineKey = a.machine_id || a.machine?.id;
    if (!machineKey) continue;
    assignmentsPerMachine.set(machineKey, (assignmentsPerMachine.get(machineKey) || 0) + 1);
  }

  let fullyAssigned = 0;
  let unassigned = 0;

  for (const m of rawMachines) {
    const machAssCount = assignmentsPerMachine.get(m.id) || 0;
    if (machAssCount >= 3) fullyAssigned++;
    if (machAssCount === 0) unassigned++;
  }

  return {
    machines: rawMachines,
    operators: rawOperators,
    assignments,
    stats: {
      totalMachines,
      activeAssignments,
      fullyAssigned,
      unassigned,
    },
  };
}

/**
 * Cached fetcher for operations assignments.
 * Tagged for targeted revalidation on assignment creation/ending.
 */
export const getCachedOperationsAssignments = unstable_cache(
  fetchOperationsAssignmentsData,
  ["operations-assignments-data-v1"],
  {
    revalidate: OPERATIONS_CACHE_TTLS.assignmentsList,
    tags: [TAGS.operationsAssignments, TAGS.operations, TAGS.machines],
  }
);

/**
 * Public DAL method for operations assignments with in-flight request deduplication.
 */
export const getOperationsAssignmentsData = cache(async (): Promise<OperationsAssignmentsResult> => {
  return getCachedOperationsAssignments();
});

/**
 * Internal uncached fetcher for machine assignment history.
 */
async function fetchMachineAssignmentHistory(machineId: string): Promise<any[]> {
  if (!machineId) return [];

  const supabase = createSupabaseAdminClient();

  const { data, error } = await supabase
    .from("operator_machine_assignments")
    .select(ASSIGNMENT_HISTORY_PROJECTION)
    .eq("machine_id", machineId)
    .order("assigned_at", { ascending: false })
    .limit(30);

  if (error) {
    console.error("[operations-assignments] Failed to query assignment history:", error);
    throw new Error(`Failed to query assignment history: ${error.message}`);
  }

  return data || [];
}

/**
 * Cached fetcher for machine assignment history.
 */
export const getCachedMachineAssignmentHistory = (machineId: string) =>
  unstable_cache(
    () => fetchMachineAssignmentHistory(machineId),
    [`machine-assignment-history-${machineId}`],
    {
      revalidate: OPERATIONS_CACHE_TTLS.assignmentHistory,
      tags: [
        TAGS.operationsAssignments,
        TAGS.operations,
        TAGS.operationAssignmentDetail(machineId),
        TAGS.machineDetail(machineId),
      ],
    }
  )();

/**
 * Public DAL method for machine assignment history with in-flight request deduplication.
 */
export const getMachineAssignmentHistoryData = cache(async (machineId: string): Promise<any[]> => {
  return getCachedMachineAssignmentHistory(machineId);
});
