/**
 * ReachInternational Machine Card Action Drawer View Model
 *
 * Canonical, platform-independent view-model shared by Web (`apps/web`) and
 * Native Mobile (`apps/mobile`) for the `/machines` card 3-dot action drawer.
 * Mirrors `buildShiftDrawerViewModel` in `./operations-roster.ts` so headers,
 * top-right status badges, metadata summary cards, contextual banners, quick
 * actions, card-type-specific primary CTAs, and RBAC-gated management actions
 * remain 100% consistent across every machine card type and both platforms.
 *
 * Zero React, Supabase, or platform API dependencies (Hermes & RSC safe).
 */

import {
  splitDrawerSubtitle,
  type ActionDrawerConfig,
  type ActionDrawerIconName,
  type ActionDrawerSection,
  type ActionDrawerTone,
} from './action-drawer.ts';

// ─── Types ───────────────────────────────────────────────────────────────────

export type MachineHealthKey = 'active' | 'spare' | 'under_maintenance' | 'breakdown';
export type MachineRentalKey = 'available' | 'rented';
export type MachineDrawerBadgeVariant =
  | 'success'
  | 'warning'
  | 'error'
  | 'info'
  | 'neutral'
  | 'spare';
export type MachineDrawerBadgeStatus =
  | 'active'
  | 'spare'
  | 'under_maintenance'
  | 'breakdown'
  | 'rented'
  | 'available';

export type MachineDrawerActionKind =
  | 'update_status'
  | 'edit_machine'
  | 'assign_supervisor'
  | 'assign_operator'
  | 'assign_client'
  | 'change_client'
  | 'log_entry'
  | 'view_logs'
  | 'view_audit'
  | 'view_details'
  | 'delete_machine';

export interface MachineDrawerMachineInput {
  id: string;
  machine_id?: string | null;
  machine_code?: string | null;
  model?: string | null;
  machine_name?: string | null;
  serial_number?: string | null;
  manufacturer?: string | null;
  year_of_mfg?: string | number | null;
  status?: string | null;
  health_status?: string | null;
  hour_meter?: number | null;
  client?: { company_name?: string | null; code?: string | null } | null;
  customer_name?: string | null;
  worksite_name?: string | null;
  supervisors?: Array<{ id?: string; full_name?: string | null } | null> | null;
  operators?: Array<{ id?: string; full_name?: string | null } | null> | null;
  current_supervisor?: { id?: string; full_name?: string | null } | null;
  current_operator?: { id?: string; full_name?: string | null } | null;
  assigned_operator_name?: string | null;
}

export interface MachineDrawerOptions {
  isOperatorView?: boolean;
  canEditSpecs?: boolean;
  canUpdateStatus?: boolean;
  canAssignSupervisor?: boolean;
  canAssignOperator?: boolean;
  canAssignClient?: boolean;
  canViewAudit?: boolean;
  canDelete?: boolean;
  canLogEntry?: boolean;
  /** Handler presence flags so the drawer never mounts dead action buttons. */
  hasEditHandler?: boolean;
  hasUpdateStatusHandler?: boolean;
  hasAssignSupervisorHandler?: boolean;
  hasAssignOperatorHandler?: boolean;
  hasAssignClientHandler?: boolean;
  hasLogsHandler?: boolean;
  hasAuditHandler?: boolean;
  hasDetailsHandler?: boolean;
  hasLogEntryHandler?: boolean;
  hasDeleteHandler?: boolean;
}

export interface MachineDrawerActionItem {
  kind: MachineDrawerActionKind;
  label: string;
  tone: 'default' | 'primary' | 'danger';
}

export interface MachineDrawerBanner {
  tone: 'error' | 'warning' | 'info';
  text: string;
}

