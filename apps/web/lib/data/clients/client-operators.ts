import "server-only";
import { cache } from "react";
import { unstable_cache } from "next/cache";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { TAGS, CACHE_TIERS } from "@/lib/cache";
import { CLIENT_KEYS } from "@reachinternational/utils";

export interface ClientOperatorItem {
  id: string;
  client_id: string;
  operator_id: string;
  operator_name: string;
  operator_email?: string | null;
  operator_phone?: string | null;
  employee_id?: string | null;
  shift_code?: string | null;
  shift_start?: string | null;
  shift_end?: string | null;
  valid_from: string;
  valid_to?: string | null;
  is_active: boolean;
  assigned_at: string;
  assigned_by?: string | null;
  notes?: string | null;
}

export interface CandidateOperatorItem {
  id: string;
  full_name: string;
  phone: string | null;
  email: string | null;
  employee_id?: string | null;
  status: string;
  /** Client the operator is currently assigned to, if any (one-client-at-a-time rule). */
  assigned_client_id?: string | null;
  assigned_client_name?: string | null;
  assigned_machines?: string[];
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isValidUuid(id?: string | null): boolean {
  if (!id || typeof id !== "string") return false;
  return UUID_REGEX.test(id.trim());
}

/**
 * Cached getter for operators assigned to a client (client-level roster).
 */
export function getCachedClientOperators(clientId: string) {
  return unstable_cache(
    async (): Promise<ClientOperatorItem[]> => {
      if (!isValidUuid(clientId)) return [];

      const supabase = createSupabaseAdminClient();
      const { data, error } = await supabase
        .from("client_operator_assignments")
        .select(`
          id,
          client_id,
          operator_id,
          shift_code,
          shift_start_time,
          shift_end_time,
          valid_from,
          valid_to,
          is_active,
          assigned_at,
          assigned_by,
          notes,
          operator:users!client_operator_assignments_operator_id_fkey(id, full_name, email, phone, employee_id, status)
        `)
        .eq("client_id", clientId)
        .eq("is_active", true)
        .order("assigned_at", { ascending: false });

      if (error) {
        console.error("Error in getClientOperators:", error.message);
        throw new Error(`Failed to fetch client operators: ${error.message}`);
      }

      return (data || []).map((row: any) => {
        const operator = Array.isArray(row.operator) ? row.operator[0] : row.operator;
        return {
          id: row.id,
          client_id: row.client_id,
          operator_id: row.operator_id,
          operator_name: operator?.full_name || "Unknown Operator",
          operator_email: operator?.email || null,
          operator_phone: operator?.phone || null,
          employee_id: operator?.employee_id || null,
          shift_code: row.shift_code || null,
          shift_start: row.shift_start_time || null,
          shift_end: row.shift_end_time || null,
          valid_from: row.valid_from,
          valid_to: row.valid_to || null,
          is_active: row.is_active,
          assigned_at: row.assigned_at,
          assigned_by: row.assigned_by,
          notes: row.notes || null,
        };
      });
    },
    [CLIENT_KEYS.detail(clientId), "client_operators"],
    {
      revalidate: CACHE_TIERS.CLASS_B_FLEET,
      tags: [TAGS.clientDetail(clientId), TAGS.clients],
    }
  )();
}

export const getClientOperators = cache(async (clientId: string): Promise<ClientOperatorItem[]> => {
  return getCachedClientOperators(clientId);
});

/**
 * Returns active operators eligible for client-level assignment.
 * Annotates operators currently assigned on ANY other client (via client roster or machine roster)
 * so the caller can warn the user and unassign them cleanly on confirmation.
 */
export async function getAvailableOperators(clientId?: string): Promise<CandidateOperatorItem[]> {
  const supabase = createSupabaseAdminClient();
  const todayIst = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

  const { data: operators, error } = await supabase
    .from("users")
    .select("id, full_name, phone, email, status, employee_id")
    .eq("role", "operator")
    .eq("status", "active")
    .order("full_name", { ascending: true });

  if (error || !operators) {
    console.error("Error in getAvailableOperators:", error?.message);
    return [];
  }

  const [{ data: activeCoa }, { data: activeOma }] = await Promise.all([
    supabase
      .from("client_operator_assignments")
      .select("operator_id, client_id, client:clients!client_operator_assignments_client_id_fkey(company_name)")
      .eq("is_active", true),
    supabase
      .from("operator_machine_assignments")
      .select("operator_id, machine:machines!inner(id, machine_id, client_id, client:clients(company_name))")
      .eq("is_active", true)
      .not("machine.client_id", "is", null)
      .or(`valid_to.is.null,valid_to.gte.${todayIst}`),
  ]);

  const activeOnTargetClientCoa = new Set<string>();
  const assignedByOperator = new Map<
    string,
    { clientId: string; clientName: string | null; machines: Set<string> }
  >();

  for (const row of activeOma || []) {
    const m = Array.isArray((row as any).machine) ? (row as any).machine[0] : (row as any).machine;
    if (!m?.client_id) continue;
    const client = Array.isArray(m.client) ? m.client[0] : m.client;
    const prev = assignedByOperator.get((row as any).operator_id);
    if (!prev) {
      assignedByOperator.set((row as any).operator_id, {
        clientId: m.client_id,
        clientName: client?.company_name || null,
        machines: new Set(m.machine_id ? [m.machine_id] : []),
      });
    } else if (prev.clientId === m.client_id && m.machine_id) {
      prev.machines.add(m.machine_id);
    }
  }

  for (const row of activeCoa || []) {
    if (clientId && (row as any).client_id === clientId) {
      activeOnTargetClientCoa.add((row as any).operator_id);
    }
    const client = Array.isArray((row as any).client) ? (row as any).client[0] : (row as any).client;
    if (!assignedByOperator.has((row as any).operator_id)) {
      assignedByOperator.set((row as any).operator_id, {
        clientId: (row as any).client_id,
        clientName: client?.company_name || null,
        machines: new Set(),
      });
    }
  }

  return operators
    .filter((operator) => !activeOnTargetClientCoa.has(operator.id))
    .map((operator) => {
      const assigned = assignedByOperator.get(operator.id);
      const isSameTargetClient = Boolean(clientId && assigned?.clientId === clientId);
      return {
        ...operator,
        assigned_client_id: isSameTargetClient ? null : (assigned?.clientId || null),
        assigned_client_name: isSameTargetClient ? null : (assigned?.clientName || null),
        assigned_machines: isSameTargetClient || !assigned ? [] : Array.from(assigned.machines),
      };
    });
}

/**
 * Checks whether an operator holds an active client-level assignment.
 * Global admin/manager roles always return true.
 */
export async function checkOperatorClientAccess(clientId: string, userId: string): Promise<boolean> {
  if (!isValidUuid(clientId) || !isValidUuid(userId)) return false;

  const supabase = createSupabaseAdminClient();

  const { data: user } = await supabase
    .from("users")
    .select("role, status")
    .eq("id", userId)
    .single();

  if (!user || user.status !== "active") return false;

  if (["super_admin", "admin", "manager", "supervisor"].includes(user.role)) {
    return true;
  }

  const { data: assignment } = await supabase
    .from("client_operator_assignments")
    .select("id")
    .eq("client_id", clientId)
    .eq("operator_id", userId)
    .eq("is_active", true)
    .maybeSingle();

  return Boolean(assignment?.id);
}

/**
 * Returns the active client assignment for an operator (used by native client screens).
 */
export async function getOperatorClientAssignment(operatorId: string): Promise<ClientOperatorItem | null> {
  if (!isValidUuid(operatorId)) return null;

  const supabase = createSupabaseAdminClient();
  const { data, error } = await supabase
    .from("client_operator_assignments")
    .select(`
      id,
      client_id,
      operator_id,
      shift_code,
      shift_start_time,
      shift_end_time,
      valid_from,
      valid_to,
      is_active,
      assigned_at,
      assigned_by,
      notes,
      operator:users!client_operator_assignments_operator_id_fkey(id, full_name, email, phone, employee_id, status)
    `)
    .eq("operator_id", operatorId)
    .eq("is_active", true)
    .maybeSingle();

  if (error || !data) return null;
  const operator = Array.isArray((data as any).operator) ? (data as any).operator[0] : (data as any).operator;
  return {
    id: (data as any).id,
    client_id: (data as any).client_id,
    operator_id: (data as any).operator_id,
    operator_name: operator?.full_name || "Unknown Operator",
    operator_email: operator?.email || null,
    operator_phone: operator?.phone || null,
    employee_id: operator?.employee_id || null,
    shift_code: (data as any).shift_code || null,
    shift_start: (data as any).shift_start_time || null,
    shift_end: (data as any).shift_end_time || null,
    valid_from: (data as any).valid_from,
    valid_to: (data as any).valid_to || null,
    is_active: (data as any).is_active,
    assigned_at: (data as any).assigned_at,
    assigned_by: (data as any).assigned_by,
    notes: (data as any).notes || null,
  };
}
