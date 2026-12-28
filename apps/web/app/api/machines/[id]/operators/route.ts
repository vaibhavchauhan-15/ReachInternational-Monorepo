import { NextRequest, NextResponse } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  MACHINE_CAPABILITIES,
  isMachineForbiddenError,
  requireMachineCapability,
  requireMachineRecordAccess,
} from "@/lib/machines/authorization";
import {
  getActiveOperatorCandidatesForUser,
  getActiveOperatorMachineAssignments,
} from "@/lib/data/machines/machine-filters";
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
    const scopeParam = req.nextUrl.searchParams.get("scope") || "all";
    const isBootstrap = id === "bootstrap" && scopeParam === "roster";

    if (!isBootstrap && !isValidUuid(id)) {
      return NextResponse.json(
        { error: "Invalid machine ID format." },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    // Read access to the roster requires the operator-assignment capability and
    // record scope (supervisor: supervised; operator: assigned; manager tier: all).
    const { user } = await requireMachineCapability(MACHINE_CAPABILITIES.ASSIGN_OPERATOR, {
      readOnly: true,
    });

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

    const isRosterOnly = scopeParam === "roster";
    const isCandidatesOnly = scopeParam === "candidates";
    const skipOperators = isRosterOnly || req.nextUrl.searchParams.get("skip_operators") === "1";
    const skipShifts = req.nextUrl.searchParams.get("skip_shifts") === "1";
    const includeMachines = !isRosterOnly && !isCandidatesOnly && req.nextUrl.searchParams.get("include_machines") === "1";
    const includeMachineCount = !isCandidatesOnly && req.nextUrl.searchParams.get("include_machine_count") === "1";

    // ⚡ Single-roundtrip RPC fast-path for Phase 1 ("roster" / "bootstrap")
    if (isRosterOnly) {
      const { data: rpcBoot, error: rpcBootErr } = await supabase.rpc(
        "get_machine_assign_drawer_bootstrap",
        {
          p_actor_id: user.id,
          p_machine_id: isBootstrap ? null : id,
          p_assignment_date: assignmentDate,
          p_include_machine_count: includeMachineCount,
          p_skip_shifts: skipShifts,
        }
      );

      if (!rpcBootErr && rpcBoot && typeof rpcBoot === "object") {
        if (rpcBoot.success === false) {
          const status =
            rpcBoot.code === "MACHINE_NOT_FOUND"
              ? 404
              : rpcBoot.code === "FORBIDDEN"
                ? 403
                : 400;
          return NextResponse.json(
            {
              error: rpcBoot.error || "Failed to load machine roster.",
              code: rpcBoot.code,
              window: getAssignmentDateWindow(),
            },
            { status, headers: NO_CACHE_HEADERS }
          );
        }

        return NextResponse.json(
          {
            success: true,
            scope: scopeParam,
            machine: rpcBoot.machine ?? null,
            client_shift_type: rpcBoot.client_shift_type || "fixed",
            is_variable_client: Boolean(rpcBoot.is_variable_client),
            has_shifts: Boolean(rpcBoot.has_shifts),
            roster: Array.isArray(rpcBoot.roster) ? rpcBoot.roster : [],
            assignment_date: rpcBoot.assignment_date || assignmentDate,
            window: getAssignmentDateWindow(),
            client_shifts: Array.isArray(rpcBoot.client_shifts) ? rpcBoot.client_shifts : [],
            ...(typeof rpcBoot.machine_count === "number" ? { machine_count: rpcBoot.machine_count } : {}),
            ...(Array.isArray(rpcBoot.supervisors) ? { supervisors: rpcBoot.supervisors } : {}),
          },
          { status: 200, headers: NO_CACHE_HEADERS }
        );
      }

      if (rpcBootErr?.code === "42501") {
        return NextResponse.json(
          { error: rpcBootErr.message || "Forbidden.", code: "FORBIDDEN" },
          { status: 403, headers: NO_CACHE_HEADERS }
        );
      }
      if (isBootstrap) {
        return NextResponse.json(
          { error: rpcBootErr?.message || "Failed to bootstrap assignment drawer." },
          { status: 500, headers: NO_CACHE_HEADERS }
        );
      }
    }

    // ⚡ Single-roundtrip RPC fast-path for Phase 4 ("candidates" - triggered strictly on Operator dropdown open)
    if (isCandidatesOnly) {
      const candSearch = req.nextUrl.searchParams.get("q")?.trim() || null;
      const rawCandLimit = Number(req.nextUrl.searchParams.get("limit"));
      const candLimit =
        Number.isFinite(rawCandLimit) && rawCandLimit > 0
          ? Math.min(500, Math.floor(rawCandLimit))
          : null;
      const rawCandOffset = Number(req.nextUrl.searchParams.get("offset"));
      const candOffset =
        Number.isFinite(rawCandOffset) && rawCandOffset >= 0 ? Math.floor(rawCandOffset) : 0;

      const { data: rpcCand, error: rpcCandErr } = await supabase.rpc(
        "get_machine_assign_candidates",
        {
          p_actor_id: user.id,
          p_machine_id: isValidUuid(id) ? id : null,
          p_assignment_date: assignmentDate,
          p_skip_operators: skipOperators,
          p_search: candSearch,
          p_limit: candLimit,
          p_offset: candOffset,
        }
      );

      if (!rpcCandErr && rpcCand && typeof rpcCand === "object") {
        if (rpcCand.success === false) {
          const status = rpcCand.code === "MACHINE_NOT_FOUND" ? 404 : 400;
          return NextResponse.json(
            {
              error: rpcCand.error || "Failed to load candidate operators.",
              code: rpcCand.code,
              window: getAssignmentDateWindow(),
            },
            { status, headers: NO_CACHE_HEADERS }
          );
        }

        return NextResponse.json(
          {
            success: true,
            scope: "candidates",
            assignment_date: rpcCand.assignment_date || assignmentDate,
            window: getAssignmentDateWindow(),
            ...(rpcCand.operators !== null && rpcCand.operators !== undefined
              ? { operators: rpcCand.operators }
              : {}),
            ...(typeof rpcCand.total_count === "number"
              ? { totalCount: rpcCand.total_count }
              : {}),
            ...(typeof rpcCand.has_more === "boolean"
              ? { hasMore: rpcCand.has_more }
              : {}),
            other_assignments: Array.isArray(rpcCand.other_assignments) ? rpcCand.other_assignments : [],
            client_assignments: Array.isArray(rpcCand.client_assignments) ? rpcCand.client_assignments : [],
          },
          { status: 200, headers: NO_CACHE_HEADERS }
        );
      }

      if (rpcCandErr?.code === "42501") {
        return NextResponse.json(
          { error: rpcCandErr.message || "Forbidden.", code: "FORBIDDEN" },
          { status: 403, headers: NO_CACHE_HEADERS }
        );
      }

      // Fallback path when RPC is not yet present
      await requireMachineRecordAccess(user, id);
      const [candidateOperators, otherAssignments, clientAssignmentsRes] = await Promise.all([
        skipOperators ? Promise.resolve(undefined) : getActiveOperatorCandidatesForUser(user.id, user.role),
        getActiveOperatorMachineAssignments(assignmentDate, user.id, user.role),
        supabase
          .from("client_operator_assignments")
          .select(`
            operator_id,
            client_id,
            shift_code,
            operator:users!client_operator_assignments_operator_id_fkey(id, full_name),
            client:clients!client_operator_assignments_client_id_fkey(id, company_name)
          `)
          .eq("is_active", true),
      ]);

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
          scope: "candidates",
          assignment_date: assignmentDate,
          window: getAssignmentDateWindow(),
          ...(candidateOperators !== undefined ? { operators: candidateOperators } : {}),
          other_assignments: otherAssignments || [],
          client_assignments: clientAssignments,
        },
        { status: 200, headers: NO_CACHE_HEADERS }
      );
    }

    await requireMachineRecordAccess(user, id);

    // ⚡ Fast head-only fleet count (~0.5ms) without transferring machine rows
    const machineCountPromise = includeMachineCount
      ? (async () => {
          let cq = supabase
            .from("machines")
            .select("id", { count: "exact", head: true })
            .not("status", "in", '("decommissioned","scrapped")');
          if (user.role === "supervisor") {
            const { data: csRows } = await supabase
              .from("client_supervisors")
              .select("client_id")
              .eq("supervisor_id", user.id);
            const supervisedClientIds = (csRows || []).map((cs: any) => cs.client_id).filter(Boolean);
            cq =
              supervisedClientIds.length > 0
                ? cq.or(
                    `client_id.in.(${supervisedClientIds.join(",")}),supervisor_ids.cs.{${user.id}},current_supervisor_id.eq.${user.id}`
                  )
                : cq.or(`supervisor_ids.cs.{${user.id}},current_supervisor_id.eq.${user.id}`);
          }
          const { count } = await cq;
          return typeof count === "number" ? count : undefined;
        })()
      : Promise.resolve(undefined);

    // ⚡ Execute in parallel: Machine metadata, Active Machine Assignments, and only requested pools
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

    const clientAssignmentsPromise = isRosterOnly
      ? Promise.resolve(null)
      : supabase
          .from("client_operator_assignments")
          .select(`
            operator_id,
            client_id,
            shift_code,
            operator:users!client_operator_assignments_operator_id_fkey(id, full_name),
            client:clients!client_operator_assignments_client_id_fkey(id, company_name)
          `)
          .eq("is_active", true);

    const queryClientId = req.nextUrl.searchParams.get("client_id");
    const preClientId = isValidUuid(queryClientId) ? queryClientId : null;
    const preShiftCodesPromise =
      preClientId && !skipShifts
        ? supabase
            .from("client_shift_codes")
            .select("id, client_id, code, name, start_time, end_time, scheduled_minutes, normal_minutes, crosses_midnight, display_order, is_active")
            .eq("client_id", preClientId)
            .eq("is_active", true)
            .order("display_order", { ascending: true })
            .order("code", { ascending: true })
        : Promise.resolve({ data: null });

    const [machineRes, assignmentsRes, candidateOperators, otherAssignments, assignableMachines, clientAssignmentsRes, machineCount, preShiftRes] = await Promise.all([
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
            id, full_name, employee_id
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
      skipOperators ? Promise.resolve(undefined) : getActiveOperatorCandidatesForUser(user.id, user.role),
      isRosterOnly ? Promise.resolve(undefined) : getActiveOperatorMachineAssignments(assignmentDate, user.id, user.role),
      machinesPromise,
      clientAssignmentsPromise,
      machineCountPromise,
      preShiftCodesPromise,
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
    const effectiveClientId = machine.client_id || preClientId;

    let clientShifts: any[] = [];

    // Only load shifts if client operates under fixed shifts model (unless client cache skipped it)
    if (!isVariableClient && effectiveClientId && !skipShifts) {
      const shifts =
        preClientId === effectiveClientId && preShiftRes.data
          ? preShiftRes.data
          : (
              await supabase
                .from("client_shift_codes")
                .select("id, client_id, code, name, start_time, end_time, scheduled_minutes, normal_minutes, crosses_midnight, display_order, is_active")
                .eq("client_id", effectiveClientId)
                .eq("is_active", true)
                .order("display_order", { ascending: true })
                .order("code", { ascending: true })
            ).data;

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

    const clientAssignments = clientAssignmentsRes
      ? (clientAssignmentsRes.data || []).map((row: any) => {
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
        })
      : undefined;

    return NextResponse.json(
      {
        success: true,
        scope: scopeParam,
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
        ...(machineCount !== undefined ? { machine_count: machineCount } : {}),
        ...(candidateOperators !== undefined ? { operators: candidateOperators } : {}),
        ...(assignableMachines !== undefined ? { machines: assignableMachines } : {}),
        ...(otherAssignments !== undefined ? { other_assignments: otherAssignments } : {}),
        ...(clientAssignments !== undefined ? { client_assignments: clientAssignments } : {}),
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

    // Cache tags (machines, machinesList, machinesKpis, machinesMeta, machineDetail, operations, etc.)
    // are invalidated atomically inside `updateMachinePersonnelWithCaller`.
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