export interface MachineDrawerViewModel {
  machineCode: string;
  title: string;
  subtitle: string | null;
  menuTargetLabel: string;
  healthKey: MachineHealthKey;
  rentalKey: MachineRentalKey;
  isOperatorView: boolean;
  /** Single primary status badge rendered at the top right beside the close button. */
  badgeLabel: string;
  badgeVariant: MachineDrawerBadgeVariant;
  badgeStatus: MachineDrawerBadgeStatus;
  /** Secondary health & rental labels rendered inside the summary card. */
  healthLabel: string;
  healthBadgeVariant: MachineDrawerBadgeVariant;
  rentalLabel: string;
  rentalBadgeVariant: 'info' | 'neutral';
  /** Clean metadata card values. */
  hmrValue: string;
  secondaryMetaLabel: 'HEALTH' | 'RENTAL';
  secondaryMetaValue: string;
  secondaryMetaTone: MachineDrawerBadgeVariant;
  clientLabel: 'CLIENT' | 'WORKSITE';
  clientValue: string;
  /** Subtle contextual status banner for non-active health states (breakdown/maintenance/spare). */
  statusBanner: MachineDrawerBanner | null;
  /** 2-column hairline quick-access record actions (Running Logs + Audit Trail / View Details). */
  quickActions: MachineDrawerActionItem[];
  /** Additional machine management actions (excludes the promoted primary CTA to avoid duplicates). */
  manageActions: MachineDrawerActionItem[];
  /** Single card-type-appropriate soft-blue primary CTA. */
  primaryAction: MachineDrawerActionItem | null;
  /** Admin-only delete row (rendered cleanly separated from the Cancel button). */
  deleteAction: MachineDrawerActionItem | null;
}

// ─── Internal Helpers ────────────────────────────────────────────────────────

