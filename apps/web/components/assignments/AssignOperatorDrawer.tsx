"use client";

import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { motion, AnimatePresence, useReducedMotion } from "framer-motion";
import {
  AlertCircle,
  AlertTriangle,
  Plus,
  Truck,
  CheckCircle2,
  Wrench,
  X,
  Info,
} from "lucide-react";
import { Drawer } from "@/components/ui/Drawer";
import { AssignmentSelectionSummary, type SelectedAssignmentSummaryItem } from "./AssignmentSelectionSummary";
import { AssignmentShiftPicker } from "./AssignmentShiftPicker";
import { AssignmentActions } from "./AssignmentActions";
import { ConfirmationDialog } from "@/components/ui/ConfirmationDialog";
import { MachineSelect } from "@/components/ui/MachineSelect";
import { UserSelect } from "@/components/ui/UserSelect";
import { CustomDatePicker } from "@/components/ui/CustomDatePicker";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import type { MachineWithEngineer } from "@/lib/types/database";
import type { UserRole, ClientShiftCode, ActiveOperatorOtherAssignment } from "@reachinternational/types";
import {
  formatTo12Hour,
  shiftToMinuteRanges,
  doRangesOverlap,
  getUserInitials,
  formatEmployeeId,
  getAssignmentDateKind,
  resolveAssignmentDate,
  getISTDateString,
  ASSIGNMENT_DATE_WINDOW_PAST_DAYS,
  ASSIGNMENT_DATE_WINDOW_FUTURE_DAYS,
  findOperatorOtherClientConflicts,
  formatOperatorClientConflictMessage,
  type OperatorOtherClientConflict,
  type OperatorClientAssignmentRef,
} from "@reachinternational/utils";
import {
  updateMachinePersonnelAction,
  getMachinePersonnelFreshAction,
} from "@/app/actions/machines";
import { activateMachineAction } from "@/app/actions/operators";
import { broadcastAssignmentChanged } from "@/lib/supabase/realtime-roster";
import {
  getCachedClientShifts,
  setCachedClientShifts,
} from "@/lib/cache/client-shifts-cache";

/** Normalize any time string (12h e.g. "06:00 AM", 24h "06:00:00", or "Flexible") into 24h SQL format. */
export function to24HourTimeString(timeStr?: string | null, fallback = "08:00:00"): string {
  if (!timeStr) return fallback;
  const trimmed = timeStr.trim();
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

export interface OperatorRosterItem {
  operatorId: string;
  operatorName: string;
  employeeId?: string | null;
  phone?: string | null;
  email?: string | null;
  shiftCode: string;
  shiftName?: string | null;
  shiftStartTime?: string | null;
  shiftEndTime?: string | null;
  notes?: string | null;
  /** Epoch-safe identity of the underlying assignment range covering the selected date */
  assignmentId?: string | null;
  validFrom?: string | null;
  validTo?: string | null;
}

export interface AssignPersonnelSuccessResult {
  machineId?: string;
  /** Date the roster was actually saved for (YYYY-MM-DD, IST). */
  assignmentDate?: string;
  operators?: Array<{
    id: string;
    full_name: string;
    employee_id?: string | null;
    phone?: string | null;
    email?: string | null;
    shift_time?: string | null;
    shift_code?: string | null;
    shift_name?: string | null;
    shift_start_time?: string | null;
    shift_end_time?: string | null;
    role?: string;
    [key: string]: any;
  }>;
  res?: any;
}

export interface AssignOperatorDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  machine?: MachineWithEngineer | any | null;
  machineId?: string;
  machines?: any[];
  /** When true, Equipment dropdown remains scoped to caller-provided `machines` prop (e.g. client-detail view). */
  lockMachinesToProp?: boolean;
  initialMachineId?: string;
  operators?: any[];
  userRole?: UserRole | string;
  userId?: string;
  /** When false the drawer is locked to TODAY and renders no date control. */
  allowDateSelection?: boolean;
  /**
   * Preferred assignment date when the drawer opens (YYYY-MM-DD, IST).
   * Clamped into the canonical window [today - 7 .. today + 1]; defaults to today.
   */
  initialAssignmentDate?: string | null;
  onSuccess?: (result?: AssignPersonnelSuccessResult) => void;
  onMachineUpdated?: (updated: Partial<MachineWithEngineer>) => void;
}

/**
 * Canonical AssignOperatorDrawer — directly reuses the shared `Drawer` primitive
 * (Bottom Sheet on mobile <= 639px, Right Slide-Over on tablet/desktop >= 640px)
 * with flat non-blur scrim, single scroll body, pinned header, and sticky footer.
 */
