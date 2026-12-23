"use client";

import { useState, useMemo, useTransition, useEffect, useRef, useCallback, lazy, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  AnimatedEdit,
  AnimatedTrash,
  AnimatedLoader,
  AnimatedCheck,
  AnimatedCopy,
  AnimatedUserCheck,
  AnimatedUsers,
  AnimatedBuilding,
  AnimatedClock,
  AnimatedPhone,
  AnimatedMail,
  AnimatedInfo,
  AnimatedAlertCircle,
} from "@/components/ui/animated-icons";
import { ScissorLiftLogoIcon } from "@/components/branding/ScissorLiftLogoIcon";
import {
  MapPin,
  ExternalLink,
  Check,
  Copy,
  Info,
  Clock,
  Shield,
} from "lucide-react";
import { motion } from "framer-motion";
import {
  Badge,
  Breadcrumb,
  Button,
  Card,
  MotionTabGroup,
  MotionTabPanel,
  EmptyState,
  SegmentedToggle,
  useToast,
  ConfirmationDialog,
  type ClientSelectItem,
} from "@/components/ui";
import { useRegisterPageActions } from "@/components/layout/PageActionContext";
import type { MachineWithEngineer } from "@/lib/types/database";
import type { User } from "@reachinternational/types";
import {
  MACHINE_CAPABILITIES,
  hasMachineCapability,
  isOperatorMachineView,
  type MachineCapability,
} from "@reachinternational/permissions";
import { deleteMachine, getMachinePersonnelFreshAction } from "@/app/actions/machines";
import { formatDate } from "@reachinternational/utils";
import dynamic from "next/dynamic";

// Detail modals are only downloaded when the capability exists AND the modal opens.
const MachineInfoModal = dynamic(
  () => import("@/components/machines/MachineEditModals").then((m) => m.MachineInfoModal),
  { ssr: false }
);
const MachineSupervisorModal = dynamic(
  () => import("@/components/machines/MachineEditModals").then((m) => m.MachineSupervisorModal),
  { ssr: false }
);
const AssignOperatorDrawer = dynamic(
  () => import("@/components/assignments/AssignOperatorDrawer").then((m) => m.AssignOperatorDrawer),
  { ssr: false }
);
const MachineClientModal = dynamic(
  () => import("@/components/machines/MachineEditModals").then((m) => m.MachineClientModal),
  { ssr: false }
);

// Heavy tabs — lazy loaded on demand
const HMRTab = lazy(() => import("./tabs/HMRTab"));
const AuditTab = lazy(() => import("./tabs/AuditTab"));

// ─── Types ───
type PersonnelPick = Pick<User, "id" | "full_name" | "phone" | "email" | "shift_time"> & {
  shift_code?: string | null;
  shift_name?: string | null;
  shift_start_time?: string | null;
  shift_end_time?: string | null;
};

interface MachineClientViewProps {
  machine: MachineWithEngineer;
  activeRental?: any;
  supervisors?: User[];
  operators?: User[];
  clients?: ClientSelectItem[];
  canEdit?: boolean;
  canDelete?: boolean;
  canAssignOperator?: boolean;
  /** Server-computed capability set (single source of truth). */
  capabilities?: readonly MachineCapability[];
  isAssignedEngineer: boolean;
  currentUserId: string;
  userRole?: string;
}

// ─── Skeletons ───
function HMRSkeleton() {
  return (
    <div className="rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] p-4 sm:p-6">
      <div className="flex items-center gap-2 mb-4">
        <AnimatedLoader isSpinning size={16} className="text-sky-500" />
        <span className="text-xs font-medium text-[var(--color-mute)]">Loading hours meter logs...</span>
      </div>
      <div className="space-y-3">
        {[1, 2, 3].map((i) => (
          <div key={i} className="h-12 rounded-lg bg-[var(--color-hairline)] animate-pulse" />
        ))}
      </div>
    </div>
  );
}