function cleanText(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function normalizeMachineHealthKey(value?: string | null): MachineHealthKey {
  const normalized = (cleanText(value) ?? 'active').toLowerCase().replace(/[\s-]+/g, '_');
  if (normalized === 'breakdown') return 'breakdown';
  if (normalized === 'under_maintenance' || normalized === 'maintenance') return 'under_maintenance';
  if (normalized === 'spare') return 'spare';
  return 'active';
}

export function normalizeMachineRentalKey(value?: string | null): MachineRentalKey {
  const normalized = (cleanText(value) ?? 'available').toLowerCase().replace(/[\s-]+/g, '_');
  return normalized === 'rented' ? 'rented' : 'available';
}

function formatHourMeterValue(hourMeter: number | null | undefined): string {
  const num = Number(hourMeter);
  const safe = Number.isFinite(num) && num >= 0 ? num : 0;
  return `${safe} hrs`;
}

// ─── View Model Builder ──────────────────────────────────────────────────────

/**
 * Resolves the complete machine action drawer state for every machine card type:
 * - Breakdown (Rented / Available)
 * - Under Maintenance (Rented / Available)
 * - Spare (Available / Rented)
 * - Active + Rented
 * - Active + Available
 * - Operator Assigned View (read/log scoped)
 */
export function buildMachineDrawerViewModel(
  machine: MachineDrawerMachineInput,
  options: MachineDrawerOptions = {}
): MachineDrawerViewModel {
  const isOperatorView = Boolean(options.isOperatorView);
  const canEditSpecs = !isOperatorView && Boolean(options.canEditSpecs);
  const canUpdateStatus = !isOperatorView && Boolean(options.canUpdateStatus);
  const canAssignSupervisor = !isOperatorView && Boolean(options.canAssignSupervisor);
  const canAssignOperator = !isOperatorView && Boolean(options.canAssignOperator);
  const canAssignClient = !isOperatorView && Boolean(options.canAssignClient);
  const canViewAudit = !isOperatorView && Boolean(options.canViewAudit);
  const canDelete = !isOperatorView && Boolean(options.canDelete);
  const canLogEntry = Boolean(options.canLogEntry);

  const hasEdit = canEditSpecs && Boolean(options.hasEditHandler);
  const hasUpdateStatus =
    (canUpdateStatus && Boolean(options.hasUpdateStatusHandler)) ||
    (canEditSpecs && Boolean(options.hasEditHandler));
  const hasAssignSupervisor = canAssignSupervisor && Boolean(options.hasAssignSupervisorHandler);
  const hasAssignOperator = canAssignOperator && Boolean(options.hasAssignOperatorHandler);
  const hasAssignClient = canAssignClient && Boolean(options.hasAssignClientHandler);
  const hasLogs = Boolean(options.hasLogsHandler);
  const hasAudit = canViewAudit && Boolean(options.hasAuditHandler);
  const hasDetails = Boolean(options.hasDetailsHandler);
  const hasLogEntry = isOperatorView && canLogEntry && Boolean(options.hasLogEntryHandler);
  const hasDelete = canDelete && Boolean(options.hasDeleteHandler);

  const healthKey = normalizeMachineHealthKey(machine.health_status);
  const rentalKey = normalizeMachineRentalKey(machine.status);

  const machineCode =
    cleanText(machine.machine_id) ??
    cleanText(machine.machine_code) ??
    cleanText(machine.id) ??
    '—';
  const modelName = cleanText(machine.model) ?? cleanText(machine.machine_name);
  const serialNumber = cleanText(machine.serial_number);

  const title = modelName ?? machineCode;
  const subtitleParts: string[] = [];
  if (machineCode !== '—' && machineCode.toLowerCase() !== title.toLowerCase()) {
    subtitleParts.push(machineCode);
  }
  if (serialNumber && serialNumber.toLowerCase() !== title.toLowerCase()) {
    const hasPrefix = /^(sn|s\/n)[\s:-]/i.test(serialNumber);
    subtitleParts.push(hasPrefix ? serialNumber : `S/N: ${serialNumber}`);
  }
  const subtitle = subtitleParts.length > 0 ? subtitleParts.join(' · ') : null;
  const menuTargetLabel = modelName && machineCode !== '—' ? `${machineCode} (${modelName})` : title;

  const healthMeta: Record<
    MachineHealthKey,
    { label: string; variant: MachineDrawerBadgeVariant; status: MachineDrawerBadgeStatus }
  > = {
    active: { label: 'Active', variant: 'success', status: 'active' },
    spare: { label: 'Spare', variant: 'spare', status: 'spare' },
    under_maintenance: {
      label: 'Maintenance',
      variant: 'warning',
      status: 'under_maintenance',
    },
    breakdown: { label: 'Breakdown', variant: 'error', status: 'breakdown' },
  };

  const health = healthMeta[healthKey];
  const rentalLabel = rentalKey === 'rented' ? 'Rented' : 'Available';
  const rentalBadgeVariant: 'info' | 'neutral' = rentalKey === 'rented' ? 'info' : 'neutral';

  // Header top-right badge reflects the most critical identifying status for the card.
  let badgeLabel: string;
  let badgeVariant: MachineDrawerBadgeVariant;
  let badgeStatus: MachineDrawerBadgeStatus;
  let secondaryMetaLabel: 'HEALTH' | 'RENTAL';
  let secondaryMetaValue: string;
  let secondaryMetaTone: MachineDrawerBadgeVariant;

  if (healthKey === 'active') {
    badgeLabel = rentalLabel;
    badgeVariant = rentalBadgeVariant;
    badgeStatus = rentalKey;
    secondaryMetaLabel = 'HEALTH';
    secondaryMetaValue = health.label;
    secondaryMetaTone = health.variant;
  } else {
    badgeLabel = health.label;
    badgeVariant = health.variant;
    badgeStatus = health.status;
    secondaryMetaLabel = 'RENTAL';
    secondaryMetaValue = rentalLabel;
    secondaryMetaTone = rentalBadgeVariant;
  }

  let statusBanner: MachineDrawerBanner | null = null;
  if (healthKey === 'breakdown') {
    statusBanner = {
      tone: 'error',
      text:
        rentalKey === 'rented'
          ? 'Breakdown reported at client site'
          : 'Breakdown — machine out of service',
    };
  } else if (healthKey === 'under_maintenance') {
    statusBanner = {
      tone: 'warning',
      text:
        rentalKey === 'rented'
          ? 'Under maintenance at client site'
          : 'Scheduled maintenance in progress',
    };
  } else if (healthKey === 'spare') {
    statusBanner = {
      tone: 'info',
      text:
        rentalKey === 'rented'
          ? 'Spare unit currently deployed'
          : 'Standby spare unit ready to deploy',
    };
  }

  const rawClient =
    cleanText(machine.client?.company_name) ?? cleanText(machine.customer_name);
  const clientLabel: 'CLIENT' | 'WORKSITE' = isOperatorView ? 'WORKSITE' : 'CLIENT';
  const clientValue = isOperatorView
    ? cleanText(machine.worksite_name) ?? rawClient ?? 'Unassigned'
    : rawClient ?? 'Available in Yard';

  // ── Quick Actions (2-column hairline cards) ──
  const quickActions: MachineDrawerActionItem[] = [];
  if (hasLogs) {
    quickActions.push({ kind: 'view_logs', label: 'Running Logs', tone: 'default' });
  }
  if (hasAudit) {
    quickActions.push({ kind: 'view_audit', label: 'Audit Trail', tone: 'default' });
  } else if (hasDetails) {
    quickActions.push({ kind: 'view_details', label: 'View Details', tone: 'default' });
  }

  // ── Card-Type-Specific Primary Action ──
  const updateStatusKind: MachineDrawerActionKind =
    canUpdateStatus && options.hasUpdateStatusHandler ? 'update_status' : 'edit_machine';
  const clientActionKind: MachineDrawerActionKind =
    rentalKey === 'rented' ? 'change_client' : 'assign_client';
  const clientActionLabel =
    rentalKey === 'rented'
      ? 'Change Client'
      : healthKey === 'spare'
        ? 'Deploy to Client'
        : 'Assign Client';

  const makePrimaryCandidate = (
    kind: MachineDrawerActionKind
  ): MachineDrawerActionItem | null => {
    switch (kind) {
      case 'log_entry':
        return hasLogEntry ? { kind: 'log_entry', label: 'Log Entry', tone: 'primary' } : null;
      case 'update_status':
        return hasUpdateStatus
          ? { kind: updateStatusKind, label: 'Update Status', tone: 'primary' }
          : null;
      case 'assign_operator':
        return hasAssignOperator
          ? { kind: 'assign_operator', label: 'Assign Operator', tone: 'primary' }
          : null;
      case 'assign_client':
      case 'change_client':
        return hasAssignClient
          ? { kind: clientActionKind, label: clientActionLabel, tone: 'primary' }
          : null;
      case 'assign_supervisor':
        return hasAssignSupervisor
          ? { kind: 'assign_supervisor', label: 'Assign Supervisor', tone: 'primary' }
          : null;
      case 'edit_machine':
        return hasEdit ? { kind: 'edit_machine', label: 'Edit Machine', tone: 'primary' } : null;
      default:
        return null;
    }
  };

  let priorityOrder: MachineDrawerActionKind[];
  if (isOperatorView) {
    priorityOrder = ['log_entry'];
  } else if (healthKey === 'breakdown' || healthKey === 'under_maintenance') {
    priorityOrder = [
      'update_status',
      rentalKey === 'rented' ? 'assign_operator' : 'assign_client',
      rentalKey === 'rented' ? 'change_client' : 'assign_operator',
      'assign_supervisor',
    ];
  } else if (healthKey === 'spare' && rentalKey === 'available') {
    priorityOrder = ['assign_client', 'assign_operator', 'edit_machine', 'update_status'];
  } else if (rentalKey === 'rented') {
    priorityOrder = ['assign_operator', 'change_client', 'edit_machine', 'update_status'];
  } else {
    // Active + Available
    priorityOrder = ['assign_client', 'assign_operator', 'edit_machine', 'update_status'];
  }

  let primaryAction: MachineDrawerActionItem | null = null;
  for (const candidate of priorityOrder) {
    const resolved = makePrimaryCandidate(candidate);
    if (resolved) {
      primaryAction = resolved;
      break;
    }
  }

  // ── Management Actions (remaining authorized items; avoids duplicating primaryAction) ──
  const manageActions: MachineDrawerActionItem[] = [];
  if (!isOperatorView) {
    const primaryOpensEditor =
      primaryAction?.kind === 'edit_machine' || primaryAction?.kind === 'update_status';

    if (!primaryOpensEditor) {
      if (hasEdit) {
        manageActions.push({ kind: 'edit_machine', label: 'Edit Machine', tone: 'default' });
      } else if (canUpdateStatus && options.hasUpdateStatusHandler) {
        manageActions.push({ kind: 'update_status', label: 'Update Status', tone: 'default' });
      }
    }

    if (hasAssignSupervisor && primaryAction?.kind !== 'assign_supervisor') {
      manageActions.push({
        kind: 'assign_supervisor',
        label: 'Assign Supervisor',
        tone: 'default',
      });
    }

    if (hasAssignOperator && primaryAction?.kind !== 'assign_operator') {
      manageActions.push({
        kind: 'assign_operator',
        label: 'Assign Operator',
        tone: 'default',
      });
    }

    const primaryIsClient =
      primaryAction?.kind === 'assign_client' || primaryAction?.kind === 'change_client';
    if (hasAssignClient && !primaryIsClient) {
      manageActions.push({
        kind: clientActionKind,
        label: clientActionLabel,
        tone: 'default',
      });
    }
  }

  const deleteAction: MachineDrawerActionItem | null = hasDelete
    ? { kind: 'delete_machine', label: 'Delete Machine', tone: 'danger' }
    : null;

  return {
    machineCode,
    title,
    subtitle,
    menuTargetLabel,
    healthKey,
    rentalKey,
    isOperatorView,
    badgeLabel,
    badgeVariant,
    badgeStatus,
    healthLabel: health.label,
    healthBadgeVariant: health.variant,
    rentalLabel,
    rentalBadgeVariant,
    hmrValue: formatHourMeterValue(machine.hour_meter),
    secondaryMetaLabel,
    secondaryMetaValue,
    secondaryMetaTone,
    clientLabel,
    clientValue,
    statusBanner,
    quickActions,
    manageActions,
    primaryAction,
    deleteAction,
  };
}

function collectUniqueNameList(
  list?: Array<{ id?: string; full_name?: string | null } | null> | null,
  fallback?: { id?: string; full_name?: string | null } | null,
  fallbackName?: string | null
): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  const push = (raw?: string | null) => {
    const cleaned = cleanText(raw);
    if (!cleaned) return;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    names.push(cleaned);
  };
  if (Array.isArray(list) && list.length > 0) {
    for (const item of list) push(item?.full_name);
  }
  if (names.length === 0 && fallback?.full_name) {
    push(fallback.full_name);
  }
  if (names.length === 0 && fallbackName) {
    push(fallbackName);
  }
  return names;
}