export function AssignOperatorDrawer({
  isOpen,
  onClose,
  machine,
  machineId: propMachineId,
  machines = [],
  lockMachinesToProp = false,
  initialMachineId,
  operators = [],
  userRole = "admin",
  userId,
  allowDateSelection = true,
  initialAssignmentDate,
  onSuccess,
  onMachineUpdated,
}: AssignOperatorDrawerProps) {
  const { toast } = useToast();
  const shouldReduceMotion = useReducedMotion();
  const isSupervisorRole = userRole === "supervisor";
  const effectiveSeedMachineId = machine?.id || propMachineId || initialMachineId || "";

  const filterMachinesForCaller = useCallback(
    (list: any[]) => {
      const cleaned = (list || []).filter(
        (m: any) => m?.id && m.status !== "decommissioned" && m.status !== "scrapped"
      );
      if (!isSupervisorRole || !userId) return cleaned;
      return cleaned.filter((m: any) => {
        const hasExplicitSupMeta =
          m.current_supervisor_id !== undefined || Array.isArray(m.supervisor_ids);
        if (!hasExplicitSupMeta) return true;
        if (m.current_supervisor_id === userId) return true;
        if (Array.isArray(m.supervisor_ids) && m.supervisor_ids.includes(userId)) return true;
        return Boolean(m._supervisorAuthorized);
      });
    },
    [isSupervisorRole, userId]
  );

  // Pools
  const [lazyOperators, setLazyOperators] = useState<any[]>(() => operators || []);
  const [availableMachines, setAvailableMachines] = useState<any[]>(() =>
    filterMachinesForCaller(machines || [])
  );
  const [otherAssignments, setOtherAssignments] = useState<ActiveOperatorOtherAssignment[]>([]);
  const [clientAssignments, setClientAssignments] = useState<OperatorClientAssignmentRef[]>([]);
  const [unassignOtherClientsConfirmed, setUnassignOtherClientsConfirmed] = useState(false);
  const [pendingCandidateConflict, setPendingCandidateConflict] = useState<{
    conflict: OperatorOtherClientConflict;
    operator: any;
    effectiveShiftCode: string;
  } | null>(null);
  const [pendingSaveConflict, setPendingSaveConflict] = useState<{
    message: string;
    existingClientName: string;
  } | null>(null);
  const [isLoadingMachinePersonnel, setIsLoadingMachinePersonnel] = useState(false);
  const [isLoadingMachinesPool, setIsLoadingMachinesPool] = useState(false);
  const [isLoadingCandidates, setIsLoadingCandidates] = useState(false);
  const [fleetMachineCount, setFleetMachineCount] = useState<number | null>(() =>
    lockMachinesToProp && machines?.length ? machines.length : null
  );
  const [isActivatingMachine, setIsActivatingMachine] = useState(false);
  const [addCandidateError, setAddCandidateError] = useState<string | null>(null);
  const [hasLoadedServerOperators, setHasLoadedServerOperators] = useState(false);

  const fleetMachineCountRef = useRef<number | null>(fleetMachineCount);
  useEffect(() => {
    fleetMachineCountRef.current = fleetMachineCount;
  }, [fleetMachineCount]);
  const cachedOperatorsRef = useRef<any[]>(operators && operators.length > 0 ? operators : []);

  // Transition & cancellation refs
  const prevIsOpenRef = useRef(false);
  const userExplicitlySelectedMachineRef = useRef(false);
  const hasLoadedServerOperatorsRef = useRef(false);
  const hasHydratedAssignableMachinesRef = useRef(Boolean(lockMachinesToProp));
  const savingRef = useRef(false);
  const rosterCacheRef = useRef<Map<string, any>>(new Map());
  const rosterInFlightRef = useRef<Map<string, Promise<any>>>(new Map());
  const candidatesCacheRef = useRef<
    Map<
      string,
      {
        operators: any[];
        otherAssignments: ActiveOperatorOtherAssignment[];
        clientAssignments: OperatorClientAssignmentRef[];
      }
    >
  >(new Map());
  const candidatesInFlightRef = useRef<Map<string, Promise<void>>>(new Map());
  const machinesInFlightRef = useRef<Promise<void> | null>(null);
  const summaryInFlightRef = useRef<Promise<any> | null>(null);

  // Active Machine ID
  const [selectedMachineId, setSelectedMachineId] = useState<string>(() => {
    const initialList = filterMachinesForCaller(machines || []);
    return effectiveSeedMachineId || (initialList.length > 0 ? initialList[0]?.id : "") || "";
  });

  // Current active machine entity
  const currentMachine = useMemo(() => {
    if (!selectedMachineId) return machine || null;
    const found = availableMachines.find((m: any) => m.id === selectedMachineId);
    if (found) return found;
    if (machine?.id === selectedMachineId) return machine;
    return null;
  }, [selectedMachineId, availableMachines, machine]);

  // Machine operational state check
  const machineRestriction = useMemo(() => {
    if (!currentMachine) return null;
    const code = currentMachine.machine_id || currentMachine.machine_code || "This machine";
    if (currentMachine.status === "decommissioned" || currentMachine.status === "scrapped") {
      return {
        kind: "decommissioned" as const,
        code: "MACHINE_DECOMMISSIONED",
        label: "Decommissioned",
        canQuickActivate: false,
        title: `Machinery ${code} is Decommissioned`,
        message: `Cannot assign operators: ${code} has been permanently decommissioned.`,
        tone: "rose" as const,
      };
    }
    if (currentMachine.status === "inactive") {
      return {
        kind: "inactive" as const,
        code: "MACHINE_INACTIVE",
        label: "Inactive",
        canQuickActivate: false,
        title: `Machinery ${code} is Inactive`,
        message: `Cannot assign operators while ${code} is marked Inactive. Reactivate it from Machinery Management first.`,
        tone: "rose" as const,
      };
    }
    if (currentMachine.health_status === "breakdown") {
      return {
        kind: "breakdown" as const,
        code: "MACHINE_BREAKDOWN",
        label: "Breakdown",
        canQuickActivate: true,
        title: `Machinery ${code} is in Breakdown`,
        message: `Operators cannot be assigned while ${code} is logged under Breakdown. Mark it Active first before assigning operators.`,
        tone: "rose" as const,
      };
    }
    if (
      currentMachine.health_status === "under_maintenance" ||
      currentMachine.status === "under_maintenance"
    ) {
      return {
        kind: "under_maintenance" as const,
        code: "MACHINE_UNDER_MAINTENANCE",
        label: "Under Maintenance",
        canQuickActivate: true,
        title: `Machinery ${code} is Under Maintenance`,
        message: `Operators cannot be assigned while ${code} is undergoing scheduled maintenance. Complete maintenance and mark it Active first.`,
        tone: "amber" as const,
      };
    }
    if (currentMachine.health_status === "spare") {
      return {
        kind: "spare" as const,
        code: "MACHINE_SPARE",
        label: "Spare",
        canQuickActivate: true,
        title: `Machinery ${code} is Marked as Spare`,
        message: `Operators cannot be assigned while ${code} is on Spare standby. Switch status to Active before assigning an operator.`,
        tone: "cyan" as const,
      };
    }
    return null;
  }, [currentMachine]);

  // Client resolution for active machine
  const clientId = currentMachine?.client_id || currentMachine?.client?.id;
  const clientIdRef = useRef(clientId);
  useEffect(() => {
    clientIdRef.current = clientId;
  }, [clientId]);
  const clientName = currentMachine?.client?.company_name || currentMachine?.client_name || null;
  const [clientShiftType, setClientShiftType] = useState<"fixed" | "variable">(() => {
    return (
      (currentMachine?.client?.shift_type as "fixed" | "variable") ||
      (currentMachine?.client_shift_type as "fixed" | "variable") ||
      "fixed"
    );
  });
  const isVariableClient = clientShiftType === "variable";

  const [clientShifts, setClientShifts] = useState<ClientShiftCode[]>(() => {
    if (clientId) {
      const cached = getCachedClientShifts(clientId);
      if (cached && cached.length > 0) return cached;
    }
    return [];
  });

  const hasConfiguredShifts = !isVariableClient && Boolean(clientId) && clientShifts.length > 0;

  useEffect(() => {
    const st =
      (currentMachine?.client?.shift_type as "fixed" | "variable") ||
      (currentMachine?.client_shift_type as "fixed" | "variable") ||
      "fixed";
    setClientShiftType(st);

    if (st === "variable" || !clientId) {
      setClientShifts([]);
      return;
    }

    const cached = getCachedClientShifts(clientId);
    if (cached && cached.length > 0) {
      setClientShifts(cached);
    } else {
      setClientShifts([]);
    }
  }, [clientId, currentMachine]);

  // Roster state
  const [roster, setRoster] = useState<OperatorRosterItem[]>([]);
  const [initialSnapshot, setInitialSnapshot] = useState<{ roster: OperatorRosterItem[] }>({
    roster: [],
  });

  // Add-operator panel state
  const [isAddingToShift, setIsAddingToShift] = useState(false);
  const [selectedCandidateId, setSelectedCandidateId] = useState<string>("");
  const [selectedShiftCode, setSelectedShiftCode] = useState<string>("S1");
  const [isSaving, setIsSaving] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Date-based assignment target (today - 7 days .. today + 1 day, IST)
  const [assignmentDate, setAssignmentDate] = useState<string>(() =>
    resolveAssignmentDate(initialAssignmentDate)
  );
  const todayIst = useMemo(() => getISTDateString(), []);
  const isTodayAssignment = assignmentDate === todayIst;
  const dateKind = useMemo(
    () => getAssignmentDateKind(assignmentDate, todayIst),
    [assignmentDate, todayIst]
  );
  const isPastAssignment = dateKind === "past";
  const isTomorrowPlan = dateKind === "tomorrow";

  const clampedSeedDate = useMemo(() => {
    const raw = String(initialAssignmentDate || "").trim().split("T")[0];
    if (!allowDateSelection || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
    const applied = resolveAssignmentDate(raw);
    return applied === raw ? null : { viewed: raw, applied };
  }, [allowDateSelection, initialAssignmentDate]);

  // Auto-align selectedShiftCode to first valid open shift code
  useEffect(() => {
    if (isVariableClient || !clientShifts || clientShifts.length === 0) return;
    const takenCodes = new Set(
      roster.map((r) => (r.shiftCode || "").trim().toUpperCase()).filter(Boolean)
    );
    const isCurrentValid = clientShifts.some(
      (s) =>
        s.code.trim().toUpperCase() === selectedShiftCode.trim().toUpperCase() &&
        !takenCodes.has(s.code.trim().toUpperCase())
    );
    if (!isCurrentValid) {
      const firstAvailable =
        clientShifts.find((s) => !takenCodes.has(s.code.trim().toUpperCase())) || clientShifts[0];
      if (firstAvailable) {
        setSelectedShiftCode(firstAvailable.code);
      }
    }
  }, [clientShifts, roster, selectedShiftCode, isVariableClient]);

  // Sync incoming props when server pool hasn't loaded yet
  useEffect(() => {
    if (operators && operators.length > 0 && !hasLoadedServerOperatorsRef.current) {
      setLazyOperators(operators);
    }
  }, [operators]);

  useEffect(() => {
    if (machines && machines.length > 0 && !hasHydratedAssignableMachinesRef.current) {
      setAvailableMachines(filterMachinesForCaller(machines));
    }
  }, [machines, filterMachinesForCaller]);

  // Reset state ONLY when drawer transitions closed -> open (or closes)
  useEffect(() => {
    if (isOpen && !prevIsOpenRef.current) {
      userExplicitlySelectedMachineRef.current = false;
      hasLoadedServerOperatorsRef.current = Boolean(operators && operators.length > 0);
      hasHydratedAssignableMachinesRef.current = Boolean(lockMachinesToProp);
      setHasLoadedServerOperators(Boolean(operators && operators.length > 0));
      setAddCandidateError(null);
      setSubmitError(null);
      setIsAddingToShift(false);
      setSelectedCandidateId("");
      setUnassignOtherClientsConfirmed(false);
      setPendingCandidateConflict(null);
      setPendingSaveConflict(null);
      cachedOperatorsRef.current = operators && operators.length > 0 ? operators : [];
      setAssignmentDate(resolveAssignmentDate(initialAssignmentDate));
      const initialList = filterMachinesForCaller(machines || []);
      const targetId =
        effectiveSeedMachineId || (initialList.length > 0 ? initialList[0]?.id : "") || "";
      if (targetId) setSelectedMachineId(targetId);
      if (lockMachinesToProp) {
        fleetMachineCountRef.current = initialList.length;
        setFleetMachineCount(initialList.length);
      } else {
        fleetMachineCountRef.current = null;
        setFleetMachineCount(null);
      }
    }
    if (!isOpen) {
      userExplicitlySelectedMachineRef.current = false;
      hasLoadedServerOperatorsRef.current = false;
      hasHydratedAssignableMachinesRef.current = Boolean(lockMachinesToProp);
      cachedOperatorsRef.current = [];
      setHasLoadedServerOperators(false);
      setIsLoadingMachinesPool(false);
      setIsLoadingCandidates(false);
      setPendingCandidateConflict(null);
      setPendingSaveConflict(null);
      rosterCacheRef.current.clear();
      rosterInFlightRef.current.clear();
      candidatesCacheRef.current.clear();
      candidatesInFlightRef.current.clear();
      machinesInFlightRef.current = null;
      summaryInFlightRef.current = null;
    }
    prevIsOpenRef.current = isOpen;
  }, [isOpen, effectiveSeedMachineId, initialAssignmentDate, filterMachinesForCaller, machines, operators, lockMachinesToProp]);

  const applyRosterResponse = useCallback(
    (data: any) => {
      if (!data?.success) return;

      if (typeof data.machine_count === "number") {
        fleetMachineCountRef.current = data.machine_count;
        setFleetMachineCount(data.machine_count);
      }

      if (Array.isArray(data.machines)) {
        hasHydratedAssignableMachinesRef.current = true;
        const tagged = data.machines.map((m: any) => ({ ...m, _supervisorAuthorized: true }));
        setAvailableMachines(filterMachinesForCaller(tagged));
      } else if (data.machine?.id) {
        setAvailableMachines((prev) => {
          const exists = prev.some((m) => m.id === data.machine.id);
          const enriched = {
            ...data.machine,
            client_name: data.machine?.client?.company_name || null,
            _supervisorAuthorized: true,
          };
          if (!exists) return filterMachinesForCaller([...prev, enriched]);
          return prev.map((m) =>
            m.id === data.machine.id
              ? {
                  ...m,
                  ...enriched,
                  client_name: data.machine?.client?.company_name || m.client_name || null,
                }
              : m
          );
        });
      }

      const resolvedSt =
        (data.client_shift_type as "fixed" | "variable") ||
        (data.is_variable_client ? "variable" : "fixed");
      setClientShiftType(resolvedSt);

      const usedCodes = new Set<string>();
      const loadedRoster: OperatorRosterItem[] = (data.roster || []).map(
        (r: any, idx: number) => {
          if (resolvedSt === "variable") {
            return {
              ...r,
              shiftCode: "",
              shiftName: null,
              shiftStartTime: null,
              shiftEndTime: null,
            };
          }
          let code = String(r.internalShiftCode || r.shiftCode || "").trim();
          if (!code || usedCodes.has(code.toUpperCase())) {
            code = ["S1", "S2", "S3"].find((c) => !usedCodes.has(c)) || `S${idx + 1}`;
          }
          usedCodes.add(code.toUpperCase());
          return {
            ...r,
            shiftCode: code,
          };
        }
      );

      setRoster(loadedRoster);
      setInitialSnapshot({ roster: loadedRoster });

      const effectiveCId = data.machine?.client_id || clientIdRef.current;
      if (resolvedSt === "variable") {
        setClientShifts([]);
      } else if (Array.isArray(data.client_shifts) && data.client_shifts.length > 0) {
        setClientShifts(data.client_shifts);
        if (effectiveCId) {
          setCachedClientShifts(effectiveCId, data.client_shifts);
        }
      } else if (effectiveCId) {
        const cached = getCachedClientShifts(effectiveCId);
        setClientShifts(cached && cached.length > 0 ? cached : []);
      } else {
        setClientShifts([]);
      }

      if (Array.isArray(data.operators)) {
        hasLoadedServerOperatorsRef.current = true;
        cachedOperatorsRef.current = data.operators;
        setHasLoadedServerOperators(true);
        setLazyOperators(data.operators);
      }
      if (Array.isArray(data.other_assignments)) {
        setOtherAssignments(data.other_assignments);
      }
      if (Array.isArray(data.client_assignments)) {
        setClientAssignments(data.client_assignments);
      }
      setUnassignOtherClientsConfirmed(false);
      setPendingCandidateConflict(null);
      setPendingSaveConflict(null);

      const takenCodes = new Set(
        loadedRoster.map((r) => (r.shiftCode || "").trim().toUpperCase())
      );
      const effectiveShifts =
        data.client_shifts?.length > 0
          ? data.client_shifts
          : effectiveCId
            ? getCachedClientShifts(effectiveCId) || []
            : [];
      const availableShift = effectiveShifts.find(
        (s: any) => !takenCodes.has((s.code || "").trim().toUpperCase())
      );
      if (availableShift) {
        setSelectedShiftCode(availableShift.code);
      }
    },
    [filterMachinesForCaller]
  );

  // Lazy Phase 2: Load assignable equipment pool ONLY when Equipment dropdown opens
  const loadAssignableMachinesPool = useCallback(async () => {
    if (lockMachinesToProp || hasHydratedAssignableMachinesRef.current) return;
    if (machinesInFlightRef.current) {
      await machinesInFlightRef.current;
      return;
    }

    setIsLoadingMachinesPool(true);
    const reqPromise = fetch("/api/machines/assignable", { cache: "no-store" })
      .then(async (res) => {
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}`);
        return json;
      })
      .then((json) => {
        if (!json?.success || !Array.isArray(json.machines)) return;
        hasHydratedAssignableMachinesRef.current = true;
        const tagged = json.machines.map((m: any) => ({ ...m, _supervisorAuthorized: true }));
        const filtered = filterMachinesForCaller(tagged);
        setAvailableMachines(filtered);
        setFleetMachineCount(typeof json.totalCount === "number" ? json.totalCount : filtered.length);
        if (!userExplicitlySelectedMachineRef.current) {
          setSelectedMachineId((prev) =>
            prev && filtered.some((m) => m.id === prev) ? prev : filtered[0]?.id || ""
          );
        }
      })
      .catch((err) => {
        setSubmitError(err?.message || "Failed to load equipment list.");
      })
      .finally(() => {
        machinesInFlightRef.current = null;
        setIsLoadingMachinesPool(false);
      });

    machinesInFlightRef.current = reqPromise;
    await reqPromise;
  }, [lockMachinesToProp, filterMachinesForCaller]);

  // Lazy Phase 3: Load active operators & date-scoped fleet conflict data ONLY when "+ Assign Operator" opens
  const loadCandidatesForDate = useCallback(
    async (targetDate: string, machineIdOverride?: string) => {
      const mId = machineIdOverride || selectedMachineId;
      if (!mId) return;

      const cached = candidatesCacheRef.current.get(targetDate);
      if (cached) {
        hasLoadedServerOperatorsRef.current = true;
        setHasLoadedServerOperators(true);
        setLazyOperators(cached.operators);
        setOtherAssignments(cached.otherAssignments);
        setClientAssignments(cached.clientAssignments);
        return;
      }

      const existingFlight = candidatesInFlightRef.current.get(targetDate);
      if (existingFlight) {
        await existingFlight;
        return;
      }

      const shouldSkipOperators = hasLoadedServerOperatorsRef.current && cachedOperatorsRef.current.length > 0;
      const candParams = new URLSearchParams();
      candParams.set("scope", "candidates");
      candParams.set("date", targetDate);
      if (shouldSkipOperators) {
        candParams.set("skip_operators", "1");
      }

      setIsLoadingCandidates(true);
      const flight = fetch(
        `/api/machines/${mId}/operators?${candParams.toString()}`,
        { cache: "no-store" }
      )
        .then(async (res) => {
          const json = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}`);
          return json;
        })
        .then((data) => {
          if (!data?.success) return;
          const resolvedOperators = Array.isArray(data.operators)
            ? data.operators
            : cachedOperatorsRef.current;
          if (Array.isArray(data.operators)) {
            cachedOperatorsRef.current = data.operators;
          }
          const payload = {
            operators: resolvedOperators,
            otherAssignments: Array.isArray(data.other_assignments) ? data.other_assignments : [],
            clientAssignments: Array.isArray(data.client_assignments) ? data.client_assignments : [],
          };
          candidatesCacheRef.current.set(targetDate, payload);
          hasLoadedServerOperatorsRef.current = true;
          setHasLoadedServerOperators(true);
          setLazyOperators(payload.operators);
          setOtherAssignments(payload.otherAssignments);
          setClientAssignments(payload.clientAssignments);
        })
        .catch((err) => {
          setAddCandidateError(err?.message || "Failed to load eligible active operators.");
        })
        .finally(() => {
          candidatesInFlightRef.current.delete(targetDate);
          setIsLoadingCandidates(false);
        });

      candidatesInFlightRef.current.set(targetDate, flight);
      await flight;
    },
    [selectedMachineId]
  );

  // Lazy Phase 1 Bootstrap (only if drawer opened with zero initial machines / no selectedMachineId):
  // Single roundtrip via /api/machines/bootstrap/operators?scope=roster&include_machine_count=1
  // seeds rosterCacheRef BEFORE setting selectedMachineId -> 1 HTTP call total (StrictMode-safe)!
  useEffect(() => {
    if (!isOpen || selectedMachineId || availableMachines.length > 0 || lockMachinesToProp) return;

    let mounted = true;
    const bootDate = assignmentDate;
    const bootParams = new URLSearchParams({
      scope: "roster",
      include_machine_count: "1",
    });
    if (bootDate) bootParams.set("date", bootDate);

    setIsLoadingMachinePersonnel(true);
    let req = summaryInFlightRef.current;
    if (!req) {
      req = fetch(`/api/machines/bootstrap/operators?${bootParams.toString()}`, {
        cache: "no-store",
      })
        .then(async (res) => {
          const json = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}`);
          return json;
        })
        .finally(() => {
          summaryInFlightRef.current = null;
        });
      summaryInFlightRef.current = req;
    }

    req
      .then((json) => {
        if (!mounted || !json?.success) return;
        if (json.machine?.id) {
          const cacheKey = `${json.machine.id}:${bootDate}`;
          rosterCacheRef.current.set(cacheKey, json);
          applyRosterResponse(json);
          if (!userExplicitlySelectedMachineRef.current) {
            setSelectedMachineId(json.machine.id);
          }
        } else {
          fleetMachineCountRef.current = typeof json.machine_count === "number" ? json.machine_count : 0;
          setFleetMachineCount(fleetMachineCountRef.current);
          setRoster([]);
        }
      })
      .catch((err) => {
        if (mounted) setSubmitError(err?.message || "Failed to load equipment.");
      })
      .finally(() => {
        if (mounted) setIsLoadingMachinePersonnel(false);
      });

    return () => {
      mounted = false;
    };
  }, [isOpen, selectedMachineId, availableMachines.length, lockMachinesToProp, assignmentDate, applyRosterResponse]);

  // Lazy Phase 1: Fetch ONLY single-machine date-scoped roster (deduplicated & cached per open session)
  useEffect(() => {
    if (!isOpen || !selectedMachineId) {
      setRoster([]);
      if (!summaryInFlightRef.current) {
        setIsLoadingMachinePersonnel(false);
      }
      return;
    }

    let mounted = true;
    setIsAddingToShift(false);
    setSelectedCandidateId("");
    setAddCandidateError(null);
    setSubmitError(null);

    const cacheKey = `${selectedMachineId}:${assignmentDate}`;
    const cachedRoster = rosterCacheRef.current.get(cacheKey);
    if (cachedRoster) {
      applyRosterResponse(cachedRoster);
      setIsLoadingMachinePersonnel(false);
      return;
    }

    setIsLoadingMachinePersonnel(true);

    const activeClientId = clientIdRef.current;
    const params = new URLSearchParams();
    params.set("scope", "roster");
    if (activeClientId) params.set("client_id", activeClientId);
    if (assignmentDate) params.set("date", assignmentDate);
    if (!lockMachinesToProp && fleetMachineCountRef.current === null) {
      params.set("include_machine_count", "1");
    }
    if (activeClientId) {
      const cachedShifts = getCachedClientShifts(activeClientId);
      if (cachedShifts && cachedShifts.length > 0) {
        params.set("skip_shifts", "1");
      }
    }
    const query = params.toString();
    const targetUrl = `/api/machines/${selectedMachineId}/operators${query ? `?${query}` : ""}`;

    let requestPromise = rosterInFlightRef.current.get(cacheKey);
    if (!requestPromise) {
      requestPromise = fetch(targetUrl, { cache: "no-store" })
        .then(async (res) => {
          const json = await res.json().catch(() => ({}));
          if (!res.ok) {
            const err: any = new Error(json?.error || `HTTP ${res.status}`);
            err.status = res.status;
            err.code = json?.code;
            throw err;
          }
          return json;
        })
        .finally(() => {
          rosterInFlightRef.current.delete(cacheKey);
        });
      rosterInFlightRef.current.set(cacheKey, requestPromise);
    }

    requestPromise
      .then((data) => {
        if (!mounted || !data?.success) return;
        rosterCacheRef.current.set(cacheKey, data);
        applyRosterResponse(data);
      })
      .catch((err) => {
        if (err?.status === 401 || err?.status === 403 || err?.status === 404) {
          if (mounted) {
            setRoster([]);
            setSubmitError(err.message || "You do not have permission to access this equipment.");
          }
          return;
        }
        console.warn("[AssignOperatorDrawer] Roster route fallback:", err);

        getMachinePersonnelFreshAction(selectedMachineId)
          .then((res) => {
            if (!mounted) return;
            if (!res.success || !res.data) {
              setSubmitError(res.error || "Failed to load machine roster.");
              return;
            }
            const fresh = res.data;
            if (fresh.health_status || fresh.machine_status) {
              setAvailableMachines((prev) =>
                prev.map((m) =>
                  m.id === selectedMachineId
                    ? {
                        ...m,
                        health_status: fresh.health_status || m.health_status,
                        status: fresh.machine_status || m.status,
                      }
                    : m
                )
              );
            }

            const resolvedSt = (fresh.client_shift_type as "fixed" | "variable") || "fixed";
            setClientShiftType(resolvedSt);

            const usedFallbackCodes = new Set<string>();
            const loadedRoster: OperatorRosterItem[] = (fresh.operators || []).map(
              (o: any, idx: number) => {
                if (resolvedSt === "variable") {
                  return {
                    operatorId: o.id,
                    operatorName: o.full_name || "Operator",
                    employeeId: o.employee_id || null,
                    phone: o.phone || null,
                    email: o.email || null,
                    shiftCode: "",
                    shiftName: null,
                    shiftStartTime: null,
                    shiftEndTime: null,
                    notes: "Variable shift assignment",
                  };
                }
                let code = String(o.shift_code || o.shiftCode || "").trim();
                if (!code || usedFallbackCodes.has(code.toUpperCase())) {
                  code = ["S1", "S2", "S3"].find((c) => !usedFallbackCodes.has(c)) || `S${(idx % 3) + 1}`;
                }
                usedFallbackCodes.add(code.toUpperCase());
                return {
                  operatorId: o.id,
                  operatorName: o.full_name || "Operator",
                  employeeId: o.employee_id || null,
                  phone: o.phone || null,
                  email: o.email || null,
                  shiftCode: code,
                  shiftName: o.shift_name || null,
                  shiftStartTime: o.shift_start_time || null,
                  shiftEndTime: o.shift_end_time || null,
                  notes: "Assigned via operator drawer",
                };
              }
            );

            setRoster(loadedRoster);
            setInitialSnapshot({ roster: loadedRoster });

            if (resolvedSt !== "variable" && fresh.client_shifts && fresh.client_shifts.length > 0) {
              setClientShifts(fresh.client_shifts);
            } else {
              setClientShifts([]);
            }
          })
          .catch((fErr) => {
            console.error("[AssignOperatorDrawer] load machine error:", fErr);
            if (mounted) setSubmitError(fErr?.message || "Failed to load machine roster.");
          });
      })
      .finally(() => {
        if (mounted) setIsLoadingMachinePersonnel(false);
      });

    return () => {
      mounted = false;
    };
  }, [isOpen, selectedMachineId, assignmentDate, lockMachinesToProp, applyRosterResponse]);

  const handleEquipmentDropdownOpenChange = useCallback(
    (open: boolean) => {
      if (open) {
        void loadAssignableMachinesPool();
      }
    },
    [loadAssignableMachinesPool]
  );

  const handleOperatorDropdownOpenChange = useCallback(
    (open: boolean) => {
      if (open) {
        void loadCandidatesForDate(assignmentDate);
      }
    },
    [loadCandidatesForDate, assignmentDate]
  );

  // Map of taken shift codes on this machine
  const takenShiftCodes = useMemo(() => {
    return new Set(roster.map((r) => (r.shiftCode || "").trim().toUpperCase()).filter(Boolean));
  }, [roster]);

  const combinedClientRefs = useMemo<OperatorClientAssignmentRef[]>(() => {
    const refs: OperatorClientAssignmentRef[] = [];
    for (const oa of otherAssignments) {
      refs.push({
        operatorId: oa.operatorId,
        operatorName: oa.operatorName,
        clientId: oa.clientId ?? null,
        clientName: oa.clientName ?? null,
        machineId: oa.machineId,
        machineCode: oa.machineCode,
        shiftCode: oa.shiftCode ?? null,
        source: "machine",
      });
    }
    for (const ca of clientAssignments) {
      refs.push({
        ...ca,
        source: "client",
      });
    }
    return refs;
  }, [otherAssignments, clientAssignments]);

  // Eligible Candidate Operators (strictly role === "operator" && status === "active" + supervisor RBAC)
  const candidateUserSelectItems = useMemo(() => {
    const activeOperatorsOnly = lazyOperators.filter((o) => {
      if (!o?.id) return false;
      if (o.role && o.role !== "operator") return false;
      if (o.status && o.status !== "active") return false;
      if (!o.status && hasLoadedServerOperators) return false;
      if (isSupervisorRole && userId) {
        const hasMultiSupervisorAccess =
          Array.isArray((o as any).supervisor_ids) && (o as any).supervisor_ids.includes(userId);
        if (o.supervisor_id && o.supervisor_id !== userId && !hasMultiSupervisorAccess) return false;
      }
      return true;
    });

    return activeOperatorsOnly
      .map((o) => {
        const shiftsOnThisMachine = roster.filter((r) => r.operatorId === o.id).length;
        const other = otherAssignments.filter(
          (a) => a.operatorId === o.id && a.machineId !== selectedMachineId
        );
        const clientConflict = clientId
          ? findOperatorOtherClientConflicts({
              operatorIds: [o.id],
              targetClientId: clientId,
              activeAssignments: combinedClientRefs,
              excludeMachineIds: selectedMachineId ? [selectedMachineId] : [],
            })[0] || null
          : null;
        const sameClientOtherShifts = clientId
          ? other.filter((a) => !a.clientId || a.clientId === clientId).length
          : other.length;
        const shiftsOnOtherMachines = other.length;
        const totalSameClientShifts = shiftsOnThisMachine + sameClientOtherShifts;
        const isMaxTotal = totalSameClientShifts >= 3;
        const isMaxThisMachine = isVariableClient
          ? shiftsOnThisMachine >= 1
          : shiftsOnThisMachine >= 3;
        const isDisabled = isMaxTotal || isMaxThisMachine;

        const totalAssignedCount = shiftsOnThisMachine + shiftsOnOtherMachines;
        let badge: string | null = totalAssignedCount > 0 ? `${Math.min(totalAssignedCount, 3)}/3` : null;
        let badgeVariant: "default" | "info" | "warning" | "success" | "neutral" = "neutral";
        let badgeTitle: string | null = null;
        let disabledReason: string | null = null;

        if (isVariableClient && shiftsOnThisMachine >= 1) {
          disabledReason = "Already assigned to this machine";
          badgeTitle = "Already assigned to this machine";
          badgeVariant = "info";
        } else if (isMaxTotal) {
          badge = "3/3";
          badgeVariant = "warning";
          disabledReason = "Max 3 shifts (24h) reached";
          badgeTitle = "Max 3 shifts (24h) reached fleet-wide";
        } else if (clientConflict) {
          badgeVariant = "warning";
          badgeTitle = `Currently assigned to ${clientConflict.existingClientName}. Selecting will prompt to unassign older client.`;
        } else if (totalAssignedCount > 0) {
          badgeVariant = shiftsOnOtherMachines > 0 ? "warning" : "info";
          badgeTitle = `${totalAssignedCount}/3 active assignments`;
        }

        const myThisMachineShifts = roster.filter((r) => r.operatorId === o.id);
        const assignedShiftDescriptions: string[] = [
          ...myThisMachineShifts.map((r) => {
            if (!hasConfiguredShifts) return "Assigned (This M/C)";
            const code = (r.shiftCode || "").trim().toUpperCase();
            const shiftObj = clientShifts.find((s) => s.code.trim().toUpperCase() === code);
            const shiftName =
              r.shiftName || shiftObj?.name || (code ? `Shift ${r.shiftCode}` : "Assigned");
            return `${shiftName} (This M/C)`;
          }),
          ...other.map((a) => {
            const shiftName = a.shiftName || (a.shiftCode ? `Shift ${a.shiftCode}` : "Active Shift");
            const clientTag = a.clientName && a.clientId !== clientId ? ` · ${a.clientName}` : "";
            return a.machineCode ? `${shiftName} (${a.machineCode}${clientTag})` : shiftName;
          }),
        ];
        if (assignedShiftDescriptions.length === 0 && clientConflict) {
          assignedShiftDescriptions.push(`Client Roster (${clientConflict.existingClientName})`);
        }

        const subtitle =
          assignedShiftDescriptions.length > 0
            ? `Assigned: ${assignedShiftDescriptions.join(" • ")}`
            : "Available (No active shifts)";
        const assignedShift =
          assignedShiftDescriptions.length > 0 ? assignedShiftDescriptions.join(", ") : null;

        return {
          id: o.id,
          full_name: o.full_name || o.name || "Operator",
          name: o.full_name || o.name || "Operator",
          employee_id: o.employee_id || null,
          phone: o.phone || null,
          email: o.email || null,
          role: "operator",
          status: o.status || "active",
          subtitle,
          assigned_shift: assignedShift,
          badge,
          badgeVariant,
          badgeTitle,
          disabled: isDisabled,
          disabledReason,
        };
      })
      .sort((a, b) => {
        if (a.disabled !== b.disabled) return a.disabled ? 1 : -1;
        return (a.full_name || "").localeCompare(b.full_name || "");
      });
  }, [
    lazyOperators,
    roster,
    otherAssignments,
    combinedClientRefs,
    clientId,
    selectedMachineId,
    clientShifts,
    isVariableClient,
    hasConfiguredShifts,
    isSupervisorRole,
    userId,
    hasLoadedServerOperators,
  ]);

  // Shift conflict notices for picker
  const shiftConflictNotice = useMemo(() => {
    const notices: Record<string, string> = {};
    const selectedOp = lazyOperators.find((o) => o.id === selectedCandidateId);
    if (!selectedOp) return notices;

    const opRoster = roster.filter((r) => r.operatorId === selectedOp.id);
    const opOther = otherAssignments.filter(
      (a) => a.operatorId === selectedOp.id && a.machineId !== selectedMachineId
    );

    clientShifts.forEach((shift) => {
      if (takenShiftCodes.has(shift.code.trim().toUpperCase())) {
        notices[shift.code] = "Shift already assigned on this machine";
        return;
      }
      if (!hasConfiguredShifts) return;
      const targetRanges = shiftToMinuteRanges(shift.start_time, shift.end_time);

      for (const here of opRoster) {
        const hereRanges = shiftToMinuteRanges(here.shiftStartTime, here.shiftEndTime);
        if (doRangesOverlap(targetRanges, hereRanges)) {
          notices[shift.code] = `Overlaps with Shift ${here.shiftCode} on this machine`;
          return;
        }
      }

      for (const other of opOther) {
        if (clientId && other.clientId && other.clientId !== clientId) continue;
        if (
          other.clientShiftType === "variable" ||
          !other.shiftCode ||
          !other.shiftStartTime ||
          !other.shiftEndTime
        ) {
          continue;
        }
        const otherRanges = shiftToMinuteRanges(other.shiftStartTime, other.shiftEndTime);
        if (doRangesOverlap(targetRanges, otherRanges)) {
          notices[shift.code] = `Conflicts with ${other.machineCode || "another machine"}`;
          break;
        }
      }
    });

    return notices;
  }, [
    selectedCandidateId,
    lazyOperators,
    roster,
    otherAssignments,
    clientId,
    clientShifts,
    takenShiftCodes,
    selectedMachineId,
    hasConfiguredShifts,
  ]);

  const handleActivateCurrentMachine = async () => {
    if (!selectedMachineId || isActivatingMachine) return;
    setIsActivatingMachine(true);
    setSubmitError(null);
    setAddCandidateError(null);
    try {
      const res = await activateMachineAction(selectedMachineId);
      if (!res.success) {
        const msg = res.error || "Failed to mark machine Active.";
        setSubmitError(msg);
        toast("error", "Activation Failed", msg);
        return;
      }

      const nextStatus = res.data?.status || (clientId ? "rented" : "active");
      setAvailableMachines((prev) =>
        prev.map((m) =>
          m.id === selectedMachineId
            ? { ...m, health_status: "active", status: nextStatus }
            : m
        )
      );
      onMachineUpdated?.({
        operator_ids: currentMachine?.operator_ids,
        current_operator_id: currentMachine?.current_operator_id,
        operators: currentMachine?.operators,
      });
      rosterCacheRef.current.clear();
      toast(
        "success",
        "Machine Activated",
        `${currentMachine?.machine_id || "Machinery"} is now Active and ready for operator assignment.`
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to activate machine.";
      setSubmitError(msg);
      toast("error", "Activation Error", msg);
    } finally {
      setIsActivatingMachine(false);
    }
  };

  const appendOperatorToRoster = (op: any, effectiveShiftCode: string) => {
    const shift = hasConfiguredShifts
      ? clientShifts.find(
          (s) => s.code.trim().toUpperCase() === effectiveShiftCode.trim().toUpperCase()
        )
      : null;

    const shiftStart = !hasConfiguredShifts
      ? "08:00:00"
      : to24HourTimeString(shift?.raw_start_time || shift?.start_time, "08:00:00");
    const shiftEnd = !hasConfiguredShifts
      ? "16:00:00"
      : to24HourTimeString(shift?.raw_end_time || shift?.end_time, "16:00:00");

    const newItem: OperatorRosterItem = {
      operatorId: op.id,
      operatorName: op.full_name || op.name || "Operator",
      employeeId: op.employee_id || null,
      phone: op.phone || null,
      email: op.email || null,
      shiftCode: effectiveShiftCode,
      shiftName: isVariableClient
        ? null
        : hasConfiguredShifts
          ? shift?.name || `Shift ${effectiveShiftCode}`
          : `Shift ${effectiveShiftCode}`,
      shiftStartTime: isVariableClient ? null : shiftStart,
      shiftEndTime: isVariableClient ? null : shiftEnd,
      notes: isVariableClient ? "Variable client equipment assignment" : "Assigned via operator drawer",
    };

    const nextRoster = [...roster, newItem];
    setRoster(nextRoster);
    setIsAddingToShift(false);
    setSelectedCandidateId("");

    if (hasConfiguredShifts) {
      const nextTaken = new Set(nextRoster.map((r) => (r.shiftCode || "").trim().toUpperCase()));
      const nextAvailable = clientShifts.find(
        (s) => !nextTaken.has((s.code || "").trim().toUpperCase())
      );
      if (nextAvailable) setSelectedShiftCode(nextAvailable.code);
    }

    toast(
      "info",
      "Added to roster",
      hasConfiguredShifts
        ? `${newItem.operatorName} assigned to Shift ${newItem.shiftCode}. Save changes to confirm.`
        : `${newItem.operatorName} assigned to machinery. Save changes to confirm.`
    );
  };

  const handleSelectCandidate = (opId: string) => {
    setAddCandidateError(null);
    setSubmitError(null);

    if (machineRestriction && !isPastAssignment) {
      setAddCandidateError(machineRestriction.message);
      setSubmitError(machineRestriction.message);
      toast("error", machineRestriction.title, machineRestriction.message);
      return;
    }

    const effectiveShiftCode = isVariableClient
      ? ""
      : hasConfiguredShifts
        ? selectedShiftCode
        : ["S1", "S2", "S3"].find((c) => !takenShiftCodes.has(c)) || "S1";

    if (!opId || (!isVariableClient && !effectiveShiftCode)) return;
    if (roster.length >= 3) {
      const msg = "This machine already has the maximum of 3 operators/shifts assigned.";
      setAddCandidateError(msg);
      toast("warning", "Capacity full", msg);
      return;
    }

    const op = lazyOperators.find((o) => o.id === opId);
    if (!op) return;

    if (op.status && op.status !== "active") {
      const msg = `${op.full_name || "Operator"} is currently ${op.status}. Only active operators can be assigned.`;
      setAddCandidateError(msg);
      toast("error", "Operator Not Active", msg);
      return;
    }

    const opHere = roster.filter((r) => r.operatorId === op.id);
    if (isVariableClient && opHere.length >= 1) {
      const msg = `${op.full_name || "Operator"} is already assigned to this machine.`;
      setAddCandidateError(msg);
      toast("warning", "Already assigned", msg);
      return;
    }

    if (hasConfiguredShifts && takenShiftCodes.has(effectiveShiftCode.trim().toUpperCase())) {
      const msg = `Shift ${effectiveShiftCode} is already assigned on this machine.`;
      setAddCandidateError(msg);
      toast("error", "Shift taken", msg);
      return;
    }

    const opOther = otherAssignments.filter(
      (a) => a.operatorId === op.id && a.machineId !== selectedMachineId
    );
    const sameClientOther = clientId
      ? opOther.filter((a) => !a.clientId || a.clientId === clientId)
      : opOther;

    // Cross-client single-client conflict check FIRST
    if (clientId) {
      const clientConflict = findOperatorOtherClientConflicts({
        operatorIds: [op.id],
        targetClientId: clientId,
        activeAssignments: combinedClientRefs,
        excludeMachineIds: selectedMachineId ? [selectedMachineId] : [],
      })[0];

      if (clientConflict) {
        setPendingCandidateConflict({
          conflict: clientConflict,
          operator: op,
          effectiveShiftCode,
        });
        setSelectedCandidateId("");
        return;
      }
    }

    if (opHere.length >= 3) {
      const msg = `${op.full_name || "Operator"} is already assigned to all 3 shifts on this machine.`;
      setAddCandidateError(msg);
      toast("warning", "Shift limit reached", msg);
      return;
    }
    if (opHere.length + sameClientOther.length >= 3) {
      const msg = `${op.full_name || "Operator"} is already assigned to 3 active assignments (24h maximum).`;
      setAddCandidateError(msg);
      toast("warning", "Shift limit reached", msg);
      return;
    }

    if (hasConfiguredShifts) {
      const shift = clientShifts.find(
        (s) => s.code.trim().toUpperCase() === effectiveShiftCode.trim().toUpperCase()
      );
      const targetRanges = shiftToMinuteRanges(shift?.start_time, shift?.end_time);

      for (const here of opHere) {
        const hereRanges = shiftToMinuteRanges(here.shiftStartTime, here.shiftEndTime);
        if (doRangesOverlap(targetRanges, hereRanges)) {
          const msg = `Shift ${effectiveShiftCode} overlaps with operator's Shift ${here.shiftCode} on this machine.`;
          setAddCandidateError(msg);
          toast("error", "Shift Conflict", msg);
          return;
        }
      }

      for (const other of sameClientOther) {
        if (
          other.clientShiftType === "variable" ||
          !other.shiftCode ||
          !other.shiftStartTime ||
          !other.shiftEndTime
        ) {
          continue;
        }
        const otherRanges = shiftToMinuteRanges(other.shiftStartTime, other.shiftEndTime);
        if (doRangesOverlap(targetRanges, otherRanges)) {
          const msg = `Operator has an overlapping shift on ${other.machineCode || "another machine"}.`;
          setAddCandidateError(msg);
          toast("error", "Shift Conflict", msg);
          return;
        }
      }
    }

    appendOperatorToRoster(op, effectiveShiftCode);
  };

  const handleRemoveFromRoster = (targetId: string, shiftCode?: string) => {
    setSubmitError(null);
    setRoster((prev) => {
      const byAssignmentId = prev.find((r) => r.assignmentId && r.assignmentId === targetId);
      if (byAssignmentId) return prev.filter((r) => r !== byAssignmentId);

      const targetShiftNorm = shiftCode ? shiftCode.trim().toUpperCase() : null;
      const byOpAndShift = prev.find((r) => {
        if (r.operatorId !== targetId) return false;
        if (!targetShiftNorm) return true;
        return (r.shiftCode || "").trim().toUpperCase() === targetShiftNorm;
      });
      if (byOpAndShift) return prev.filter((r) => r !== byOpAndShift);

      const byComposite = prev.find((r, idx) => {
        if (targetId === `${r.operatorId}-${r.shiftCode}`) return true;
        if (targetId === `${r.operatorId}-${r.shiftCode || "slot"}-${idx}`) return true;
        if (targetId.startsWith(`${r.operatorId}-`)) {
          if (!targetShiftNorm) return true;
          return (r.shiftCode || "").trim().toUpperCase() === targetShiftNorm;
        }
        return false;
      });
      if (byComposite) return prev.filter((r) => r !== byComposite);

      return prev.filter(
        (r) =>
          !(
            r.operatorId === targetId &&
            (!targetShiftNorm || (r.shiftCode || "").trim().toUpperCase() === targetShiftNorm)
          )
      );
    });
  };

  const summaryItems: SelectedAssignmentSummaryItem[] = useMemo(() => {
    return roster.map((r) => {
      const shift = hasConfiguredShifts
        ? clientShifts.find(
            (s) => s.code.trim().toUpperCase() === (r.shiftCode || "").trim().toUpperCase()
          )
        : null;
      const start = shift?.raw_start_time || shift?.start_time || r.shiftStartTime;
      const end = shift?.raw_end_time || shift?.end_time || r.shiftEndTime;
      const timingStr =
        hasConfiguredShifts && start && end
          ? `${formatTo12Hour(start) || start} – ${formatTo12Hour(end) || end}`
          : null;
      const shiftName = hasConfiguredShifts
        ? shift?.name || r.shiftName || `Shift ${r.shiftCode}`
        : null;

      return {
        id: r.assignmentId || r.operatorId,
        title: r.operatorName,
        subtitle: r.employeeId ? formatEmployeeId(r.employeeId) : formatEmployeeId(r.operatorId),
        employeeId: r.employeeId ? formatEmployeeId(r.employeeId) : formatEmployeeId(r.operatorId),
        shiftCode: hasConfiguredShifts ? r.shiftCode : undefined,
        shiftName: hasConfiguredShifts ? shiftName : null,
        shiftTiming: hasConfiguredShifts ? timingStr : null,
        avatarInitials: getUserInitials(r.operatorName),
        phone: r.phone || null,
      };
    });
  }, [roster, clientShifts, hasConfiguredShifts]);

  const isDirty = useMemo(() => {
    if (roster.length !== initialSnapshot.roster.length) return true;
    const initialKeys = new Set(initialSnapshot.roster.map((r) => `${r.operatorId}-${r.shiftCode}`));
    return roster.some((r) => !initialKeys.has(`${r.operatorId}-${r.shiftCode}`));
  }, [roster, initialSnapshot]);

  const handleSave = async (overrideUnassignOtherClients?: boolean) => {
    if (!selectedMachineId || isSaving || savingRef.current) return;
    const effectiveUnassignOtherClients =
      typeof overrideUnassignOtherClients === "boolean"
        ? overrideUnassignOtherClients
        : unassignOtherClientsConfirmed;

    if (machineRestriction && !isPastAssignment && roster.length > 0) {
      setSubmitError(machineRestriction.message);
      toast("error", machineRestriction.title, machineRestriction.message);
      return;
    }

    savingRef.current = true;
    setIsSaving(true);
    setSubmitError(null);

    const rollbackSnapshot = {
      supervisor_ids: currentMachine?.supervisor_ids,
      current_supervisor_id: currentMachine?.current_supervisor_id,
      operator_ids: currentMachine?.operator_ids,
      current_operator_id: currentMachine?.current_operator_id,
      operators: currentMachine?.operators,
    };

    const optimisticOperators = roster.map((item, idx) => ({
      id: item.operatorId,
      full_name: item.operatorName,
      employee_id: item.employeeId || null,
      phone: item.phone || null,
      email: item.email || null,
      shift_time:
        isVariableClient || !hasConfiguredShifts
          ? null
          : item.shiftStartTime && item.shiftEndTime
            ? `${item.shiftStartTime} - ${item.shiftEndTime}`
            : "08:00 AM - 04:00 PM",
      shift_code: isVariableClient ? null : item.shiftCode || `S${idx + 1}`,
      shift_name:
        isVariableClient || !hasConfiguredShifts ? null : item.shiftName || `Shift ${item.shiftCode}`,
      shift_start_time:
        isVariableClient || !hasConfiguredShifts ? null : item.shiftStartTime || null,
      shift_end_time: isVariableClient || !hasConfiguredShifts ? null : item.shiftEndTime || null,
      role: "operator",
    }));

    const uniqueOpIds = Array.from(new Set(roster.map((r) => r.operatorId)));

    if (isTodayAssignment) {
      onMachineUpdated?.({
        operator_ids: uniqueOpIds,
        current_operator_id: uniqueOpIds[0] || null,
        operators: optimisticOperators as any,
      });
    }

    try {
      const payload = {
        activateMachine: false,
        assignmentDate,
        operators: roster.map((item) => ({
          operatorId: item.operatorId,
          shiftCode: isVariableClient ? null : item.shiftCode,
          shiftStartTime:
            isVariableClient || !hasConfiguredShifts
              ? "08:00:00"
              : to24HourTimeString(item.shiftStartTime, "08:00:00"),
          shiftEndTime:
            isVariableClient || !hasConfiguredShifts
              ? "16:00:00"
              : to24HourTimeString(item.shiftEndTime, "16:00:00"),
          notes:
            item.notes ||
            (isVariableClient ? "Variable client equipment assignment" : "Assigned via operator drawer"),
        })),
        unassignOtherClients: effectiveUnassignOtherClients,
      };

      let saveSuccess = false;
      let saveError: string | null = null;
      let saveErrorCode: string | null = null;
      let saveExistingClientName: string | null = null;
      let shouldFallbackToAction = false;
      let resPayload: any = null;

      try {
        const postRes = await fetch(`/api/machines/${selectedMachineId}/operators`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const postData = await postRes.json().catch(() => ({}));
        if (postRes.ok && postData.success) {
          saveSuccess = true;
          resPayload = postData.res || postData;
        } else {
          saveError =
            postData.error || `Failed to update operator roster (HTTP ${postRes.status}).`;
          saveErrorCode = postData.code || null;
          saveExistingClientName = postData.existingClientName || null;
          if (postRes.status >= 500) {
            shouldFallbackToAction = true;
          }
        }
      } catch {
        shouldFallbackToAction = true;
      }

      if (!saveSuccess && !shouldFallbackToAction) {
        const err = saveError || "Failed to update machine personnel.";
        if (isTodayAssignment) onMachineUpdated?.(rollbackSnapshot);
        if (saveErrorCode === "OPERATOR_OTHER_CLIENT_ASSIGNED" && !effectiveUnassignOtherClients) {
          setPendingSaveConflict({
            message: err,
            existingClientName: saveExistingClientName || "another client",
          });
          return;
        }
        setSubmitError(err);
        toast("error", "Unable to Save Roster", err);
        return;
      }

      if (!saveSuccess && shouldFallbackToAction) {
        const res = await updateMachinePersonnelAction(selectedMachineId, {
          supervisorIds: undefined,
          activateMachine: false,
          assignmentDate,
          unassignOtherClients: effectiveUnassignOtherClients,
          operators: payload.operators,
        });

        if (!res.success || res.error) {
          const err = res.error || saveError || "Failed to update machine personnel.";
          if (isTodayAssignment) onMachineUpdated?.(rollbackSnapshot);
          if (res.code === "OPERATOR_OTHER_CLIENT_ASSIGNED" && !effectiveUnassignOtherClients) {
            setPendingSaveConflict({
              message: err,
              existingClientName: res.existingClientName || "another client",
            });
            return;
          }
          setSubmitError(err);
          toast("error", "Unable to Save Roster", err);
          return;
        }
        resPayload = res;
      }

      rosterCacheRef.current.clear();
      candidatesCacheRef.current.clear();
      toast(
        "success",
        isTodayAssignment
          ? "Assignments saved"
          : isPastAssignment
            ? "Past roster updated"
            : "Tomorrow's roster planned",
        isTodayAssignment
          ? `Updated 24h shift roster for ${currentMachine?.machine_id || "machinery"}.`
          : isPastAssignment
            ? `Corrected the 24h shift roster for ${currentMachine?.machine_id || "machinery"} on ${assignmentDate}. Today's and tomorrow's assignments are untouched.`
            : `Saved tomorrow's 24h shift roster for ${currentMachine?.machine_id || "machinery"} on ${assignmentDate}. Today's assignments stay untouched.`
      );

      onSuccess?.({
        machineId: selectedMachineId,
        assignmentDate,
        operators: optimisticOperators,
        res: resPayload,
      });

      if (typeof window !== "undefined" && selectedMachineId) {
        const broadcastPromises = optimisticOperators.map((op) =>
          broadcastAssignmentChanged({
            action: "updated",
            machineId: selectedMachineId,
            operatorId: op.id,
            shiftCode: op.shift_code || undefined,
          })
        );
        Promise.all(broadcastPromises).catch(() => {
          // Non-critical broadcast failure
        });
      }

      onClose();

      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("reach:refresh-machine-personnel"));
        window.dispatchEvent(new CustomEvent("reach:refresh-user-assignments"));
        window.dispatchEvent(
          new CustomEvent("reach:assignment-date-changed", {
            detail: { machineId: selectedMachineId, assignmentDate },
          })
        );
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to save assignments";
      setSubmitError(msg);
      toast("error", "Save failed — Rolling back", msg);
      if (isTodayAssignment) onMachineUpdated?.(rollbackSnapshot);
    } finally {
      setIsSaving(false);
      savingRef.current = false;
    }
  };

  const isSingleMachineFixed = Boolean(
    machine?.id && (!availableMachines || availableMachines.length <= 1) && !machines?.length
  );
  const drawerTitle = hasConfiguredShifts
    ? "Assign Operator to Shift"
    : "Assign Operator to Machinery";

  return (
    <>
      <Drawer
        open={isOpen}
        suspended={Boolean(pendingCandidateConflict || pendingSaveConflict)}
        onClose={onClose}
        title={drawerTitle}
        position="responsive"
        size="lg"
        zClassName="z-[65]"
        preventClose={isSaving}
        bodyClassName="flex-1 overflow-y-auto overscroll-contain p-4 sm:p-5 space-y-3.5"
        footerClassName="bg-[var(--color-canvas)]"
        footer={
          <AssignmentActions
            onCancel={onClose}
            onSubmit={() => {
              void handleSave();
            }}
            isSaving={isSaving}
            isDirty={isDirty}
            disabled={!isDirty || isSaving || isLoadingMachinePersonnel || isActivatingMachine}
            submitLabel={
              isSaving
                ? "Saving Roster..."
                : isTodayAssignment
                  ? "Save Shift Roster"
                  : `Save Roster for ${assignmentDate}`
            }
            cancelLabel="Cancel"
            errorMessage={submitError}
          />
        }
      >
        {/* SECTION 1: Equipment Header / Selector */}
        {isSingleMachineFixed ? (
          <div className="flex items-center gap-2.5 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas)] px-3 py-2.5">
            <div className="h-8 w-8 rounded-lg bg-[var(--color-hairline-soft-surface)] border border-[var(--color-hairline)] flex items-center justify-center shrink-0">
              <Truck className="h-4 w-4 text-[var(--color-primary)]" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-xs sm:text-sm font-bold text-[var(--color-ink)] truncate">
                  {currentMachine?.model || "Equipment"}
                </span>
                {currentMachine?.serial_number && (
                  <span className="font-mono text-[11px] font-semibold text-[var(--color-mute)]">
                    · {currentMachine.serial_number}
                  </span>
                )}
                {currentMachine?.machine_id && (
                  <span className="text-[11px] font-mono text-[var(--color-mute)] shrink-0">
                    ({currentMachine.machine_id})
                  </span>
                )}
              </div>
              <span className="text-[11px] text-[var(--color-mute)] truncate block">
                {clientName ? `Rented to ${clientName}` : "Yard / Available"}
              </span>
            </div>
          </div>
        ) : (
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[var(--color-ink)] flex items-center justify-between gap-2 select-none">
              <span className="flex items-center gap-1.5">
                <Truck className="h-3.5 w-3.5 text-[var(--color-primary)]" />
                Equipment
                {(fleetMachineCount ?? availableMachines.length) > 0 && (
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-md bg-[var(--color-canvas)] text-[var(--color-mute)] border border-[var(--color-hairline)] font-medium">
                    {fleetMachineCount ?? availableMachines.length}
                  </span>
                )}
              </span>
              {clientName ? (
                <span className="text-[11px] font-medium text-sky-600 dark:text-sky-400 truncate">
                  Rented to {clientName}
                </span>
              ) : clientId ? (
                <span className="text-[11px] font-medium text-sky-600 dark:text-sky-400">
                  Client Deployed
                </span>
              ) : (
                <span className="text-[11px] text-[var(--color-mute)]">Yard / Unallocated</span>
              )}
            </label>
            <MachineSelect
              machines={availableMachines}
              value={selectedMachineId}
              onChange={(machineId) => {
                userExplicitlySelectedMachineRef.current = true;
                setSubmitError(null);
                setAddCandidateError(null);
                setSelectedMachineId(machineId);
              }}
              onOpenChange={handleEquipmentDropdownOpenChange}
              isLoading={isLoadingMachinesPool}
              placeholder="Search and select machinery equipment..."
              showClientMeta={false}
              showStatusBadge
              disabled={isSaving || isActivatingMachine}
            />
          </div>
        )}

        {/* Machine Operational Restriction Notice */}
        <AnimatePresence initial={false}>
          {machineRestriction && !isPastAssignment && (
            <motion.div
              key={`machine-restriction-${machineRestriction.kind}`}
              role="alert"
              initial={shouldReduceMotion ? false : { opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              className={`rounded-xl border p-3 text-xs space-y-2 ${
                machineRestriction.tone === "rose"
                  ? "border-rose-200 dark:border-rose-900/80 bg-rose-50/80 dark:bg-rose-950/35 text-rose-800 dark:text-rose-200"
                  : machineRestriction.tone === "cyan"
                    ? "border-cyan-200 dark:border-cyan-900/80 bg-cyan-50/80 dark:bg-cyan-950/35 text-cyan-900 dark:text-cyan-200"
                    : "border-amber-200 dark:border-amber-900/80 bg-amber-50/80 dark:bg-amber-950/35 text-amber-900 dark:text-amber-200"
              }`}
            >
              <div className="flex items-start justify-between gap-2.5">
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  <div className="mt-0.5 shrink-0">
                    {machineRestriction.kind === "under_maintenance" ? (
                      <Wrench className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                    ) : machineRestriction.kind === "spare" ? (
                      <Info className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
                    ) : (
                      <AlertTriangle className="h-4 w-4 text-rose-600 dark:text-rose-400" />
                    )}
                  </div>
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-semibold">{machineRestriction.title}</span>
                      <span className="font-mono text-[10px] font-bold uppercase px-1.5 py-0.5 rounded border border-current/20 bg-white/60 dark:bg-black/20 leading-none">
                        {machineRestriction.label}
                      </span>
                    </div>
                    <p className="text-[11px] leading-relaxed opacity-90">
                      {machineRestriction.message}
                    </p>
                  </div>
                </div>
                {machineRestriction.canQuickActivate && (
                  <Button
                    type="button"
                    size="sm"
                    variant="primary"
                    loading={isActivatingMachine}
                    disabled={isSaving || isActivatingMachine}
                    onClick={() => {
                      void handleActivateCurrentMachine();
                    }}
                    className="shrink-0 h-9 min-h-[36px] px-3 text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>{isActivatingMachine ? "Activating..." : "Mark Active"}</span>
                  </Button>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* SECTION 2: Assignment Date */}
        {allowDateSelection ? (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas)] p-3">
            <div className="flex items-center gap-1.5 flex-wrap min-w-0">
              <span className="text-xs font-bold text-[var(--color-ink)] select-none">
                Assignment date
              </span>
              {isTomorrowPlan && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border border-indigo-500/20 leading-none">
                  Tomorrow Plan
                </span>
              )}
            </div>

            {clampedSeedDate && assignmentDate === clampedSeedDate.applied && (
              <p className="w-full text-[10.5px] font-medium leading-snug text-amber-600 dark:text-amber-400">
                {clampedSeedDate.viewed} is outside the editable window — this roster edit applies
                to {clampedSeedDate.applied}.
              </p>
            )}

            <div className="flex items-center gap-2 shrink-0 sm:ml-auto w-full sm:w-auto">
              {!isTodayAssignment && (
                <button
                  type="button"
                  onClick={() => setAssignmentDate(todayIst)}
                  disabled={isSaving}
                  className="shrink-0 h-11 px-3 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] hover:border-sky-500/40 text-xs font-semibold text-[var(--color-ink)] motion-press cursor-pointer disabled:opacity-50 flex items-center justify-center"
                  title="Jump to Today"
                >
                  Today
                </button>
              )}
              <CustomDatePicker
                value={assignmentDate}
                onChange={(nextDate) => {
                  if (!nextDate) return;
                  setSubmitError(null);
                  setAssignmentDate(resolveAssignmentDate(nextDate));
                }}
                maxDaysOld={ASSIGNMENT_DATE_WINDOW_PAST_DAYS}
                allowFutureDays={ASSIGNMENT_DATE_WINDOW_FUTURE_DAYS}
                showRelativeBadge
                required
                disabled={isSaving}
                placeholder="Select assignment date..."
                className="flex-1 sm:w-auto sm:min-w-[240px]"
              />
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-2 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas)] px-3 py-2 text-[11px] text-[var(--color-mute)] select-none">
            <span>
              Editing <span className="font-semibold text-[var(--color-ink)]">today&apos;s</span>{" "}
              roster ·{" "}
              {new Date(`${todayIst}T00:00:00`).toLocaleDateString("en-IN", {
                weekday: "short",
                day: "2-digit",
                month: "short",
                year: "numeric",
              })}
            </span>
          </div>
        )}

        {/* SECTION 3: Active Roster */}
        <AssignmentSelectionSummary
          items={summaryItems}
          onRemoveItem={handleRemoveFromRoster}
          maxCapacity={3}
          capacityLabel={
            hasConfiguredShifts
              ? isTodayAssignment
                ? "24h Operator Shift Coverage"
                : `24h Operator Shift Coverage • ${assignmentDate}`
              : isTodayAssignment
                ? "Assigned Equipment Operators"
                : `Assigned Equipment Operators • ${assignmentDate}`
          }
          emptyTitle={
            hasConfiguredShifts
              ? isPastAssignment
                ? "No Operators Assigned on that Date"
                : isTomorrowPlan
                  ? "No Operators Planned for Tomorrow"
                  : "No Operators Assigned to Shift"
              : isPastAssignment
                ? "No Operators Assigned on that Date"
                : isTomorrowPlan
                  ? "No Operators Planned for Tomorrow"
                  : "No Operators Assigned to this Machine"
          }
          emptyDescription={
            hasConfiguredShifts
              ? "Tap below to assign a shift operator."
              : "Tap below to assign an operator."
          }
          disabled={isSaving}
          isLoading={isLoadingMachinePersonnel}
        />

        {/* SECTION 4: Add Operator */}
        {roster.length < 3 && (
          <div className="pt-0.5">
            <AnimatePresence mode="wait" initial={false}>
              {!isAddingToShift ? (
                <motion.button
                  key="add-operator-trigger"
                  type="button"
                  initial={shouldReduceMotion ? false : { opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                  transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
                  onClick={() => {
                    if (machineRestriction && !isPastAssignment) {
                      setSubmitError(machineRestriction.message);
                      toast("error", machineRestriction.title, machineRestriction.message);
                      return;
                    }
                    setAddCandidateError(null);
                    setIsAddingToShift(true);
                    void loadCandidatesForDate(assignmentDate);
                  }}
                  disabled={!selectedMachineId || isSaving || isLoadingMachinePersonnel}
                  className="w-full flex items-center justify-between px-3 py-2.5 min-h-[44px] rounded-xl border border-dashed border-[var(--color-hairline)] bg-[var(--color-canvas)] hover:border-[var(--color-primary)] hover:bg-[var(--color-hairline-soft-surface)]/40 active:scale-[0.995] transition-all text-xs group cursor-pointer touch-manipulation select-none disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <span className="flex items-center gap-2 text-xs font-medium text-[var(--color-ink)] group-hover:text-[var(--color-primary)]">
                    <span className="flex h-5 w-5 items-center justify-center rounded-md bg-[var(--color-primary)]/10 text-[var(--color-primary)] shrink-0">
                      <Plus className="h-3.5 w-3.5" />
                    </span>
                    <span>
                      {hasConfiguredShifts
                        ? "Assign Operator to Shift"
                        : "Assign Operator to Machinery"}
                    </span>
                  </span>
                </motion.button>
              ) : (
                <motion.div
                  key="add-operator-form"
                  initial={shouldReduceMotion ? false : { opacity: 0, y: 6, scale: 0.99 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -6, scale: 0.99 }}
                  transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                  className="overflow-hidden rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas)] shadow-2xs"
                >
                  <div className="p-3 sm:p-3.5 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-[var(--color-ink)] flex items-center gap-1.5">
                        <Plus className="h-3.5 w-3.5 text-[var(--color-primary)]" />
                        {hasConfiguredShifts
                          ? "Assign Operator to Shift"
                          : "Assign Operator to Machinery"}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setIsAddingToShift(false);
                          setSelectedCandidateId("");
                          setAddCandidateError(null);
                        }}
                        className="h-8 w-8 flex items-center justify-center rounded-lg text-[var(--color-mute)] hover:text-[var(--color-ink)] hover:bg-[var(--color-hairline-soft-surface)] active:scale-95 transition-all cursor-pointer touch-manipulation"
                        title="Close"
                        aria-label="Close add operator panel"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>

                    {addCandidateError && (
                      <div
                        role="alert"
                        className="flex items-start gap-2 p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/25 text-rose-700 dark:text-rose-300 text-[11px] font-medium"
                      >
                        <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
                        <span className="flex-1">{addCandidateError}</span>
                      </div>
                    )}

                    {hasConfiguredShifts && (
                      <AssignmentShiftPicker
                        shifts={clientShifts}
                        selectedCode={selectedShiftCode}
                        onSelectShift={(code) => {
                          setSelectedShiftCode(code);
                          setAddCandidateError(null);
                        }}
                        disabledCodes={Array.from(takenShiftCodes)}
                        conflictNotice={shiftConflictNotice}
                        disabled={isSaving}
                        isVariable={false}
                      />
                    )}

                    <div className="space-y-1">
                      <label className="text-xs font-semibold text-[var(--color-ink)] flex items-center justify-between">
                        <span>
                          {hasConfiguredShifts
                            ? `Select Operator for Shift ${selectedShiftCode}`
                            : "Select Operator"}
                        </span>
                        <span className="text-[10px] font-mono text-[var(--color-mute)]">
                          {isLoadingCandidates && !hasLoadedServerOperators
                            ? "Loading..."
                            : `${candidateUserSelectItems.length} active available`}
                        </span>
                      </label>
                      <UserSelect
                        users={candidateUserSelectItems}
                        value={selectedCandidateId}
                        onChange={(opId) => {
                          setSelectedCandidateId(opId);
                          handleSelectCandidate(opId);
                        }}
                        onOpenChange={handleOperatorDropdownOpenChange}
                        isLoading={isLoadingCandidates}
                        placeholder="Search active operator by name or employee ID..."
                        roleFilter={["operator"]}
                        compactMetaRow
                        disabled={isSaving}
                        error={addCandidateError || undefined}
                      />
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}
      </Drawer>

      {/* Conflict Dialogs rendered above the Drawer (`z-[75]`) */}
      <ConfirmationDialog
        isOpen={Boolean(pendingCandidateConflict)}
        zClassName="z-[75]"
        onClose={() => setPendingCandidateConflict(null)}
        onConfirm={() => {
          if (!pendingCandidateConflict) return;
          const { operator, effectiveShiftCode, conflict } = pendingCandidateConflict;
          setUnassignOtherClientsConfirmed(true);
          setOtherAssignments((prev) =>
            prev.filter(
              (a) => !(a.operatorId === operator.id && a.clientId === conflict.existingClientId)
            )
          );
          setClientAssignments((prev) =>
            prev.filter(
              (a) => !(a.operatorId === operator.id && a.clientId === conflict.existingClientId)
            )
          );
          setPendingCandidateConflict(null);
          appendOperatorToRoster(operator, effectiveShiftCode);
        }}
        title="Reassign Operator From Current Client?"
        description={
          pendingCandidateConflict
            ? formatOperatorClientConflictMessage(pendingCandidateConflict.conflict, clientName)
            : ""
        }
        confirmLabel="Proceed & Unassign"
        cancelLabel="Cancel"
        variant="warning"
      />

      <ConfirmationDialog
        isOpen={Boolean(pendingSaveConflict)}
        zClassName="z-[75]"
        onClose={() => {
          if (!isSaving) setPendingSaveConflict(null);
        }}
        onConfirm={async () => {
          setPendingSaveConflict(null);
          setUnassignOtherClientsConfirmed(true);
          await handleSave(true);
        }}
        title="Confirm Unassigning Previous Client"
        description={
          pendingSaveConflict
            ? `${pendingSaveConflict.message} Do you want to unassign the conflicting assignment(s) on ${pendingSaveConflict.existingClientName} and save this roster?`
            : ""
        }
        confirmLabel="Proceed & Unassign"
        cancelLabel="Cancel"
        variant="warning"
        loading={isSaving}
      />
    </>
  );
}
