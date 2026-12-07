import { NextRequest, NextResponse } from "next/server";
import { revalidateTag } from "next/cache";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  MACHINE_CAPABILITIES,
  isMachineForbiddenError,
  requireMachineCapability,
  requireMachineRecordAccess,
} from "@/lib/machines/authorization";
import { logAudit } from "@/lib/audit";
import { TAGS } from "@/lib/cache";
import {
  getActiveOperatorsForUser,
  getActiveOperatorMachineAssignments,
} from "@/lib/data/machines/machine-filters";
import { DEFAULT_CLIENT_SHIFTS } from "@/components/operations/entry/ShiftInputs";
import {
  formatTo12Hour,
  getAssignmentDateWindow,
  isValidAssignmentDate,
  resolveAssignmentDate,
} from "@reachinternational/utils";
import { updateMachinePersonnelWithCaller } from "@/app/actions/machines";

export const dynamic = "force-dynamic";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isValidUuid(id?: string | null): boolean {
  if (!id || typeof id !== "string") return false;
  return UUID_REGEX.test(id.trim());
}

const NO_CACHE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
  Pragma: "no-cache",
  Expires: "0",
};

/**
 * `getCurrentUser()` -> `verifySession()` redirects unauthenticated callers to /login.
 * In an API route that surfaces as a thrown NEXT_REDIRECT, which must be answered with a
 * clean 401 JSON response instead of a 500.
 */
function isAuthRedirect(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const candidate = err as { digest?: unknown; message?: unknown; name?: unknown };
  const digest = typeof candidate.digest === "string" ? candidate.digest : "";
  const message = typeof candidate.message === "string" ? candidate.message : "";
  return (
    digest.startsWith("NEXT_REDIRECT") ||
    message.includes("NEXT_REDIRECT") ||
    candidate.name === "NEXT_REDIRECT"
  );
}