/**
 * Pure adapter mapping any machine card (breakdown, maintenance, spare, rented,
 * available, or operator view) onto the universal {@link ActionDrawerConfig} contract
 * consumed by both Web and Native `<ActionDrawer />`.
 *
 * Machine Drawer Layout (100% Web & Native parity):
 * - Header Row 1: `[Model] · [S/N: ...]` (left) + `[Close ×]` (right, no avatar icon)
 * - Header Row 2: `[Machine ID chip]` (left) + `[Health Badge] [Rental Badge]` (right)
 * - No alert banner
 * - Metadata card: `SUPERVISOR` (left, vertical list) | `OPERATOR` (right, vertical list), bottom `CLIENT` (or `WORKSITE`)
 * - `RECORDS`: `Running Logs` | `Audit Trail` (or `View Details`)
 * - `MANAGE MACHINE`: 2x2 grid (`Assign Supervisor` | `Assign Operator` / `Change|Assign Client` | `Update Machine|Status`)
 * - Bottom separate rows: red-shaded `Delete Machine` (admin-only) + soft-red `Cancel`
 */
export function buildMachineActionDrawerConfig(
  machine: MachineDrawerMachineInput,
  options: MachineDrawerOptions = {}
): ActionDrawerConfig {
  const isOperatorView = Boolean(options.isOperatorView);
  const canEditSpecs = !isOperatorView && Boolean(options.canEditSpecs);
  const canUpdateStatus = !isOperatorView && Boolean(options.canUpdateStatus);
  const canAssignSupervisor = !isOperatorView && Boolean(options.canAssignSupervisor);
  const canAssignOperator = !isOperatorView && Boolean(options.canAssignOperator);
  const canAssignClient = !isOperatorView && Boolean(options.canAssignClient);
  const canViewAudit = !isOperatorView && Boolean(options.canViewAudit);
  const canDelete = !isOperatorView && Boolean(options.canDelete);
  const canLogEntry = Boolean(options.canLogEntry);

  const hasEdit = canEditSpecs && Boolean(options.hasEditHandler);
  const hasUpdateStatus = !canEditSpecs && canUpdateStatus && Boolean(options.hasUpdateStatusHandler);
  const hasAssignSupervisor = canAssignSupervisor && Boolean(options.hasAssignSupervisorHandler);
  const hasAssignOperator = canAssignOperator && Boolean(options.hasAssignOperatorHandler);
  const hasAssignClient = canAssignClient && Boolean(options.hasAssignClientHandler);
  const hasLogs = Boolean(options.hasLogsHandler);
  const hasAudit = canViewAudit && Boolean(options.hasAuditHandler);
  const hasDetails = Boolean(options.hasDetailsHandler);
  const hasLogEntry = isOperatorView && canLogEntry && Boolean(options.hasLogEntryHandler);
  const hasDelete = canDelete && Boolean(options.hasDeleteHandler);

  const healthKey = normalizeMachineHealthKey(machine.health_status);
  const rentalKey = normalizeMachineRentalKey(machine.status);

  const machineCode =
    cleanText(machine.machine_id) ??
    cleanText(machine.machine_code) ??
    cleanText(machine.id) ??
    '—';
  const modelName = cleanText(machine.model) ?? cleanText(machine.machine_name);
  const serialNumber = cleanText(machine.serial_number);
  const title = modelName ?? machineCode;
  const formattedSerial =
    serialNumber && serialNumber.toLowerCase() !== title.toLowerCase()
      ? /^(sn|s\/n)[\s:-]/i.test(serialNumber)
        ? serialNumber
        : `S/N: ${serialNumber}`
      : null;
  const menuTargetLabel =
    modelName && machineCode !== '—' ? `${machineCode} (${modelName})` : title;

  const healthBadgeMap: Record<
    MachineHealthKey,
    { label: string; tone: ActionDrawerTone; status: string }
  > = {
    active: { label: 'Active', tone: 'success', status: 'active' },
    spare: { label: 'Spare', tone: 'spare', status: 'spare' },
    under_maintenance: {
      label: 'Maintenance',
      tone: 'warning',
      status: 'under_maintenance',
    },
    breakdown: { label: 'Breakdown', tone: 'error', status: 'breakdown' },
  };
  const healthBadge = healthBadgeMap[healthKey];
  const rentalBadge =
    rentalKey === 'rented'
      ? { label: 'Rented', tone: 'info' as ActionDrawerTone, dot: true, status: 'rented' }
      : { label: 'Available', tone: 'neutral' as ActionDrawerTone, dot: false, status: 'available' };

  const operatorList = collectUniqueNameList(
    machine.operators,
    machine.current_operator,
    machine.assigned_operator_name
  );
  const supervisorList = collectUniqueNameList(
    machine.supervisors,
    machine.current_supervisor,
    null
  );
  const rawClient =
    cleanText(machine.client?.company_name) ?? cleanText(machine.customer_name);
  const clientLabel = isOperatorView ? 'Worksite' : 'Client';
  const clientValue = isOperatorView
    ? cleanText(machine.worksite_name) ?? rawClient ?? '—'
    : rawClient ?? 'Available in Yard';

  const sections: ActionDrawerSection[] = [];

  // 1. Records 2-col row
  const recordItems = [];
  if (hasLogs) {
    recordItems.push({
      id: 'view_logs',
      label: 'Running Logs',
      icon: 'history' as ActionDrawerIconName,
      tone: 'info' as ActionDrawerTone,
      iconVariant: 'solid' as const,
      haptic: 'select' as const,
    });
  }
  if (hasAudit) {
    recordItems.push({
      id: 'view_audit',
      label: 'Audit Trail',
      icon: 'shield' as ActionDrawerIconName,
      tone: 'purple' as ActionDrawerTone,
      iconVariant: 'solid' as const,
      haptic: 'select' as const,
    });
  } else if (hasDetails) {
    recordItems.push({
      id: 'view_details',
      label: 'View Details',
      icon: 'external-link' as ActionDrawerIconName,
      tone: 'neutral' as ActionDrawerTone,
      iconVariant: 'solid' as const,
      haptic: 'select' as const,
    });
  }
  if (recordItems.length > 0) {
    sections.push({
      id: 'records',
      title: 'Records',
      layout: 'grid',
      items: recordItems,
    });
  }

  // 2. Manage Machine balanced 2x2 grid (Assign Supervisor | Assign Operator / Client | Update Machine)
  if (!isOperatorView) {
    const manageItems = [];
    if (hasAssignSupervisor) {
      manageItems.push({
        id: 'assign_supervisor',
        label: 'Assign Supervisor',
        icon: 'shield' as ActionDrawerIconName,
        tone: 'teal' as ActionDrawerTone,
        iconVariant: 'soft' as const,
        haptic: 'select' as const,
      });
    }
    if (hasAssignOperator) {
      manageItems.push({
        id: 'assign_operator',
        label: 'Assign Operator',
        icon: 'users' as ActionDrawerIconName,
        tone: 'info' as ActionDrawerTone,
        iconVariant: 'soft' as const,
        haptic: 'select' as const,
      });
    }
    if (hasAssignClient) {
      manageItems.push({
        id: rentalKey === 'rented' ? 'change_client' : 'assign_client',
        label:
          rentalKey === 'rented'
            ? 'Change Client'
            : healthKey === 'spare'
              ? 'Deploy to Client'
              : 'Assign Client',
        icon: 'building2' as ActionDrawerIconName,
        tone: 'success' as ActionDrawerTone,
        iconVariant: 'soft' as const,
        haptic: 'select' as const,
      });
    }
    if (hasEdit) {
      manageItems.push({
        id: 'edit_machine',
        label: 'Update Machine',
        icon: 'wrench' as ActionDrawerIconName,
        tone: 'warning' as ActionDrawerTone,
        iconVariant: 'soft' as const,
        haptic: 'select' as const,
      });
    } else if (hasUpdateStatus) {
      manageItems.push({
        id: 'update_status',
        label: 'Update Status',
        icon: 'wrench' as ActionDrawerIconName,
        tone: 'warning' as ActionDrawerTone,
        iconVariant: 'soft' as const,
        haptic: 'select' as const,
      });
    }
    if (manageItems.length > 0) {
      sections.push({
        id: 'manage',
        title: 'Manage Machine',
        layout: 'grid',
        items: manageItems,
      });
    }
  }

  return {
    ariaLabel: `Actions for ${menuTargetLabel}`,
    avatar: null,
    eyebrow: machineCode !== '—' ? machineCode : null,
    title,
    subtitleParts: formattedSerial ? [formattedSerial] : undefined,
    titleInlineSubtitle: true,
    badges: [
      {
        label: healthBadge.label,
        tone: healthBadge.tone,
        dot: true,
        status: healthBadge.status,
      },
      rentalBadge,
    ],
    banner: null,
    metadata: {
      topRow: [
        {
          label: 'Supervisor',
          value: supervisorList.length > 0 ? supervisorList.join(', ') : '—',
          values: supervisorList.length > 0 ? supervisorList : undefined,
        },
        {
          label: 'Operator',
          value: operatorList.length > 0 ? operatorList.join(', ') : '—',
          values: operatorList.length > 0 ? operatorList : undefined,
        },
      ],
      bottomRow: {
        label: clientLabel,
        value: clientValue,
      },
    },
    sections,
    primaryAction: hasLogEntry
      ? {
          id: 'log_entry',
          label: 'Log Entry',
          icon: 'timer',
          tone: 'info',
          haptic: 'select',
        }
      : null,
    secondaryAction: hasDelete
      ? {
          id: 'delete_machine',
          label: 'Delete Machine',
          icon: 'trash2',
          tone: 'error',
          iconVariant: 'soft',
          haptic: 'warning',
        }
      : null,
    cancelLabel: 'Cancel',
  };
}
