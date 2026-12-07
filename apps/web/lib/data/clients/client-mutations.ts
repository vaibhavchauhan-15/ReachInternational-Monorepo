import "server-only";
import { updateTag } from "next/cache";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { logAudit } from "@/lib/audit";
import { TAGS } from "@/lib/cache";
import { requireRole } from "@/lib/dal";
import {
  CreateClientSchema,
  UpdateClientSchema,
  type CreateClientInput,
  type UpdateClientInput,
} from "@reachinternational/validation";
import type { CRMClient } from "@/lib/types/database";
import { CLIENT_DETAIL_COLUMNS } from "./client-detail";

export interface ClientMutationResult {
  success: boolean;
  client?: CRMClient;
  error?: string;
  fieldErrors?: Record<string, string>;
}

const AUTHORIZED_ROLES = ["super_admin", "admin", "manager"] as const;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isValidUuid(id?: string | null): boolean {
  if (!id || typeof id !== "string") return false;
  return UUID_REGEX.test(id.trim());
}

/**
 * Creates a new Client record in public.clients with schema validation and audit logging.
 */
export async function createClient(
  input: CreateClientInput,
  currentUserId?: string
): Promise<ClientMutationResult> {
  try {
    await requireRole(...AUTHORIZED_ROLES);

    const parsed = CreateClientSchema.safeParse(input);
    if (!parsed.success) {
      const fieldErrors: Record<string, string> = {};
      parsed.error.issues.forEach((issue) => {
        const fieldName = issue.path[0]?.toString() || "form";
        fieldErrors[fieldName] = issue.message;
      });
      return {
        success: false,
        error: "Please correct the highlighted validation errors.",
        fieldErrors,
      };
    }

    const data = parsed.data;
    const resolvedStreet = (data.street || data.address || "").trim();

    const insertPayload = {
      company_name: data.companyName.trim(),
      contact_person: data.contactPerson.trim(),
      phone: data.phone.trim(),
      gstin: data.gstin.trim().toUpperCase(),
      pan_number: data.panNumber.trim().toUpperCase(),
      street: resolvedStreet,
      city: data.city.trim(),
      district: data.district.trim(),
      state: data.state.trim(),
      pincode: data.pincode.trim(),
      is_billing_address_different: Boolean(data.isBillingAddressDifferent),
      billing_address: data.isBillingAddressDifferent ? data.billingAddress?.trim() || null : null,
      billing_city: data.isBillingAddressDifferent ? data.billingCity?.trim() || null : null,
      billing_district: data.isBillingAddressDifferent ? data.billingDistrict?.trim() || null : null,
      billing_state: data.isBillingAddressDifferent ? data.billingState?.trim() || null : null,
      billing_pincode: data.isBillingAddressDifferent ? data.billingPincode?.trim() || null : null,
      status: data.status || "active",
      maintenance_allowance_minutes: data.maintenanceAllowanceMinutes ?? 0,
      shift_type: data.shiftType || "fixed",
      machine_type: data.machineType || "fixed",
    };

    const supabase = await createSupabaseServerClient();

    // Prevent duplicate active clients by company name
    const { data: existingCompany } = await supabase
      .from("clients")
      .select("id, client_id, company_name")
      .ilike("company_name", data.companyName.trim())
      .is("deleted_at", null)
      .maybeSingle();

    if (existingCompany) {
      return {
        success: false,
        error: `A client named "${existingCompany.company_name}" already exists (${existingCompany.client_id || "Registered"}). Each client can only be registered once; add new locations as sites under this client.`,
        fieldErrors: {
          companyName: "A client with this company name already exists. Multiple locations should be added as sites under the client.",
        },
      };
    }

    if (data.gstin && data.gstin.trim()) {
      const { data: existingGstin } = await supabase
        .from("clients")
        .select("id, client_id, company_name")
        .eq("gstin", data.gstin.trim().toUpperCase())
        .is("deleted_at", null)
        .maybeSingle();

      if (existingGstin) {
        return {
          success: false,
          error: `A client with GSTIN "${data.gstin.trim().toUpperCase()}" already exists (${existingGstin.company_name}).`,
          fieldErrors: {
            gstin: "This GSTIN is already registered to another client.",
          },
        };
      }
    }

    const { data: createdClient, error: dbError } = await supabase
      .from("clients")
      .insert([insertPayload])
      .select(CLIENT_DETAIL_COLUMNS)
      .single();

    if (dbError || !createdClient) {
      console.error("Error creating client in database:", dbError);
      return {
        success: false,
        error: `Failed to create client: ${dbError?.message || "Unknown error"}`,
      };
    }

    // Automatically provision S00 default site for this newly created client
    try {
      let stateId = 27;
      if (data.state) {
        const { data: stRow } = await supabase
          .from("states")
          .select("id")
          .ilike("name", data.state.trim())
          .maybeSingle();
        if (stRow?.id) stateId = stRow.id;
      }

      await supabase.from("client_sites").insert([
        {
          client_id: createdClient.id,
          site_code: `${createdClient.client_id || createdClient.code || "CLI"}-S00`,
          site_name: `${createdClient.company_name} - Main Site`,
          street: resolvedStreet || "Head Office",
          city: data.city.trim() || "City",
          district: data.district.trim() || data.city.trim() || "District",
          state_id: stateId,
          pincode: data.pincode.trim() || "110001",
          status: "active",
        },
      ]);
    } catch (sErr) {
      console.warn("Auto-creation of S00 site warning:", sErr);
    }

    if (currentUserId) {
      await logAudit({
        user_id: currentUserId,
        action: "CLIENT_CREATE",
        entity_type: "clients",
        entity_id: createdClient.id,
        metadata: {
          client_id: createdClient.client_id || createdClient.code,
          client_code: createdClient.code,
          company_name: createdClient.company_name,
          gstin: data.gstin,
        },
      });
    }

    // Targeted surgical immediate cache invalidation (read-your-own-writes)
    updateTag(TAGS.clients);
    updateTag(TAGS.clientsList);
    updateTag(TAGS.clientsKpis);
    updateTag(TAGS.operationsFilters);
    updateTag(TAGS.operations);
    updateTag(TAGS.dashboard);
    if (data.city) {
      updateTag(TAGS.clientsLocations);
    }

    const raw = createdClient as any;
    const formattedClient: CRMClient = {
      ...raw,
      client_id: raw.client_id || raw.code,
      street: resolvedStreet,
      address: [resolvedStreet, raw.city, raw.district, raw.state, raw.pincode].filter(Boolean).join(", "),
      client_name: raw.company_name,
      maintenance_allowance_minutes: raw.maintenance_allowance_minutes ?? 0,
      shift_type: raw.shift_type === "variable" ? "variable" : "fixed",
      machine_type: raw.machine_type === "variable" ? "variable" : "fixed",
      status: raw.status ?? "active",
    };

    return {
      success: true,
      client: formattedClient,
    };
  } catch (err: any) {
    console.error("createClient exception:", err);
    return {
      success: false,
      error: err.message || "An unexpected error occurred while creating client.",
    };
  }
}