function AuditSkeleton() {
  return (
    <div className="rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] p-4 sm:p-6">
      <div className="flex items-center gap-2 mb-4">
        <AnimatedLoader isSpinning size={16} className="text-sky-500" />
        <span className="text-xs font-medium text-[var(--color-mute)]">Loading audit trail...</span>
      </div>
      <div className="space-y-3">
        {[1, 2, 3].map((i) => (
          <div key={i} className="h-16 rounded-xl bg-[var(--color-hairline)] animate-pulse" />
        ))}
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════
// MAIN COMPONENT — Single Scrollable Full-Screen Page
// ═══════════════════════════════════════════════════════
export function MachineClientView({
  machine,
  activeRental = null,
  supervisors = [],
  operators = [],
  clients = [],
  canEdit,
  canDelete,
  canAssignOperator,
  capabilities,
  currentUserId,
  userRole = "admin",
}: MachineClientViewProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { toast } = useToast();
  const [isDeleting, startDeleteTransition] = useTransition();
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [copiedId, setCopiedId] = useState(false);
  const [copiedModel, setCopiedModel] = useState(false);
  const [copiedSerial, setCopiedSerial] = useState(false);

  // Tab state with dynamic URL searchParams synchronization
  const urlTab = searchParams.get("tab");
  const initialTab = useMemo(() => {
    if (urlTab === "running_hours" || urlTab === "logs" || urlTab === "hmr") return "running_hours";
    if (urlTab === "audit_trail" || urlTab === "audit") return "audit_trail";
    return "overview";
  }, [urlTab]);

  const [syncedUrlTab, setSyncedUrlTab] = useState(urlTab);
  const [activeTab, setActiveTab] = useState<"overview" | "running_hours" | "audit_trail">(initialTab);
  const [visitedTabs, setVisitedTabs] = useState<
    Record<"overview" | "running_hours" | "audit_trail", boolean>
  >(() => ({
    overview: initialTab === "overview",
    running_hours: initialTab === "running_hours",
    audit_trail: initialTab === "audit_trail",
  }));

  if (urlTab !== syncedUrlTab) {
    setSyncedUrlTab(urlTab);
    const nextUrlTab: "overview" | "running_hours" | "audit_trail" =
      urlTab === "running_hours" || urlTab === "logs" || urlTab === "hmr"
        ? "running_hours"
        : urlTab === "audit_trail" || urlTab === "audit"
        ? "audit_trail"
        : "overview";
    if (nextUrlTab !== activeTab) {
      setActiveTab(nextUrlTab);
      setVisitedTabs((prev) => (prev[nextUrlTab] ? prev : { ...prev, [nextUrlTab]: true }));
    }
  }

  const handleTabChange = useCallback(
    (nextTab: "overview" | "running_hours" | "audit_trail") => {
      setActiveTab(nextTab);
      setVisitedTabs((prev) => (prev[nextTab] ? prev : { ...prev, [nextTab]: true }));
      if (typeof window !== "undefined") {
        const params = new URLSearchParams(window.location.search);
        if (nextTab === "overview") {
          params.delete("tab");
        } else {
          params.set("tab", nextTab);
        }
        const query = params.toString();
        window.history.replaceState(
          null,
          "",
          query ? `${window.location.pathname}?${query}` : window.location.pathname
        );
      }
    },
    []
  );

  // Local state representing live machine record (instantly updated on modal save)
  const [machineData, setMachineData] = useState<MachineWithEngineer>(machine);
  const lastMutationTimeRef = useRef<number>(0);

  const handleMachineUpdated = (updatedFields: Partial<MachineWithEngineer>) => {
    lastMutationTimeRef.current = Date.now();
    setMachineData((prev) => ({
      ...prev,
      ...updatedFields,
    }));
  };

  useEffect(() => {
    // If a local mutation occurred within the last 4 seconds, don't allow a potentially stale RSC prop
    // to revert our live personnel state
    const isRecentlyMutated = Date.now() - lastMutationTimeRef.current < 4000;
    if (isRecentlyMutated) {
      setMachineData((prev) => ({
        ...machine,
        supervisors: prev.supervisors !== undefined ? prev.supervisors : machine.supervisors,
        supervisor_ids: prev.supervisor_ids !== undefined ? prev.supervisor_ids : machine.supervisor_ids,
        current_supervisor_id: prev.current_supervisor_id !== undefined ? prev.current_supervisor_id : machine.current_supervisor_id,
        current_supervisor: prev.current_supervisor !== undefined ? prev.current_supervisor : machine.current_supervisor,
        operators: prev.operators !== undefined ? prev.operators : machine.operators,
        operator_ids: prev.operator_ids !== undefined ? prev.operator_ids : machine.operator_ids,
        current_operator_id: prev.current_operator_id !== undefined ? prev.current_operator_id : machine.current_operator_id,
        current_operator: prev.current_operator !== undefined ? prev.current_operator : machine.current_operator,
      }));
    } else {
      setMachineData(machine);
    }
  }, [machine]);

  // Listener for instant database re-fetch broadcasts
  useEffect(() => {
    const handleSync = async () => {
      try {
        const fresh = await getMachinePersonnelFreshAction(machineData.id);
        if (fresh.success && fresh.data) {
          handleMachineUpdated(fresh.data as any);
        }
      } catch (e) {
        console.error("Live personnel fetch error", e);
      }
    };

    window.addEventListener("reach:refresh-machine-personnel", handleSync);
    return () => {
      window.removeEventListener("reach:refresh-machine-personnel", handleSync);
    };
  }, [machineData.id]);

  // Separate Modal States
  const [infoModalOpen, setInfoModalOpen] = useState(false);
  const [supervisorModalOpen, setSupervisorModalOpen] = useState(false);
  const [operatorModalOpen, setOperatorModalOpen] = useState(false);
  const [clientModalOpen, setClientModalOpen] = useState(false);

  // Register opened machine ID for mobile top header
  useRegisterPageActions(
    useMemo(
      () => ({
        pageTitle: machineData.machine_id,
      }),
      [machineData.machine_id]
    )
  );

  // Global mobile header action listener — each event checks its capability or is not registered.
  useEffect(() => {
    const handleEditInfo = () => {
      if (can(MACHINE_CAPABILITIES.EDIT_SPECS)) setInfoModalOpen(true);
    };
    const handleEditSupervisor = () => {
      if (can(MACHINE_CAPABILITIES.ASSIGN_SUPERVISOR)) setSupervisorModalOpen(true);
    };
    const handleEditOperator = () => {
      if (can(MACHINE_CAPABILITIES.ASSIGN_OPERATOR)) setOperatorModalOpen(true);
    };
    const handleEditClient = () => {
      if (can(MACHINE_CAPABILITIES.ASSIGN_CLIENT)) setClientModalOpen(true);
    };
    const handleDeleteMachine = () => {
      if (can(MACHINE_CAPABILITIES.DELETE)) setDeleteConfirmOpen(true);
    };

    window.addEventListener("reach:edit-machine-info", handleEditInfo);
    window.addEventListener("reach:edit-machine-supervisor", handleEditSupervisor);
    window.addEventListener("reach:edit-machine-operator", handleEditOperator);
    window.addEventListener("reach:edit-machine-personnel", handleEditOperator);
    window.addEventListener("reach:edit-machine-client", handleEditClient);
    window.addEventListener("reach:delete-machine", handleDeleteMachine);

    return () => {
      window.removeEventListener("reach:edit-machine-info", handleEditInfo);
      window.removeEventListener("reach:edit-machine-supervisor", handleEditSupervisor);
      window.removeEventListener("reach:edit-machine-operator", handleEditOperator);
      window.removeEventListener("reach:edit-machine-personnel", handleEditOperator);
      window.removeEventListener("reach:edit-machine-client", handleEditClient);
      window.removeEventListener("reach:delete-machine", handleDeleteMachine);
    };
  }, []);

  // Client detail copy states
  const [copiedAddress, setCopiedAddress] = useState(false);
  const [copiedBillingAddress, setCopiedBillingAddress] = useState(false);
  const [copiedGstin, setCopiedGstin] = useState(false);
  const [copiedPan, setCopiedPan] = useState(false);

  const can = (capability: string) =>
    capabilities
      ? capabilities.includes(capability as MachineCapability)
      : hasMachineCapability(userRole, capability);

  const allowEdit = canEdit ?? can(MACHINE_CAPABILITIES.EDIT_SPECS);
  const allowDelete = canDelete ?? can(MACHINE_CAPABILITIES.DELETE);
  const allowPersonnelEdit = can(MACHINE_CAPABILITIES.ASSIGN_OPERATOR);
  const allowSupervisorEdit = can(MACHINE_CAPABILITIES.ASSIGN_SUPERVISOR);
  const allowClientEdit = can(MACHINE_CAPABILITIES.ASSIGN_CLIENT);
  const allowAuditView = can(MACHINE_CAPABILITIES.AUDIT_VIEW);
  const canViewRates = can(MACHINE_CAPABILITIES.RENTAL_RATES_VIEW);
  const isOperatorView = isOperatorMachineView(userRole);

  // ─── Derived Data ───
  const machineTitle =
    [machineData.model, machineData.serial_number].filter(Boolean).join(" - ") ||
    machineData.machine_id ||
    "Machine Details";

  const assignedSupervisors = useMemo((): PersonnelPick[] => {
    let list: PersonnelPick[] = [];
    if (Array.isArray(machineData.supervisors)) {
      list = machineData.supervisors;
    } else if (Array.isArray(machineData.supervisor_ids)) {
      if (machineData.supervisor_ids.length > 0) {
        list = supervisors.filter((s) => machineData.supervisor_ids?.includes(s.id));
      }
    } else if (machineData.current_supervisor) {
      list = [machineData.current_supervisor];
    }
    const seen = new Set<string>();
    return list.filter((s) => {
      if (!s?.id) return false;
      if (seen.has(s.id)) return false;
      seen.add(s.id);
      return true;
    });
  }, [machineData.supervisors, machineData.supervisor_ids, machineData.current_supervisor, supervisors]);

  const assignedOperators = useMemo((): PersonnelPick[] => {
    let list: PersonnelPick[] = [];
    if (Array.isArray(machineData.operators)) {
      list = machineData.operators;
    } else if (Array.isArray(machineData.operator_ids)) {
      if (machineData.operator_ids.length > 0) {
        list = operators.filter((o) => machineData.operator_ids?.includes(o.id));
      }
    } else if (machineData.current_operator) {
      list = [machineData.current_operator];
    }
    const seen = new Set<string>();
    return list.filter((o, idx) => {
      if (!o) return false;
      const key = `${o.id || idx}:${String(o.shift_code || "").trim().toUpperCase()}:${o.shift_start_time || ""}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [machineData.operators, machineData.operator_ids, machineData.current_operator, operators]);

  // Client data
  const client = machineData.client || activeRental?.client || null;
  const clientCompanyName = client?.company_name || machineData.customer_name || "";
  const clientCode = client?.code || "";
  const clientContactPerson = client?.contact_person || "";
  const clientPhone = client?.phone || machineData.customer_mobile || "";
  const clientEmail = (client as any)?.email || machineData.customer_email || "";
  const clientGstin = client?.gstin || "";
  const clientPan = client?.pan_number || "";
  const clientAddress = (client as any)?.street || client?.address || machineData.customer_address || "";
  const clientCity = client?.city || machineData.city || "";
  const clientDistrict = client?.district || "";
  const clientState = client?.state || machineData.state || "";
  const clientPincode = client?.pincode || "";
  const isBillingAddressDifferent = Boolean(client?.is_billing_address_different);
  const billingAddress = client?.billing_address || "";
  const billingCity = client?.billing_city || "";
  const billingDistrict = client?.billing_district || "";
  const billingState = client?.billing_state || "";
  const billingPincode = client?.billing_pincode || "";

  const clientLocationParts = [clientCity, clientDistrict, clientState].filter(Boolean);
  const clientLocation = clientLocationParts.length > 0 ? Array.from(new Set(clientLocationParts)).join(", ") : "";
  const hasLinkedClient = Boolean(clientCompanyName || clientAddress || clientPhone || client?.id);

  const fullSiteAddress = [clientAddress, clientLocation, clientPincode ? `PIN: ${clientPincode}` : ""]
    .filter(Boolean).join(", ");
  const fullBillingAddress = [
    billingAddress, [billingCity, billingDistrict, billingState].filter(Boolean).join(", "),
    billingPincode ? `PIN: ${billingPincode}` : "",
  ].filter(Boolean).join(", ");

  const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
    `${clientCompanyName} ${clientAddress} ${clientLocation}`.trim()
  )}`;

  // ─── Handlers ───
  const handleCopyMachineId = () => {
    navigator.clipboard.writeText(machineData.machine_id || machineData.machine_code || "");
    setCopiedId(true);
    setTimeout(() => setCopiedId(false), 2000);
  };

  const handleDeleteMachine = () => {
    startDeleteTransition(async () => {
      const res = await deleteMachine(machineData.id);
      if (res?.error) {
        toast("error", "Failed to delete machine", res.error);
        setDeleteConfirmOpen(false);
      } else {
        toast("success", "Machine deleted", `${machineData.machine_id} has been permanently deleted.`);
        setDeleteConfirmOpen(false);
        router.push("/machines");
      }
    });
  };

  const handleCopy = (text: string, setter: (v: boolean) => void, label: string) => {
    if (!text) return;
    navigator.clipboard.writeText(text);
    setter(true);
    toast("info", `${label} Copied!`, `${label} copied to clipboard.`);
    setTimeout(() => setter(false), 2000);
  };

  return (
    <div className="flex flex-col gap-4 sm:gap-5 pb-20 md:pb-8 max-w-7xl mx-auto px-2 sm:px-4 md:px-6 w-full">

      {/* ═══════════ BREADCRUMB ═══════════ */}
      <Breadcrumb
        items={[
          { label: "Machines", href: "/machines" },
          { label: machineTitle },
        ]}
        homeHref="/dashboard"
      />

      {/* ═══════════ STATIC HEADER & NAVIGATION ZONE ═══════════ */}
      <div className="relative w-full flex flex-col gap-2.5 sm:gap-3">
        {/* HERO MACHINE BANNER */}
        <div className="rounded-xl sm:rounded-2xl border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] p-3 sm:p-4 md:p-5 shadow-2xs transition-all">
          {/* ── Mobile Layout (≤640px): Clean Mobile Hierarchy ── */}
          <div className="flex flex-col gap-2.5 sm:hidden">
            {/* Row 1: Icon + Title */}
            <div className="flex items-center gap-2.5 min-w-0">
              <motion.div
                whileTap={{ scale: 0.95 }}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-neutral-900 text-white shadow-2xs border border-neutral-800"
              >
                <ScissorLiftLogoIcon size={20} className="text-sky-400" />
              </motion.div>
              <h1
                className="text-[15px] font-extrabold text-[var(--color-ink)] tracking-tight truncate leading-tight flex-1"
                title={machineTitle}
              >
                {machineTitle}
              </h1>
            </div>

            {/* Row 2: Status Badges (Full width, side-by-side, no cramped wrapping) */}
            <div className="flex items-center gap-2 pt-2 border-t border-[var(--color-hairline)] overflow-x-auto flex-nowrap">
              <Badge
                variant={
                  machineData.health_status === "breakdown"
                    ? "overdue"
                    : machineData.health_status === "under_maintenance"
                    ? "warning"
                    : machineData.health_status === "spare"
                    ? "spare"
                    : "success"
                }
                dot
              >
                <span className="capitalize font-semibold text-[11px]">
                  {machineData.health_status === "breakdown"
                    ? "Breakdown"
                    : machineData.health_status === "under_maintenance"
                    ? "Under Maintenance"
                    : machineData.health_status === "spare"
                    ? "Spare"
                    : "Active"}
                </span>
              </Badge>
              <Badge
                variant={
                  machineData.status === "on_rent" || machineData.status === "rented"
                    ? "info"
                    : machineData.status === "under_maintenance"
                    ? "warning"
                    : "neutral"
                }
                dot
              >
                <span className="capitalize font-semibold text-[11px]">
                  {machineData.status === "on_rent" || machineData.status === "rented"
                    ? "On Rent"
                    : machineData.status === "under_maintenance"
                    ? "Under Maintenance"
                    : "Available"}
                </span>
              </Badge>
            </div>
          </div>

          {/* ── Desktop & Tablet Layout (≥641px): Full Width Multi-Col ── */}
          <div className="hidden sm:flex items-center justify-between gap-4">
            {/* Left: Scissor Lift Icon + Title + Status Badges */}
            <div className="flex items-center gap-3.5 min-w-0 flex-1">
              <motion.div
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.95 }}
                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-neutral-900 text-white shadow-2xs border border-neutral-800"
              >
                <ScissorLiftLogoIcon size={24} className="text-sky-400" />
              </motion.div>
              <div className="flex flex-col min-w-0 flex-1 gap-1">
                <h1
                  className="text-xl md:text-2xl font-extrabold text-[var(--color-ink)] tracking-tight truncate"
                  title={machineTitle}
                >
                  {machineTitle}
                </h1>
                {/* Health Status + Rent Status Badges */}
                <div className="flex flex-wrap items-center gap-2">
                  <Badge
                    variant={
                      machineData.health_status === "breakdown"
                        ? "overdue"
                        : machineData.health_status === "under_maintenance"
                        ? "warning"
                        : machineData.health_status === "spare"
                        ? "spare"
                        : "success"
                    }
                    dot
                  >
                    <span className="capitalize font-semibold text-xs">
                      {machineData.health_status === "breakdown"
                        ? "Breakdown"
                        : machineData.health_status === "under_maintenance"
                        ? "Under Maintenance"
                        : machineData.health_status === "spare"
                        ? "Spare"
                        : "Active"}
                    </span>
                  </Badge>
                  <Badge
                    variant={
                      machineData.status === "on_rent" || machineData.status === "rented"
                        ? "info"
                        : machineData.status === "under_maintenance"
                        ? "warning"
                        : "neutral"
                    }
                    dot
                  >
                    <span className="capitalize font-semibold text-xs">
                      {machineData.status === "on_rent" || machineData.status === "rented"
                        ? "On Rent"
                        : machineData.status === "under_maintenance"
                        ? "Under Maintenance"
                        : "Available"}
                    </span>
                  </Badge>
                </div>
              </div>
            </div>

            {/* Right: Actions for Desktop */}
            <div className="flex items-center gap-2 shrink-0">
              {allowDelete && (
                <Button
                  variant="destructive"
                  size="sm"
                  responsive
                  mobileIconOnly
                  icon={<AnimatedTrash size={14} />}
                  onClick={() => setDeleteConfirmOpen(true)}
                  disabled={isDeleting}
                  title="Delete Machine"
                  aria-label="Delete Machine"
                  className="h-8 px-2.5 sm:px-3 text-xs font-semibold gap-1.5"
                >
                  <span>Delete Machine</span>
                </Button>
              )}
            </div>
          </div>
        </div>

        {/* TAB NAVIGATION TOGGLE / NAVBAR */}
        <div className="flex items-center justify-between gap-2">
          <SegmentedToggle<"overview" | "running_hours" | "audit_trail">
            tone="surface"
            layoutIdPrefix="machine-detail-tab"
            ariaLabel="Machine details section switcher"
            items={[
              {
                id: "overview",
                label: "Basic Info",
                icon: (
                  <Info
                    className={`w-3.5 h-3.5 ${
                      activeTab === "overview" ? "text-sky-600 dark:text-sky-400" : ""
                    }`}
                  />
                ),
              },
              {
                id: "running_hours",
                label: "HMR",
                icon: (
                  <Clock
                    className={`w-3.5 h-3.5 ${
                      activeTab === "running_hours" ? "text-sky-600 dark:text-sky-400" : ""
                    }`}
                  />
                ),
              },
              ...(allowAuditView
                ? [
                    {
                      id: "audit_trail" as const,
                      label: "Audit",
                      icon: (
                        <Shield
                          className={`w-3.5 h-3.5 ${
                            activeTab === "audit_trail" ? "text-sky-600 dark:text-sky-400" : ""
                          }`}
                        />
                      ),
                    },
                  ]
                : []),
            ]}
            value={activeTab}
            onChange={handleTabChange}
            size="sm"
          />
        </div>
      </div>

      {/* ═══════════ KEPT-ALIVE DIRECTIONAL TAB PANELS ═══════════ */}
      <MotionTabGroup
        activeIndex={
          activeTab === "audit_trail" && allowAuditView
            ? 2
            : activeTab === "running_hours"
            ? 1
            : 0
        }
      >
        {/* ═══════════ TAB 1: BASIC INFO & CLIENT (ALL LIGHT DATA ON SAME SCREEN) ═══════════ */}
        {visitedTabs.overview && (
          <MotionTabPanel
            active={activeTab === "overview"}
            index={0}
            activeIndex={
              activeTab === "audit_trail" && allowAuditView
                ? 2
                : activeTab === "running_hours"
                ? 1
                : 0
            }
            className="flex flex-col gap-4 sm:gap-5"
          >
          {/* ═══════════ SECTION 1: BASIC INFO ═══════════ */}
        <Card padding="md" className="card-hover-system sm:p-6" data-hover-parent>
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--color-hairline)]">
            <div className="flex items-center gap-2">
              <AnimatedInfo size={16} className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
              <h3 className="text-sm sm:text-base font-bold text-[var(--color-ink)]">Basic Info</h3>
            </div>
            {allowEdit && (
              <Button
                variant="secondary"
                size="sm"
                icon={<AnimatedEdit size={12} className="text-[var(--color-ink)]" />}
                onClick={() => setInfoModalOpen(true)}
                title="Edit Machine Info"
                aria-label="Edit Machine Info"
                className="h-8 px-2.5 sm:px-3 text-xs font-semibold gap-1"
              >
                <span>Edit</span>
              </Button>
            )}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5 sm:gap-3.5 mt-3.5 text-xs sm:text-sm">
            {/* Machine ID */}
            <div className="flex flex-col p-2.5 sm:p-3 rounded-xl bg-[var(--color-hairline-soft-surface)]/60 border border-[var(--color-hairline)]">
              <div className="flex items-center justify-between gap-1 mb-0.5">
                <span className="text-[10px] font-bold text-[var(--color-mute)] uppercase tracking-wider">Machine ID</span>
                <button type="button" onClick={handleCopyMachineId} title="Copy Machine ID" className="text-[10px] text-[var(--color-mute)] hover:text-[var(--color-ink)] inline-flex items-center gap-0.5 cursor-pointer">
                  {copiedId ? <AnimatedCheck size={10} className="text-emerald-600" /> : <AnimatedCopy size={10} />}
                </button>
              </div>
              <span className="font-bold text-[var(--color-ink)] font-mono text-xs sm:text-sm">{machineData.machine_id}</span>
            </div>
            {/* Model */}
            <InfoCell
              label="Model"
              value={machineData.model || "—"}
              copyable={Boolean(machineData.model)}
              copied={copiedModel}
              onCopy={() => handleCopy(machineData.model || "", setCopiedModel, "Model")}
            />
            {/* Serial No */}
            <InfoCell
              label="Serial No"
              value={machineData.serial_number || "—"}
              mono
              copyable={Boolean(machineData.serial_number)}
              copied={copiedSerial}
              onCopy={() => handleCopy(machineData.serial_number || "", setCopiedSerial, "Serial Number")}
            />
            {/* Year of Mfg */}
            <InfoCell label="Year Of Mfg (YUM)" value={machineData.year_of_mfg || "—"} />
            {/* Manufacturer */}
            <InfoCell label="Manufacturer" value={machineData.manufacturer || "—"} />
            {/* HMR */}
            <div className="flex flex-col p-2.5 sm:p-3 rounded-xl bg-[var(--color-hairline-soft-surface)]/60 border border-[var(--color-hairline)]">
              <span className="text-[10px] font-bold text-[var(--color-mute)] uppercase tracking-wider mb-0.5">Hour Meter (HMR)</span>
              <span className="font-bold text-sky-600 dark:text-sky-400 font-mono text-xs sm:text-sm">{machineData.hour_meter ?? 0} hrs</span>
            </div>
            {/* Supervisors */}
            <div className="flex flex-col p-2.5 sm:p-3 rounded-xl bg-[var(--color-hairline-soft-surface)]/60 border border-[var(--color-hairline)]">
              <span className="text-[10px] font-bold text-[var(--color-mute)] uppercase tracking-wider mb-0.5">Supervisors</span>
              <div className="flex items-center justify-between gap-1.5 min-w-0">
                <span
                  className="font-bold text-[var(--color-ink)] text-xs sm:text-sm truncate"
                  title={assignedSupervisors.length > 0 ? assignedSupervisors.map((s) => s.full_name).join(", ") : undefined}
                >
                  {assignedSupervisors.length > 0 ? assignedSupervisors.map((s) => s.full_name).join(", ") : "—"}
                </span>
                {assignedSupervisors.length > 0 && (
                  <Badge variant="info" className="text-[10px] px-1.5 py-0 shrink-0">{assignedSupervisors.length}</Badge>
                )}
              </div>
            </div>
            {/* Operators */}
            <div className="flex flex-col p-2.5 sm:p-3 rounded-xl bg-[var(--color-hairline-soft-surface)]/60 border border-[var(--color-hairline)]">
              <span className="text-[10px] font-bold text-[var(--color-mute)] uppercase tracking-wider mb-0.5">Operators</span>
              <div className="flex items-center justify-between gap-1.5 min-w-0">
                <span
                  className="font-bold text-[var(--color-ink)] text-xs sm:text-sm truncate"
                  title={assignedOperators.length > 0 ? assignedOperators.map((o) => o.full_name).join(", ") : undefined}
                >
                  {assignedOperators.length > 0 ? assignedOperators.map((o) => o.full_name).join(", ") : "—"}
                </span>
                {assignedOperators.length > 0 && (
                  <Badge variant="warning" className="text-[10px] px-1.5 py-0 shrink-0">{assignedOperators.length}</Badge>
                )}
              </div>
            </div>
          </div>
        </Card>

      {/* ═══════════ SECTION 2: ASSIGNED SHIFT PERSONNEL ═══════════ */}
        <Card padding="md" className="card-hover-system sm:p-6" data-hover-parent>
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--color-hairline)]">
            <div className="flex items-center gap-2">
              <AnimatedUsers size={16} className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
              <h3 className="text-sm sm:text-base font-bold text-[var(--color-ink)]">
                Assigned Shift Personnel
              </h3>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4 mt-3.5">
            {/* Supervisors Panel */}
            <div
              data-hover-parent
              className="rounded-xl border border-[var(--color-hairline)] bg-[var(--color-hairline-soft-surface)]/40 p-3 sm:p-4 transition-colors"
            >
              <div className="flex items-center justify-between pb-2 mb-3 border-b border-[var(--color-hairline)]">
                <span className="text-xs font-bold text-[var(--color-ink)]">Supervisors ({assignedSupervisors.length})</span>
                {allowEdit && (
                  <Button
                    variant="secondary"
                    size="sm"
                    icon={<AnimatedEdit size={12} className="text-[var(--color-ink)]" />}
                    onClick={() => setSupervisorModalOpen(true)}
                    title="Edit Supervisor Assignments"
                    aria-label="Edit Supervisor Assignments"
                    className="h-7 px-2.5 text-xs font-semibold gap-1"
                  >
                    <span>Edit</span>
                  </Button>
                )}
              </div>
              {assignedSupervisors.length === 0 ? (
                <p className="text-xs text-[var(--color-mute)] italic py-4 text-center">No supervisors assigned</p>
              ) : (
                <div className="flex flex-col gap-2">
                  {assignedSupervisors.map((sup, idx) => (
                    <PersonnelCard key={`${sup.id || 'sup'}-${idx}`} person={sup} shiftIndex={idx + 1} color="teal" />
                  ))}
                </div>
              )}
            </div>

            {/* Operators Panel */}
            <div
              data-hover-parent
              className="rounded-xl border border-[var(--color-hairline)] bg-[var(--color-hairline-soft-surface)]/40 p-3 sm:p-4 transition-colors"
            >
              <div className="flex items-center justify-between pb-2 mb-3 border-b border-[var(--color-hairline)]">
                <span className="text-xs font-bold text-[var(--color-ink)]">Operators ({assignedOperators.length})</span>
                {allowPersonnelEdit && (
                  <Button
                    variant="secondary"
                    size="sm"
                    icon={<AnimatedEdit size={12} className="text-[var(--color-ink)]" />}
                    onClick={() => setOperatorModalOpen(true)}
                    title="Edit Operator Assignments"
                    aria-label="Edit Operator Assignments"
                    className="h-7 px-2.5 text-xs font-semibold gap-1"
                  >
                    <span>Edit</span>
                  </Button>
                )}
              </div>
              {assignedOperators.length === 0 ? (
                <p className="text-xs text-[var(--color-mute)] italic py-4 text-center">No operators assigned</p>
              ) : (
                <div className="flex flex-col gap-2">
                  {assignedOperators.map((op, idx) => (
                    <PersonnelCard key={`${op.id || 'op'}-${op.shift_code || idx}-${idx}`} person={op} shiftIndex={idx + 1} color="amber" />
                  ))}
                </div>
              )}
            </div>
          </div>
        </Card>

      {/* ═══════════ SECTION 3: CLIENT DETAILS ═══════════ */}
        <Card padding="md" className="card-hover-system sm:p-6" data-hover-parent>
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--color-hairline)]">
            <div className="flex items-center gap-2">
              <AnimatedBuilding size={16} className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
              <h3 className="text-sm sm:text-base font-bold text-[var(--color-ink)]">Client Details</h3>
              {clientCode && (
                <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-mono font-bold bg-sky-500/10 text-sky-600 dark:text-sky-400 border border-sky-500/20">
                  {clientCode}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5 sm:gap-2">
              {hasLinkedClient && (
                <a
                  href={mapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-1.5 h-8 px-2.5 sm:px-3 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] hover:bg-[var(--color-hairline-soft-surface)] text-[var(--color-ink)] text-xs font-semibold transition-colors shadow-2xs"
                  title="Open in Google Maps"
                  aria-label="Map Location"
                >
                  <MapPin size={13} className="text-sky-600 dark:text-sky-400 shrink-0" />
                  <span className="inline sm:hidden">Map</span>
                  <span className="hidden sm:inline">Map Location</span>
                </a>
              )}
              {client?.id && (
                <Link
                  href={`/clients/${client.id}`}
                  className="inline-flex items-center justify-center gap-1.5 h-8 px-2.5 sm:px-3 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] hover:bg-[var(--color-hairline-soft-surface)] text-[var(--color-ink)] text-xs font-semibold transition-colors shadow-2xs"
                  title="View Client Details"
                  aria-label="View Client Details"
                >
                  <ExternalLink size={13} className="text-[var(--color-mute)] shrink-0" />
                  <span className="inline sm:hidden">Details</span>
                  <span className="hidden sm:inline">Client Details</span>
                </Link>
              )}
              {allowEdit && (
                <Button
                  variant="secondary"
                  size="sm"
                  icon={<AnimatedEdit size={12} className="text-[var(--color-ink)]" />}
                  onClick={() => setClientModalOpen(true)}
                  title="Edit Client Assignment"
                  aria-label="Edit Client Assignment"
                  className="h-8 px-2.5 sm:px-3 text-xs font-semibold gap-1"
                >
                  <span>Edit</span>
                </Button>
              )}
            </div>
          </div>

          {hasLinkedClient ? (
            <div className="flex flex-col gap-3.5 sm:gap-4 mt-3.5 text-xs sm:text-sm">
              <div className="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-3 gap-2 sm:gap-3.5">
                {/* Client Name */}
                <div className="flex flex-col p-2.5 sm:p-3 rounded-xl bg-[var(--color-hairline-soft-surface)]/60 border border-[var(--color-hairline)] min-w-0">
                  <span className="text-[10px] font-bold text-[var(--color-mute)] uppercase tracking-wider mb-0.5 truncate">CLIENT NAME</span>
                  <p className="font-bold text-[var(--color-ink)] text-xs sm:text-sm truncate" title={clientCompanyName}>{clientCompanyName}</p>
                  {activeRental?.contract_number && (
                    <span className="inline-block mt-1 font-mono text-[10px] sm:text-[11px] text-sky-600 dark:text-sky-400 font-bold bg-sky-500/10 px-1.5 py-0.5 rounded self-start border border-sky-500/20 truncate max-w-full" title={`Contract: ${activeRental.contract_number}`}>
                      Contract: {activeRental.contract_number}
                    </span>
                  )}
                </div>
                {/* Contact Person */}
                <InfoCell label="Contact Person" value={clientContactPerson || "—"} />
                {/* Contact Mobile */}
                <div className="flex flex-col p-2.5 sm:p-3 rounded-xl bg-[var(--color-hairline-soft-surface)]/60 border border-[var(--color-hairline)] min-w-0">
                  <span className="text-[10px] font-bold text-[var(--color-mute)] uppercase tracking-wider mb-0.5 truncate">Contact Mobile</span>
                  {clientPhone ? (
                    <a href={`tel:${clientPhone}`} className="font-semibold text-[var(--color-link)] hover:underline inline-flex items-center gap-1.5 text-xs sm:text-sm font-mono min-w-0" title={clientPhone}>
                      <AnimatedPhone size={13} className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{clientPhone}</span>
                    </a>
                  ) : <p className="text-[var(--color-mute)] text-xs sm:text-sm">—</p>}
                </div>
                {/* Email */}
                {clientEmail && (
                  <div className="flex flex-col p-2.5 sm:p-3 rounded-xl bg-[var(--color-hairline-soft-surface)]/60 border border-[var(--color-hairline)] min-w-0">
                    <span className="text-[10px] font-bold text-[var(--color-mute)] uppercase tracking-wider mb-0.5 truncate">Contact Email</span>
                    <a href={`mailto:${clientEmail}`} className="font-medium text-[var(--color-link)] hover:underline inline-flex items-center gap-1.5 text-xs sm:text-sm min-w-0" title={clientEmail}>
                      <AnimatedMail size={13} className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{clientEmail}</span>
                    </a>
                  </div>
                )}
                {/* City & State */}
                <InfoCell label="City & State" value={clientLocation || "—"} />
                {/* GSTIN */}
                {clientGstin && userRole !== "operator" && (
                  <CopyableInfoCell label="GSTIN" value={clientGstin} mono copied={copiedGstin} onCopy={() => handleCopy(clientGstin, setCopiedGstin, "GSTIN")} />
                )}
                {/* PAN */}
                {clientPan && userRole !== "operator" && (
                  <CopyableInfoCell label="PAN Number" value={clientPan} mono copied={copiedPan} onCopy={() => handleCopy(clientPan, setCopiedPan, "PAN")} />
                )}
              </div>

              {/* Site Location */}
              <CopyableInfoCell label="SITE LOCATION" value={fullSiteAddress || "—"} full copied={copiedAddress} onCopy={() => handleCopy(fullSiteAddress, setCopiedAddress, "Address")} />

              {/* Billing Address */}
              {isBillingAddressDifferent && (billingAddress || billingCity) && userRole !== "operator" && (
                <CopyableInfoCell label="Billing Address" value={fullBillingAddress || "—"} full copied={copiedBillingAddress} onCopy={() => handleCopy(fullBillingAddress, setCopiedBillingAddress, "Billing Address")} />
              )}

              {/* Rental Contract */}
              {activeRental && userRole !== "operator" && (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 p-2.5 sm:p-3 rounded-xl bg-[var(--color-hairline-soft-surface)]/60 border border-[var(--color-hairline)]">
                  <div>
                    <span className="text-[10px] text-[var(--color-mute)] font-bold uppercase block mb-0.5">Rental Start</span>
                    <span className="font-semibold text-xs sm:text-sm text-[var(--color-ink)]">{formatDate(activeRental.start_date)}</span>
                  </div>
                  <div>
                    <span className="text-[10px] text-[var(--color-mute)] font-bold uppercase block mb-0.5">Rental End</span>
                    <span className="font-semibold text-xs sm:text-sm text-[var(--color-ink)]">{formatDate(activeRental.end_date)}</span>
                  </div>
                  {canViewRates && (
                    <div className="col-span-2 sm:col-span-1">
                      <span className="text-[10px] text-[var(--color-mute)] font-bold uppercase block mb-0.5">Rental Rate</span>
                      <span className="font-bold text-xs sm:text-sm text-emerald-600 dark:text-emerald-400">
                        ₹{(activeRental.monthly_rate || activeRental.rental_rate || 0).toLocaleString("en-IN")} / {activeRental.rate_unit || "month"}
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="py-8 text-center bg-[var(--color-hairline-soft-surface)]/30 rounded-xl border border-dashed border-[var(--color-hairline)] mt-3 p-4">
              <AnimatedBuilding size={32} className="w-8 h-8 text-[var(--color-mute)] mx-auto mb-2 opacity-50" />
              <p className="font-bold text-[var(--color-ink)] text-xs sm:text-sm">No Client Assigned</p>
              <p className="text-xs text-[var(--color-mute)] mt-1 max-w-sm mx-auto">This machine is currently available in the fleet inventory.</p>
              {allowEdit && (
                <div className="mt-4">
                  <Button onClick={() => setClientModalOpen(true)} variant="secondary" size="sm">
                    Assign Client
                  </Button>
                </div>
              )}
            </div>
          )}
        </Card>
          </MotionTabPanel>
        )}

        {/* ═══════════ TAB 2: HOURS METER LOGS (HEAVY DATA FETCH LAZY LOADED) ═══════════ */}
        {visitedTabs.running_hours && (
          <MotionTabPanel
            active={activeTab === "running_hours"}
            index={1}
            activeIndex={
              activeTab === "audit_trail" && allowAuditView
                ? 2
                : activeTab === "running_hours"
                ? 1
                : 0
            }
          >
            <Suspense fallback={<HMRSkeleton />}>
              <HMRTab machineId={machineData.id} />
            </Suspense>
          </MotionTabPanel>
        )}

        {/* ═══════════ TAB 3: AUDIT TRAIL (LAZY LOADED ON DEMAND) ═══════════ */}
        {allowAuditView && visitedTabs.audit_trail && (
          <MotionTabPanel
            active={activeTab === "audit_trail"}
            index={2}
            activeIndex={
              activeTab === "audit_trail" && allowAuditView
                ? 2
                : activeTab === "running_hours"
                ? 1
                : 0
            }
          >
            <Suspense fallback={<AuditSkeleton />}>
              <AuditTab machineId={machineData.id} isAdmin={allowAuditView} machine={machineData} />
            </Suspense>
          </MotionTabPanel>
        )}
      </MotionTabGroup>

      {/* ═══════════ DEDICATED SEPARATE DIALOGS (mounted only when open) ═══════════ */}
      {allowEdit && infoModalOpen && (
        <MachineInfoModal
          isOpen={infoModalOpen}
          onClose={() => setInfoModalOpen(false)}
          machine={machineData}
          onMachineUpdated={handleMachineUpdated}
        />
      )}
      {allowSupervisorEdit && supervisorModalOpen && (
        <MachineSupervisorModal
          isOpen={supervisorModalOpen}
          onClose={() => setSupervisorModalOpen(false)}
          machine={machineData}
          supervisors={supervisors && supervisors.length > 0 ? supervisors : undefined}
          userRole={userRole}
          onMachineUpdated={handleMachineUpdated}
        />
      )}
      {allowPersonnelEdit && operatorModalOpen && (
        <AssignOperatorDrawer
          isOpen={operatorModalOpen}
          onClose={() => setOperatorModalOpen(false)}
          machine={machineData}
          userRole={userRole}
          userId={currentUserId}
          onMachineUpdated={handleMachineUpdated}
        />
      )}
      {allowClientEdit && clientModalOpen && (
        <MachineClientModal
          isOpen={clientModalOpen}
          onClose={() => setClientModalOpen(false)}
          machine={machineData}
          clients={clients}
          onMachineUpdated={handleMachineUpdated}
        />
      )}

      {/* Delete Confirmation */}
      <ConfirmationDialog
        isOpen={deleteConfirmOpen}
        onClose={() => setDeleteConfirmOpen(false)}
        onConfirm={handleDeleteMachine}
        title="Delete Machine"
        description={`Are you sure you want to permanently delete machine ${machineData.machine_id} (${machineData.model || "Unknown Model"})? This action cannot be undone and will remove related logs.`}
        confirmLabel="Delete Machine"
        cancelLabel="Keep Machine"
        variant="danger"
        loading={isDeleting}
      />
    </div>
  );
}

// ─── Reusable Sub-Components ───

function InfoCell({
  label,
  value,
  mono,
  copyable,
  copied,
  onCopy,
}: {
  label: string;
  value: string;
  mono?: boolean;
  copyable?: boolean;
  copied?: boolean;
  onCopy?: () => void;
}) {
  return (
    <div className="flex flex-col p-2.5 sm:p-3 rounded-xl bg-[var(--color-hairline-soft-surface)]/60 border border-[var(--color-hairline)] min-w-0">
      <div className="flex items-center justify-between gap-1 mb-0.5 min-w-0">
        <span className="text-[10px] font-bold text-[var(--color-mute)] uppercase tracking-wider truncate">{label}</span>
        {copyable && onCopy && value && value !== "—" && (
          <button
            type="button"
            onClick={onCopy}
            title={`Copy ${label}`}
            className="text-[10px] text-[var(--color-mute)] hover:text-[var(--color-ink)] inline-flex items-center gap-0.5 cursor-pointer p-0.5 -mr-0.5 rounded transition-colors shrink-0"
          >
            {copied ? <AnimatedCheck size={10} className="text-emerald-600" /> : <AnimatedCopy size={10} />}
          </button>
        )}
      </div>
      <span className={`font-bold text-[var(--color-ink)] text-xs sm:text-sm truncate ${mono ? "font-mono" : ""}`} title={value}>{value}</span>
    </div>
  );
}

function CopyableInfoCell({ label, value, mono, full, copied, onCopy }: { label: string; value: string; mono?: boolean; full?: boolean; copied: boolean; onCopy: () => void }) {
  return (
    <div className={`flex flex-col p-2.5 sm:p-3 rounded-xl bg-[var(--color-hairline-soft-surface)]/60 border border-[var(--color-hairline)] min-w-0 ${full ? "" : ""}`}>
      <div className="flex items-center justify-between gap-1 mb-0.5 min-w-0">
        <span className="text-[10px] font-bold text-[var(--color-mute)] uppercase tracking-wider truncate">{label}</span>
        <button type="button" onClick={onCopy} title={copied ? "Copied!" : `Copy ${label}`} className="p-1 -mr-1 -mt-0.5 rounded-md text-[var(--color-mute)] hover:text-[var(--color-ink)] hover:bg-[var(--color-hairline-soft-surface)] inline-flex items-center justify-center cursor-pointer transition-colors shrink-0">
          {copied ? <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
        </button>
      </div>
      <p className={`font-semibold text-[var(--color-ink)] text-xs sm:text-sm leading-relaxed ${full ? "break-words" : "truncate"} ${mono ? "font-mono" : ""}`} title={value}>{value}</p>
    </div>
  );
}

function getShortShiftLabel(person: PersonnelPick, fallbackIndex: number): string {
  if (person.shift_code) {
    const code = person.shift_code.trim();
    return code.toLowerCase().startsWith("shift") ? code : `Shift ${code}`;
  }
  if (person.shift_name) {
    const cleaned = person.shift_name.replace(/\s*\(.*?\)/g, "").trim();
    if (cleaned) return cleaned;
  }
  return `Shift ${fallbackIndex}`;
}

function PersonnelCard({ person, shiftIndex, color }: { person: PersonnelPick; shiftIndex: number; color: "teal" | "amber" }) {
  const isTeal = color === "teal";
  const badgeClasses = isTeal
    ? "text-teal-700 dark:text-teal-300 bg-teal-500/10 border-teal-500/25"
    : "text-amber-700 dark:text-amber-300 bg-amber-500/10 border-amber-500/25";

  const shiftLabel = getShortShiftLabel(person, shiftIndex);

  return (
    <div
      data-hover-parent
      className="flex items-center justify-between p-2 sm:p-2.5 rounded-xl bg-[var(--color-canvas-elevated)] border border-[var(--color-hairline)] gap-2 transition-colors"
    >
      {/* Left side: Name, Shift badge, Shift time */}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="font-bold text-xs sm:text-sm text-[var(--color-ink)] truncate max-w-[170px] sm:max-w-none" title={person.full_name}>
            {person.full_name}
          </span>
          <span className={`text-[9px] font-bold px-1.5 py-0.5 leading-none rounded border ${badgeClasses} shrink-0 font-mono`}>
            {shiftLabel}
          </span>
        </div>
        <div className="flex items-center gap-1.5 text-[10.5px] font-medium text-[var(--color-mute)] mt-0.5">
          <AnimatedClock size={11} className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <span className="font-mono text-[var(--color-ink)] font-semibold">
            {person.shift_start_time && person.shift_end_time
              ? `${String(person.shift_start_time).slice(0, 5)} - ${String(person.shift_end_time).slice(0, 5)}`
              : person.shift_time || (isTeal ? "08:00 AM - 08:00 PM" : "08:00 AM - 04:00 PM")}
          </span>
        </div>
      </div>

      {/* Right side: Single compact layout for call & email */}
      {(person.phone || person.email) && (
        <div className="inline-flex items-center rounded-lg border border-[var(--color-hairline)] bg-[var(--color-canvas)] p-0.5 shrink-0 shadow-xs">
          {person.phone && (
            <a
              href={`tel:${person.phone}`}
              title={`Call ${person.full_name} (${person.phone})`}
              aria-label={`Call ${person.full_name}`}
              className="p-1 rounded-md text-[var(--color-mute)] hover:text-emerald-600 dark:hover:text-emerald-400 hover:bg-emerald-500/10 transition-colors inline-flex items-center justify-center cursor-pointer"
            >
              <AnimatedPhone size={13} className="w-3.5 h-3.5" />
            </a>
          )}
          {person.phone && person.email && (
            <div className="h-3.5 w-px bg-[var(--color-hairline)] my-auto mx-0.5" />
          )}
          {person.email && (
            <a
              href={`mailto:${person.email}`}
              title={`Email ${person.full_name} (${person.email})`}
              aria-label={`Email ${person.full_name}`}
              className="p-1 rounded-md text-[var(--color-mute)] hover:text-sky-600 dark:hover:text-sky-400 hover:bg-sky-500/10 transition-colors inline-flex items-center justify-center cursor-pointer"
            >
              <AnimatedMail size={13} className="w-3.5 h-3.5" />
            </a>
          )}
        </div>
      )}
    </div>
  );
}
