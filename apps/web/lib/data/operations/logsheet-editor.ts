import "server-only";

import { isAdminRole } from "@reachinternational/permissions";
import type {
  LogsheetEditorPayload,
  LogsheetMachineInfo,
} from "@reachinternational/utils";
import { AdminLogsheetQuerySchema } from "@reachinternational/validation";
import { getCurrentUser } from "@/lib/dal";
import { getActiveOperatorCandidatesForUser } from "@/lib/data/machines/machine-filters";
import type { ClientOptionItem } from "@/lib/queries/clients";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export interface LogsheetOperatorCandidate {
  id: string;
  full_name: string;
  employee_id: string | null;
  role: string;
  status: string;
}

export interface LogsheetMachineOption extends LogsheetMachineInfo {
  machine_code?: string;
}

export interface AdminLogsheetBootstrapData {
  todayIst: string;
  clients: ClientOptionItem[];
  machines: LogsheetMachineOption[];
  operators: LogsheetOperatorCandidate[];
}

function getTodayIstString(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

/**
 * Loads initial dropdown datasets (active clients, non-scrapped machines, active operators)
 * for the Admin-only Desktop Monthly Logsheet Editor.
 */
export async function getAdminLogsheetBootstrap(): Promise<AdminLogsheetBootstrapData> {
  const user = await getCurrentUser();
  if (!user || !isAdminRole(user.role)) {
    throw new Error("FORBIDDEN: Admin or Super Admin authorization required.");
  }

  const supabase = await createSupabaseServerClient();

  const [clientsResult, operators, machinesResult] = await Promise.all([
    supabase
      .from("clients")
      .select(
        "id, code, company_name, status, city, district, state, pincode, street, phone, shift_type, machine_type"
      )
      .is("deleted_at", null)
      .order("company_name", { ascending: true }),
    getActiveOperatorCandidatesForUser(user.id, user.role),
    supabase
      .from("machines")
      .select(
        "id, machine_id, machine_name, model, serial_number, hour_meter, status, health_status, client_id, site_id, city, state"
      )
      .neq("status", "scrapped")
      .order("machine_id", { ascending: true }),
  ]);

  if (clientsResult.error) {
    throw new Error(
      `Failed to load client catalog: ${clientsResult.error.message}`
    );
  }

  if (machinesResult.error) {
    throw new Error(
      `Failed to load machine catalog: ${machinesResult.error.message}`
    );
  }

  const clients: ClientOptionItem[] = (clientsResult.data ?? []).map((c) => {
    const fullAddress = [c.street, c.city, c.district, c.state, c.pincode]
      .filter(Boolean)
      .map((s) => String(s).trim())
      .filter(Boolean)
      .join(", ");
    return {
      id: c.id,
      label: c.company_name || c.code || "Unknown Client",
      company_name: c.company_name || c.code || "Unknown Client",
      client_name: c.company_name,
      code: c.code || undefined,
      city: c.city || undefined,
      state: c.state || undefined,
      address: fullAddress || undefined,
      phone: c.phone || undefined,
      status: c.status ?? "active",
      shift_type: c.shift_type === "variable" ? "variable" : "fixed",
      machine_type: c.machine_type === "variable" ? "variable" : "fixed",
    };
  });

  const machines: LogsheetMachineOption[] = (machinesResult.data ?? []).map(
    (m) => ({
      id: m.id,
      machine_id: m.machine_id,
      machine_code: m.machine_id,
      machine_name: m.machine_name,
      model: m.model ?? null,
      serial_number: m.serial_number ?? null,
      hour_meter: Number(m.hour_meter ?? 0),
      status: m.status,
      health_status: m.health_status ?? "active",
      client_id: m.client_id ?? null,
      site_id: m.site_id ?? null,
      city: m.city ?? null,
      state: m.state ?? null,
    })
  );

  return {
    todayIst: getTodayIstString(),
    clients,
    machines,
    operators: operators.map((op) => ({
      id: op.id,
      full_name: op.full_name,
      employee_id: op.employee_id ?? null,
      role: op.role,
      status: op.status ?? "active",
    })),
  };
}

/**
 * Loads one machine's full monthly/custom-range logsheet payload via
 * `get_admin_machine_logsheet_data` RPC (single DB roundtrip, admin-gated).
 */
export async function getAdminMachineLogsheet(input: {
  machineId: string;
  startDate: string;
  endDate: string;
}): Promise<LogsheetEditorPayload> {
  const user = await getCurrentUser();
  if (!user || !isAdminRole(user.role)) {
    throw new Error("FORBIDDEN: Admin or Super Admin authorization required.");
  }

  const parsed = AdminLogsheetQuerySchema.parse(input);
  const supabase = await createSupabaseServerClient();

  const { data, error } = await supabase.rpc(
    "get_admin_machine_logsheet_data",
    {
      p_machine_id: parsed.machineId,
      p_start_date: parsed.startDate,
      p_end_date: parsed.endDate,
    }
  );

  if (error) {
    throw new Error(error.message || "Failed to load machine logsheet data.");
  }

  return data as LogsheetEditorPayload;
}
