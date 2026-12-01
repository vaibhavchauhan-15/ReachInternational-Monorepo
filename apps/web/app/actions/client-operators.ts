"use server";

import { revalidateTag, revalidatePath } from "next/cache";
import { requireRole } from "@/lib/dal";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { TAGS } from "@/lib/cache";
import {
  AssignClientOperatorSchema,
  RemoveClientOperatorSchema,
} from "@reachinternational/validation";
import {
  getClientOperators,
  getAvailableOperators,
  type CandidateOperatorItem,
  type ClientOperatorItem,
} from "@/lib/data/clients";

export interface ClientOperatorActionResult<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
  code?: string;
  existingClientId?: string;
}

export async function assignClientOperatorAction(payload: {
  clientId: string;
  operatorId: string;
  shiftCode?: string | null;
  shiftStartTime?: string | null;
  shiftEndTime?: string | null;
  notes?: string | null;
}): Promise<ClientOperatorActionResult<ClientOperatorItem>> {
  try {
    const caller = await requireRole("super_admin", "admin", "manager");

    const parsed = AssignClientOperatorSchema.safeParse(payload);
    if (!parsed.success) {
      return {
        success: false,
        error: parsed.error.issues[0]?.message || "Invalid assignment data.",
        code: "VALIDATION_ERROR",
      };
    }

    const supabase = createSupabaseAdminClient();
    const { data: rpcResult, error: rpcError } = await supabase.rpc(
      "assign_client_operator_atomic",
      {
        p_client_id: parsed.data.clientId,
        p_operator_id: parsed.data.operatorId,
        p_shift_code: parsed.data.shiftCode || null,
        p_shift_start_time: parsed.data.shiftStartTime || null,
        p_shift_end_time: parsed.data.shiftEndTime || null,
        p_assigned_by: caller.id,
        p_notes: parsed.data.notes || null,
      }
    );

    if (rpcError) {
      return {
        success: false,
        error: rpcError.message || "Failed to assign operator to client.",
        code: rpcError.code,
      };
    }

    if (rpcResult && !rpcResult.success) {
      return {
        success: false,
        error: rpcResult.error || "Failed to assign operator.",
        code: rpcResult.code,
        existingClientId: rpcResult.existing_client_id || undefined,
      };
    }

    revalidateTag(TAGS.clientDetail(parsed.data.clientId), "max");
    revalidateTag(TAGS.clients, "max");
    revalidateTag(TAGS.machines, "max");
    revalidatePath(`/clients/${parsed.data.clientId}`);

    const { data: userRecord } = await supabase
      .from("users")
      .select("id, full_name, email, phone, employee_id")
      .eq("id", parsed.data.operatorId)
      .single();

    const clientOperator: ClientOperatorItem = {
      id: rpcResult.id || "",
      client_id: parsed.data.clientId,
      operator_id: parsed.data.operatorId,
      operator_name: userRecord?.full_name || rpcResult.operator_name || "Operator",
      operator_email: userRecord?.email || null,
      operator_phone: userRecord?.phone || null,
      employee_id: userRecord?.employee_id || null,
      shift_code: rpcResult.shift_code || parsed.data.shiftCode || null,
      shift_start: rpcResult.shift_start || parsed.data.shiftStartTime || null,
      shift_end: rpcResult.shift_end || parsed.data.shiftEndTime || null,
      valid_from: new Date().toISOString().slice(0, 10),
      valid_to: null,
      is_active: true,
      assigned_at: new Date().toISOString(),
      assigned_by: caller.id,
      notes: parsed.data.notes || null,
    };

    return { success: true, data: clientOperator };
  } catch (err: unknown) {
    if (err instanceof Error && (err.message.includes("NEXT_REDIRECT") || err.name === "NEXT_REDIRECT")) {
      throw err;
    }
    const message = err instanceof Error ? err.message : "Failed to assign operator.";
    return { success: false, error: message };
  }
}

export async function removeClientOperatorAction(payload: {
  assignmentId: string;
  clientId: string;
}): Promise<ClientOperatorActionResult<{ success: boolean }>> {
  try {
    const caller = await requireRole("super_admin", "admin", "manager");

    const parsed = RemoveClientOperatorSchema.safeParse(payload);
    if (!parsed.success) {
      return {
        success: false,
        error: parsed.error.issues[0]?.message || "Invalid removal data.",
        code: "VALIDATION_ERROR",
      };
    }

    const supabase = createSupabaseAdminClient();
    const { data: rpcResult, error: rpcError } = await supabase.rpc(
      "remove_client_operator_atomic",
      {
        p_assignment_id: parsed.data.assignmentId,
        p_removed_by: caller.id,
      }
    );

    if (rpcError) {
      return {
        success: false,
        error: rpcError.message || "Failed to remove client operator.",
        code: rpcError.code,
      };
    }

    if (rpcResult && !rpcResult.success) {
      return {
        success: false,
        error: rpcResult.error || "Failed to remove client operator.",
        code: rpcResult.code,
      };
    }

    revalidateTag(TAGS.clientDetail(parsed.data.clientId), "max");
    revalidateTag(TAGS.clients, "max");
    revalidateTag(TAGS.machines, "max");
    revalidatePath(`/clients/${parsed.data.clientId}`);

    return { success: true, data: { success: true } };
  } catch (err: unknown) {
    if (err instanceof Error && (err.message.includes("NEXT_REDIRECT") || err.name === "NEXT_REDIRECT")) {
      throw err;
    }
    const message = err instanceof Error ? err.message : "Failed to remove client operator.";
    return { success: false, error: message };
  }
}

export async function getAvailableOperatorsAction(clientId?: string): Promise<CandidateOperatorItem[]> {
  try {
    await requireRole("super_admin", "admin", "manager");
    return getAvailableOperators(clientId);
  } catch {
    return [];
  }
}

export async function getClientOperatorsAction(clientId: string): Promise<ClientOperatorItem[]> {
  try {
    await requireRole("super_admin", "admin", "manager", "supervisor", "hr", "operator");
    return getClientOperators(clientId);
  } catch {
    return [];
  }
}