/**
 * Updates an existing Client record in public.clients with validation and audit logging.
 */
export async function updateClient(
  input: UpdateClientInput,
  currentUserId?: string
): Promise<ClientMutationResult> {
  try {
    await requireRole(...AUTHORIZED_ROLES);

    if (!input.id || !isValidUuid(input.id)) {
      return { success: false, error: "Valid Client UUID is required for update." };
    }

    const parsed = UpdateClientSchema.safeParse(input);
    if (!parsed.success) {
      const fieldErrors: Record<string, string> = {};
      parsed.error.issues.forEach((issue) => {
        const fieldName = issue.path[0]?.toString() || "form";
        fieldErrors[fieldName] = issue.message;
      });
      return {
        success: false,
        error: "Please correct the highlighted validation errors.",
        fieldErrors,
      };
    }

    const data = parsed.data;
    const resolvedStreet = (data.street || data.address || "").trim();

    const updatePayload = {
      company_name: data.companyName.trim(),
      contact_person: data.contactPerson.trim(),
      phone: data.phone.trim(),
      gstin: data.gstin.trim().toUpperCase(),
      pan_number: data.panNumber.trim().toUpperCase(),
      street: resolvedStreet,
      city: data.city.trim(),
      district: data.district.trim(),
      state: data.state.trim(),
      pincode: data.pincode.trim(),
      is_billing_address_different: Boolean(data.isBillingAddressDifferent),
      billing_address: data.isBillingAddressDifferent ? data.billingAddress?.trim() || null : null,
      billing_city: data.isBillingAddressDifferent ? data.billingCity?.trim() || null : null,
      billing_district: data.isBillingAddressDifferent ? data.billingDistrict?.trim() || null : null,
      billing_state: data.isBillingAddressDifferent ? data.billingState?.trim() || null : null,
      billing_pincode: data.isBillingAddressDifferent ? data.billingPincode?.trim() || null : null,
      status: data.status || "active",
      maintenance_allowance_minutes: data.maintenanceAllowanceMinutes ?? 0,
      ...(data.shiftType ? { shift_type: data.shiftType } : {}),
      ...(data.machineType ? { machine_type: data.machineType } : {}),
      updated_at: new Date().toISOString(),
    };

    const supabase = await createSupabaseServerClient();
    const { data: updatedClient, error: dbError } = await supabase
      .from("clients")
      .update(updatePayload)
      .eq("id", data.id)
      .select(CLIENT_DETAIL_COLUMNS)
      .single();

    if (dbError) {
      console.error("Error updating client in database:", dbError);
      return {
        success: false,
        error: `Failed to update client: ${dbError.message}`,
      };
    }

    if (data.shiftType === "variable") {
      await supabase.rpc("normalize_client_to_variable_shifts", {
        p_client_id: data.id,
      });
      await supabase
        .from("client_operator_assignments")
        .update({
          shift_code: null,
          updated_at: new Date().toISOString(),
        })
        .eq("client_id", data.id)
        .eq("is_active", true);
    }

    if (currentUserId) {
      await logAudit({
        user_id: currentUserId,
        action: "CLIENT_UPDATE",
        entity_type: "clients",
        entity_id: data.id,
        metadata: {
          company_name: data.companyName,
          gstin: data.gstin,
          shift_type: data.shiftType,
          machine_type: data.machineType,
        },
      });
    }

    // Immediate read-your-own-writes cache expiry across Client Detail, Lists, Operations & Fleet
    updateTag(TAGS.clientDetail(data.id));
    updateTag(TAGS.clientSites(data.id));
    updateTag(TAGS.clientOperations(data.id));
    updateTag(TAGS.clients);
    updateTag(TAGS.clientsList);
    updateTag(TAGS.clientsKpis);
    updateTag(TAGS.operationsFilters);
    updateTag(TAGS.todayShiftMonitor);
    updateTag(TAGS.operations);
    updateTag(TAGS.machines);
    updateTag(TAGS.machinesList);
    updateTag(TAGS.assignments);
    updateTag(TAGS.dashboard);
    if (data.city) {
      updateTag(TAGS.clientsLocations);
    }

    const raw = updatedClient as any;
    const formattedClient: CRMClient = {
      ...raw,
      client_id: raw.client_id || raw.code,
      street: resolvedStreet,
      address: [resolvedStreet, raw.city, raw.district, raw.state, raw.pincode].filter(Boolean).join(", "),
      client_name: raw.company_name,
      maintenance_allowance_minutes: raw.maintenance_allowance_minutes ?? 0,
      shift_type: raw.shift_type === "variable" ? "variable" : "fixed",
      machine_type: raw.machine_type === "variable" ? "variable" : "fixed",
      status: raw.status ?? "active",
    };

    return {
      success: true,
      client: formattedClient,
    };
  } catch (err: any) {
    console.error("updateClient exception:", err);
    return {
      success: false,
      error: err.message || "An unexpected error occurred while updating client.",
    };
  }
}