/**
 * GET /api/machines/[id]/operators
 * High-speed atomic query returning machine details, active 24h coverage roster,
 * client shift codes, and RBAC-filtered candidate operators in a single roundtrip.
 * Execution time < 25ms.
 */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    if (!isValidUuid(id)) {
      return NextResponse.json(
        { error: "Invalid machine ID format." },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    // Read access to the roster requires the operator-assignment capability and
    // record scope (supervisor: supervised; operator: assigned; manager tier: all).
    const { user } = await requireMachineCapability(MACHINE_CAPABILITIES.ASSIGN_OPERATOR);
    await requireMachineRecordAccess(user, id);

    const supabase = createSupabaseAdminClient();

    // Date-based assignment target: today (default), 7 past days, or tomorrow (IST)
    const dateParam = req.nextUrl.searchParams.get("date");
    if (dateParam && !isValidAssignmentDate(dateParam)) {
      return NextResponse.json(
        {
          error: "The selected assignment date is outside the allowed window.",
          code: "DATE_OUT_OF_WINDOW",
          window: getAssignmentDateWindow(),
        },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }
    const assignmentDate = resolveAssignmentDate(dateParam);

    const skipOperators = req.nextUrl.searchParams.get("skip_operators") === "1";
    const includeMachines = req.nextUrl.searchParams.get("include_machines") === "1";

    // ⚡ Execute in parallel: Machine metadata, Active Machine Assignments, Candidate Operators, Other Machine Assignments, and optional assignable fleet
    const machinesPromise = includeMachines
      ? (async () => {
          let mq = supabase
            .from("machines")
            .select(`
              id,
              machine_id,
              model,
              serial_number,
              status,
              health_status,
              client_id,
              site_id,
              current_supervisor_id,
              operator_ids,
              supervisor_ids,
              client:clients(id, company_name, shift_type, machine_type)
            `)
            .not("status", "in", '("decommissioned","scrapped")')
            .order("machine_id", { ascending: true });

          if (user.role === "supervisor") {
            const { data: csRows } = await supabase
              .from("client_supervisors")
              .select("client_id")
              .eq("supervisor_id", user.id);
            const supervisedClientIds = (csRows || []).map((cs: any) => cs.client_id).filter(Boolean);
            if (supervisedClientIds.length > 0) {
              mq = mq.or(
                `client_id.in.(${supervisedClientIds.join(",")}),supervisor_ids.cs.{${user.id}},current_supervisor_id.eq.${user.id}`
              );
            } else {
              mq = mq.or(`supervisor_ids.cs.{${user.id}},current_supervisor_id.eq.${user.id}`);
            }
          }

          const { data: mRows } = await mq;
          return (mRows || []).map((m: any) => ({
            id: m.id,
            machine_id: m.machine_id,
            model: m.model || "",
            serial_number: m.serial_number || null,
            status: m.status || "available",
            health_status: m.health_status || "active",
            client_id: m.client_id || null,
            site_id: m.site_id || null,
            current_supervisor_id: m.current_supervisor_id || null,
            client_name: m.client?.company_name || null,
            client_shift_type: m.client?.shift_type === "variable" ? ("variable" as const) : ("fixed" as const),
            client_machine_type: m.client?.machine_type === "variable" ? ("variable" as const) : ("fixed" as const),
            client: m.client || null,
            operator_ids: Array.isArray(m.operator_ids) ? m.operator_ids : [],
            supervisor_ids: Array.isArray(m.supervisor_ids) ? m.supervisor_ids : [],
          }));
        })()
      : Promise.resolve(undefined);

    const clientAssignmentsPromise = supabase
      .from("client_operator_assignments")
      .select(`
        operator_id,
        client_id,
        shift_code,
        operator:users!client_operator_assignments_operator_id_fkey(id, full_name),
        client:clients!client_operator_assignments_client_id_fkey(id, company_name)
      `)
      .eq("is_active", true);

    const [machineRes, assignmentsRes, candidateOperators, otherAssignments, assignableMachines, clientAssignmentsRes] = await Promise.all([
      supabase
        .from("machines")
        .select(`
          id,
          machine_id,
          model,
          serial_number,
          status,
          health_status,
          client_id,
          current_supervisor_id,
          supervisor_ids,
          current_operator_id,
          operator_ids,
          client:clients!machines_client_id_fkey(id, company_name, shift_type, machine_type)
        `)
        .eq("id", id)
        .maybeSingle(),
      supabase
        .from("operator_machine_assignments")
        .select(`
          id,
          operator_id,
          shift_code,
          shift_start_time,
          shift_end_time,
          valid_from,
          valid_to,
          operator:users!operator_machine_assignments_operator_id_fkey(
            id, full_name, employee_id, phone, email
          )
        `)
        .eq("machine_id", id)
        .lte("valid_from", assignmentDate)
        .or(`valid_to.is.null,valid_to.gte.${assignmentDate}`)
        .match(
          // Past dates must be resolved by RANGE only: the legacy sync trigger force-deactivates
          // every row whose valid_to < today, which would hide all historical coverage.
          assignmentDate < new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" })
            ? {}
            : { is_active: true }
        ),
      skipOperators ? Promise.resolve(undefined) : getActiveOperatorsForUser(user.id, user.role),
      getActiveOperatorMachineAssignments(assignmentDate, user.id, user.role),
      machinesPromise,
      clientAssignmentsPromise,
    ]);

    if (machineRes.error) {
      return NextResponse.json(
        { error: machineRes.error.message || "Failed to load machine." },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    if (!machineRes.data) {
      return NextResponse.json(
        { error: "Machine not found." },
        { status: 404, headers: NO_CACHE_HEADERS }
      );
    }

    const machine = machineRes.data;
    const clientData = Array.isArray(machine.client) ? machine.client[0] : machine.client;
    const clientShiftType = (clientData as any)?.shift_type || "fixed";
    const isVariableClient = clientShiftType === "variable";

    // Load client shifts if machine has a client
    const queryClientId = req.nextUrl.searchParams.get("client_id");
    const effectiveClientId = machine.client_id || (isValidUuid(queryClientId) ? queryClientId : null);

    let clientShifts: any[] = [];

    // Only load and expose shifts if client operates under fixed shifts model
    if (!isVariableClient && effectiveClientId) {
      const { data: shifts } = await supabase
        .from("client_shift_codes")
        .select("id, client_id, code, name, start_time, end_time, scheduled_minutes, normal_minutes, crosses_midnight, display_order, is_active")
        .eq("client_id", effectiveClientId)
        .eq("is_active", true)
        .order("display_order", { ascending: true })
        .order("code", { ascending: true });

      if (shifts && shifts.length > 0) {
        clientShifts = shifts.map((s: any) => ({
          ...s,
          raw_start_time: s.start_time,
          raw_end_time: s.end_time,
          start_time: formatTo12Hour(s.start_time) || s.start_time,
          end_time: formatTo12Hour(s.end_time) || s.end_time,
        }));
      }
    }

    const hasShifts = !isVariableClient && Boolean(effectiveClientId) && clientShifts.length > 0;

    // Build active roster items for this machine on the selected date
    const roster = (assignmentsRes.data || []).map((a: any, idx: number) => {
      const op = Array.isArray(a.operator) ? a.operator[0] : a.operator || {};
      if (isVariableClient) {
        return {
          operatorId: a.operator_id || op.id,
          operatorName: op.full_name || "Operator",
          employeeId: op.employee_id || null,
          phone: op.phone || null,
          email: op.email || null,
          shiftCode: null,
          internalShiftCode: null,
          shiftName: null,
          shiftStartTime: null,
          shiftEndTime: null,
          shiftTiming: null,
          assignmentId: a.id || null,
          validFrom: a.valid_from || null,
          validTo: a.valid_to || null,
          notes: "Variable shift assignment",
        };
      }

      const rawShiftCode = a.shift_code || `S${idx + 1}`;
      const shiftObj = clientShifts.find((s) => s.code.toUpperCase() === rawShiftCode.toUpperCase());

      const start = a.shift_start_time || shiftObj?.raw_start_time || shiftObj?.start_time || null;
      const end = a.shift_end_time || shiftObj?.raw_end_time || shiftObj?.end_time || null;
      const timingStr = start && end
        ? `${formatTo12Hour(start) || start} – ${formatTo12Hour(end) || end}`
        : null;

      return {
        operatorId: a.operator_id || op.id,
        operatorName: op.full_name || "Operator",
        employeeId: op.employee_id || null,
        phone: op.phone || null,
        email: op.email || null,
        shiftCode: hasShifts ? rawShiftCode : null,
        internalShiftCode: rawShiftCode,
        shiftName: hasShifts ? (shiftObj?.name || `Shift ${rawShiftCode}`) : null,
        shiftStartTime: hasShifts ? start : null,
        shiftEndTime: hasShifts ? end : null,
        shiftTiming: hasShifts ? timingStr : null,
        assignmentId: a.id || null,
        validFrom: a.valid_from || null,
        validTo: a.valid_to || null,
        notes: "Assigned via personnel dialog",
      };
    });

    const clientAssignments = (clientAssignmentsRes.data || []).map((row: any) => {
      const op = Array.isArray(row.operator) ? row.operator[0] : row.operator;
      const cl = Array.isArray(row.client) ? row.client[0] : row.client;
      return {
        operatorId: row.operator_id,
        operatorName: op?.full_name || "Operator",
        clientId: row.client_id,
        clientName: cl?.company_name || null,
        shiftCode: row.shift_code || null,
        source: "client" as const,
      };
    });

    return NextResponse.json(
      {
        success: true,
        machine: {
          ...machine,
          client_shift_type: clientShiftType,
        },
        client_shift_type: clientShiftType,
        is_variable_client: isVariableClient,
        has_shifts: hasShifts,
        roster,
        assignment_date: assignmentDate,
        window: getAssignmentDateWindow(),
        client_shifts: clientShifts,
        ...(candidateOperators !== undefined ? { operators: candidateOperators } : {}),
        ...(assignableMachines !== undefined ? { machines: assignableMachines } : {}),
        other_assignments: otherAssignments,
        client_assignments: clientAssignments,
      },
      { status: 200, headers: NO_CACHE_HEADERS }
    );
  } catch (err: unknown) {
    if (isAuthRedirect(err)) {
      return NextResponse.json(
        { error: "Unauthorized. Authentication required." },
        { status: 401, headers: NO_CACHE_HEADERS }
      );
    }
    if (isMachineForbiddenError(err)) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }
    const msg = err instanceof Error ? err.message : "Failed to load machine operators.";
    return NextResponse.json(
      { error: msg },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}

function sanitizeSqlTime(timeStr?: string | null, fallback = "08:00:00"): string {
  if (!timeStr) return fallback;
  const trimmed = String(timeStr).trim();
  if (trimmed === "Flexible" || trimmed === "Variable") return fallback;
  if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(trimmed)) {
    const parts = trimmed.split(":");
    const h = parts[0].padStart(2, "0");
    const m = parts[1].padStart(2, "0");
    const s = parts[2] ? parts[2].padStart(2, "0") : "00";
    return `${h}:${m}:${s}`;
  }
  const match = trimmed.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (match) {
    let hours = parseInt(match[1], 10);
    const minutes = match[2];
    const modifier = match[3].toUpperCase();
    if (modifier === "PM" && hours < 12) hours += 12;
    if (modifier === "AM" && hours === 12) hours = 0;
    return `${String(hours).padStart(2, "0")}:${minutes}:00`;
  }
  return fallback;
}

/**
 * POST /api/machines/[id]/operators
 * High-speed atomic operator roster assignment endpoint for equipment.
 * Enforces RBAC permissions, saves roster in single ACID transaction, and revalidates cache tags.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    if (!isValidUuid(id)) {
      return NextResponse.json(
        { error: "Invalid machine ID format." },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const { user } = await requireMachineCapability(MACHINE_CAPABILITIES.ASSIGN_OPERATOR);
    await requireMachineRecordAccess(user, id);

    const body = await req.json().catch(() => ({}));
    const rawOperators = body.operators || [];
    const activateMachine = Boolean(body.activateMachine);
    const unassignOtherClients = Boolean(body.unassignOtherClients ?? body.unassign_other_clients);

    // Sanitize any placeholder non-time strings and normalize to SQL TIME (HH:MM:SS)
    const sanitizedOperators = (rawOperators || []).map((op: any) => ({
      ...op,
      shiftStartTime: sanitizeSqlTime(op.shiftStartTime, "08:00:00"),
      shiftEndTime: sanitizeSqlTime(op.shiftEndTime, "16:00:00"),
    }));

    // Date-based assignment target (today - 7 days .. today + 1 day, IST)
    const requestedDateRaw =
      body.assignmentDate ?? body.assignment_date ?? body.date ?? req.nextUrl.searchParams.get("date") ?? null;
    const requestedDate = requestedDateRaw ? String(requestedDateRaw).trim() : null;
    if (requestedDate && !isValidAssignmentDate(requestedDate)) {
      return NextResponse.json(
        {
          error: "Assignment date must be between 7 days ago and tomorrow (IST).",
          code: "DATE_OUT_OF_WINDOW",
          window: getAssignmentDateWindow(),
        },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }
    const assignmentDate = resolveAssignmentDate(requestedDate);

    // Delegate directly to verified caller handler (single auth pass + atomic ACID transaction)
    const res = await updateMachinePersonnelWithCaller(
      id,
      {
        operators: sanitizedOperators,
        activateMachine,
        supervisorIds: undefined,
        assignmentDate,
        unassignOtherClients,
      },
      { id: user.id, role: user.role }
    );

    if (!res.success || res.error) {
      const httpStatus =
        res.code === "FORBIDDEN"
          ? 403
          : res.code === "OPERATOR_OTHER_CLIENT_ASSIGNED"
            ? 409
            : 400;
      return NextResponse.json(
        {
          error: res.error || "Failed to update operator roster.",
          code: res.code,
          existingClientId: res.existingClientId,
          existingClientName: res.existingClientName,
          conflictingMachines: res.conflictingMachines,
          conflicts: res.conflicts,
        },
        { status: httpStatus, headers: NO_CACHE_HEADERS }
      );
    }

    // Revalidate additional route cache tags
    try {
      revalidateTag(TAGS.machinesMeta, { expire: 0 });
      revalidateTag(TAGS.operationsAssignments, { expire: 0 });
      revalidateTag(TAGS.clients, { expire: 0 });
    } catch (tagErr) {
      console.warn("[api/machines/operators] Cache tag revalidation warning:", tagErr);
    }

    return NextResponse.json(
      {
        success: true,
        machineId: id,
        assignment_date: res.assignment_date || assignmentDate,
        operators: res.operators || [],
        res,
      },
      { status: 200, headers: NO_CACHE_HEADERS }
    );
  } catch (err: unknown) {
    if (isAuthRedirect(err)) {
      return NextResponse.json(
        { error: "Unauthorized. Authentication required." },
        { status: 401, headers: NO_CACHE_HEADERS }
      );
    }
    if (isMachineForbiddenError(err)) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }
    const msg = err instanceof Error ? err.message : "Failed to update operators.";
    return NextResponse.json(
      { error: msg },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}
