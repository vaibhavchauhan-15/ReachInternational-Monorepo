import type { ClientShiftCode } from "@reachinternational/types";
import { formatTo12Hour } from "@reachinternational/utils";

export interface ShiftEntryFleetMachine {
  id: string;
  machine_id: string;
  model?: string | null;
  serial_number?: string | null;
  status?: string | null;
  health_status?: string | null;
  client_id: string | null;
  client_name: string | null;
  client_shift_type: "fixed" | "variable";
  client_machine_type?: "fixed" | "variable";
  current_supervisor_id?: string | null;
  supervisor_ids?: string[] | null;
  client?: {
    id: string;
    company_name?: string | null;
    shift_type?: "fixed" | "variable" | null;
    machine_type?: "fixed" | "variable" | null;
  } | null;
}

export interface ClientShiftConfig {
  clientId: string;
  companyName?: string | null;
  shiftType: "fixed" | "variable";
  machineType?: "fixed" | "variable";
  street?: string | null;
  city?: string | null;
  district?: string | null;
  state?: string | null;
  pincode?: string | null;
  shiftCodes: ClientShiftCode[];
}

export interface ShiftEntryFleetContextPayload {
  machines: ShiftEntryFleetMachine[];
  clientShifts: Record<string, ClientShiftConfig>;
}

/** Formats a raw DB `client_shift_codes` record into UI-ready 12h + raw shift fields. */
export function normalizeClientShiftCodeRow(
  raw: Record<string, unknown>
): ClientShiftCode {
  const code = String(raw.code || "").trim();
  const rawStart = String(raw.raw_start_time ?? raw.start_time ?? "").trim();
  const rawEnd = String(raw.raw_end_time ?? raw.end_time ?? "").trim();
  const scheduled =
    typeof raw.scheduled_minutes === "number" ? raw.scheduled_minutes : 480;
  const normal =
    typeof raw.normal_minutes === "number" ? raw.normal_minutes : 480;
  const explicitDefaultOt =
    typeof raw.default_ot_minutes === "number"
      ? raw.default_ot_minutes
      : Math.max(0, scheduled - normal);

  return {
    id: String(raw.id || code),
    client_id: String(raw.client_id || ""),
    code,
    name:
      typeof raw.name === "string" && raw.name.trim()
        ? raw.name.trim()
        : `Shift ${code}`,
    start_time: formatTo12Hour(rawStart) || rawStart,
    end_time: formatTo12Hour(rawEnd) || rawEnd,
    raw_start_time: rawStart,
    raw_end_time: rawEnd,
    crosses_midnight: Boolean(raw.crosses_midnight),
    scheduled_minutes: scheduled,
    normal_minutes: normal,
    default_ot_minutes: explicitDefaultOt,
    display_order:
      typeof raw.display_order === "number" ? raw.display_order : 0,
    is_active: raw.is_active !== false,
  };
}

/** Normalizes either a raw RPC client-shift config object or a REST payload item. */
export function normalizeClientShiftConfig(
  raw: Record<string, unknown> | null | undefined,
  fallbackClientId = ""
): ClientShiftConfig {
  const clientId = String(raw?.clientId ?? raw?.client_id ?? raw?.id ?? fallbackClientId);
  const shiftType: "fixed" | "variable" =
    raw?.shiftType === "variable" || raw?.shift_type === "variable"
      ? "variable"
      : "fixed";
  const machineType: "fixed" | "variable" =
    raw?.machineType === "variable" || raw?.machine_type === "variable"
      ? "variable"
      : "fixed";

  const rawList = Array.isArray(raw?.shiftCodes)
    ? raw.shiftCodes
    : Array.isArray(raw?.shifts)
    ? raw.shifts
    : [];

  const shiftCodes: ClientShiftCode[] =
    shiftType === "variable"
      ? []
      : rawList
          .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
          .filter((item) => item.is_active !== false)
          .map(normalizeClientShiftCodeRow)
          .sort(
            (a, b) =>
              (a.display_order ?? 0) - (b.display_order ?? 0) ||
              a.code.localeCompare(b.code)
          );

  return {
    clientId,
    companyName:
      typeof raw?.companyName === "string"
        ? raw.companyName
        : typeof raw?.company_name === "string"
        ? raw.company_name
        : null,
    shiftType,
    machineType,
    street: typeof raw?.street === "string" ? raw.street : null,
    city: typeof raw?.city === "string" ? raw.city : null,
    district: typeof raw?.district === "string" ? raw.district : null,
    state: typeof raw?.state === "string" ? raw.state : null,
    pincode: typeof raw?.pincode === "string" ? raw.pincode : null,
    shiftCodes,
  };
}