/**
 * Soft deletes / deactivates a Client record (deleted_at = NOW(), status = 'inactive').
 */
export async function deactivateClient(
  clientId: string,
  currentUserId?: string,
  reason?: string
): Promise<{ success: boolean; error?: string }> {
  try {
    await requireRole(...AUTHORIZED_ROLES);

    if (!clientId || !isValidUuid(clientId)) {
      return { success: false, error: "Valid Client UUID is required for deactivation." };
    }

    const supabase = await createSupabaseServerClient();
    const { error: dbError } = await supabase
      .from("clients")
      .update({
        deleted_at: new Date().toISOString(),
        status: "inactive",
        updated_at: new Date().toISOString(),
      })
      .eq("id", clientId);

    if (dbError) {
      console.error("Error deactivating client:", dbError);
      return { success: false, error: `Failed to deactivate client: ${dbError.message}` };
    }

    if (currentUserId) {
      await logAudit({
        user_id: currentUserId,
        action: "CLIENT_SOFT_DELETE",
        entity_type: "clients",
        entity_id: clientId,
        metadata: {
          deleted_at: new Date().toISOString(),
          reason: reason || "User initiated deactivation",
        },
      });
    }

    updateTag(TAGS.clientDetail(clientId));
    updateTag(TAGS.clients);
    updateTag(TAGS.clientsList);
    updateTag(TAGS.clientsKpis);
    updateTag(TAGS.operations);
    updateTag(TAGS.todayShiftMonitor);

    return { success: true };
  } catch (err: any) {
    console.error("deactivateClient exception:", err);
    return {
      success: false,
      error: err.message || "An unexpected error occurred while deactivating client.",
    };
  }
}

/**
 * Restores / reactivates a previously soft-deleted Client record (deleted_at = null, status = 'active').
 */
export async function restoreClient(
  clientId: string,
  currentUserId?: string
): Promise<{ success: boolean; error?: string }> {
  try {
    await requireRole(...AUTHORIZED_ROLES);

    if (!clientId || !isValidUuid(clientId)) {
      return { success: false, error: "Valid Client UUID is required for restoration." };
    }

    const supabase = await createSupabaseServerClient();
    const { error: dbError } = await supabase
      .from("clients")
      .update({
        deleted_at: null,
        status: "active",
        updated_at: new Date().toISOString(),
      })
      .eq("id", clientId);

    if (dbError) {
      console.error("Error restoring client:", dbError);
      return { success: false, error: `Failed to restore client: ${dbError.message}` };
    }

    if (currentUserId) {
      await logAudit({
        user_id: currentUserId,
        action: "CLIENT_RESTORE",
        entity_type: "clients",
        entity_id: clientId,
        metadata: {
          restored_at: new Date().toISOString(),
        },
      });
    }

    updateTag(TAGS.clientDetail(clientId));
    updateTag(TAGS.clients);
    updateTag(TAGS.clientsList);
    updateTag(TAGS.clientsKpis);
    updateTag(TAGS.operations);
    updateTag(TAGS.todayShiftMonitor);

    return { success: true };
  } catch (err: any) {
    console.error("restoreClient exception:", err);
    return {
      success: false,
      error: err.message || "An unexpected error occurred while restoring client.",
    };
  }
}
