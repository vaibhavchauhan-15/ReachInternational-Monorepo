/**
 * ReachInternational Operations Roster Rules
 *
 * Canonical, platform-independent filter / sort / summary / grouping rules for the
 * Operations day roster ("Today Shift Monitor") and running-hours log views.
 * Shared verbatim by Web (`apps/web`) and Native Mobile (`apps/mobile`) so the two
 * clients can never drift. This module contains zero React, Supabase, or platform API
 * usage and is safe to import from RSC, client components, and Hermes.
 *
 * STATUS VOCABULARY (must match the database):
 *   pending | entered | unassigned   -> `machine_hour_logs` row status
 *   breakdown | maintenance          -> machine health overlays
 * `OPERATIONS_STATUS_ORDER` is the single ordering used by filter pills and counts.
 *
 * SORT KEYS (must match the RPC ordering contract):
 *   date-asc | date-desc | hours-asc | hours-desc | meter-asc | meter-desc
 * Every sort falls back to a deterministic tie-break:
 *   primary key -> `created_at` DESC -> `id` / `log_id` ASC -> original index.
 * This mirrors migration 266 (`get_today_shift_log_monitor`), which orders by
 * shift timing, machine code, shift code and then `l.created_at DESC`, and it keeps
 * equal-key rows in their original order even when no timestamps are present.
 *
 * SEARCH FIELD LIST (mirrors `get_today_shift_log_monitor` in migration 266):
 *   machine_id (UUID) + machine_code,
 *   machine_serial_number (serial),
 *   machine_model (model),
 *   site_name + location + client_city (location),
 *   remarks,
 *   operator_name, operator_phone, operator_employee_id,
 *   client_name, client_code.
 * Matching is trim + lowercase + diacritic-insensitive (`José` matches `jose`).
 */

import { parseTimeToMinutes } from './date.ts';
import { normalizeOperationsFilter } from './operations-keys.ts';
import { dedupeShiftMonitorRows } from './shift.ts';
import { getUserInitials } from './string.ts';
import type {
  ActionDrawerConfig,
  ActionDrawerIconName,
  ActionDrawerSection,
  ActionDrawerTone,
} from './action-drawer.ts';

// ─── Status Vocabulary ───────────────────────────────────────────────────────

/**
 * Canonical Operations status order used by filter pills, counts, and grouping.
 * Order is display order: pending -> entered -> unassigned -> breakdown -> maintenance.
 */
export const OPERATIONS_STATUS_ORDER = [
  'pending',
  'entered',
  'unassigned',
  'breakdown',
  'maintenance',
] as const;

export type OperationsStatus = (typeof OPERATIONS_STATUS_ORDER)[number];

/** Row-level entry status stored by `machine_hour_logs`. */
export type OperationsEntryStatus = 'pending' | 'entered' | 'unassigned';

/** Status selector value: `all`, `'flagged'`, plus every canonical status. */
export type OperationsStatusFilter = 'all' | 'flagged' | OperationsStatus;

// ─── Today Shift Monitor KPI Strip Contract (Shared Web + Mobile) ────────────

/** Status values accepted by Today Shift Monitor interactive KPI cards & paginated RPC. */
export const TODAY_SHIFT_KPI_STATUS_VALUES = [
  'all',
  'entered',
  'pending',
  'unassigned',
  'breakdown',
  'maintenance',
] as const;

export type TodayShiftKPIStatus = (typeof TODAY_SHIFT_KPI_STATUS_VALUES)[number];

/** Canonical semantic tones mapped onto Geist tokens across Web and Native. */
export type TodayShiftKPITone = 'neutral' | 'success' | 'warning' | 'error' | 'info';

/**
 * Day-wide 6-metric summary contract shared between Postgres RPCs
 * (`get_today_shift_monitor_page` / `get_today_shift_monitor_summary`),
 * Next.js Server Components, and Expo Native Mobile.
 */
export interface TodayShiftSummary {
  total: number;
  entered: number;
  pending: number;
  unassigned: number;
  breakdown: number;
  maintenance: number;
}

export const EMPTY_TODAY_SHIFT_SUMMARY: Readonly<TodayShiftSummary> = Object.freeze({
  total: 0,
  entered: 0,
  pending: 0,
  unassigned: 0,
  breakdown: 0,
  maintenance: 0,
});

/** Single shared label dictionary consumed by Web and Native Mobile KPI strips. */
export const TODAY_SHIFT_KPI_LABELS: Readonly<Record<keyof TodayShiftSummary, string>> =
  Object.freeze({
    total: 'Total Shift',
    entered: 'Entered',
    pending: 'Pending',
    unassigned: 'Unassigned',
    breakdown: 'Breakdown',
    maintenance: 'Maintenance',
  });

export interface TodayShiftKPIMetricDefinition {
  readonly key: keyof TodayShiftSummary;
  readonly status: TodayShiftKPIStatus;
  readonly label: string;
  readonly tone: TodayShiftKPITone;
}

/**
 * Canonical display order, key, status filter value, label, and semantic tone
 * for the Today Shift Monitor KPI strip across Web and Native Mobile.
 */
export const TODAY_SHIFT_KPI_METRICS: readonly TodayShiftKPIMetricDefinition[] = Object.freeze([
  Object.freeze({
    key: 'total',
    status: 'all',
    label: TODAY_SHIFT_KPI_LABELS.total,
    tone: 'neutral',
  }),
  Object.freeze({
    key: 'entered',
    status: 'entered',
    label: TODAY_SHIFT_KPI_LABELS.entered,
    tone: 'success',
  }),
  Object.freeze({
    key: 'pending',
    status: 'pending',
    label: TODAY_SHIFT_KPI_LABELS.pending,
    tone: 'warning',
  }),
  Object.freeze({
    key: 'unassigned',
    status: 'unassigned',
    label: TODAY_SHIFT_KPI_LABELS.unassigned,
    tone: 'error',
  }),
  Object.freeze({
    key: 'breakdown',
    status: 'breakdown',
    label: TODAY_SHIFT_KPI_LABELS.breakdown,
    tone: 'error',
  }),
  Object.freeze({
    key: 'maintenance',
    status: 'maintenance',
    label: TODAY_SHIFT_KPI_LABELS.maintenance,
    tone: 'info',
  }),
]);

/**
 * Shared filter toggle transition for KPI cards:
 * - Clicking a status card applies that filter.
 * - Clicking the already-active status card clears it back to `'all'`.
 * - Clicking Total Shift (`'all'`) clears any active status back to `'all'`.
 */
export function resolveNextMonitorStatus(
  current: TodayShiftKPIStatus | 'flagged',
  clicked: TodayShiftKPIStatus
): TodayShiftKPIStatus {
  if (clicked === 'all') return 'all';
  return current === clicked ? 'all' : clicked;
}

/** Normalizes any partial/DB summary payload into the strict 6-metric shape. */
export function toTodayShiftSummary(
  source?: Partial<TodayShiftSummary> | null
): TodayShiftSummary {
  const readCount = (value: unknown): number =>
    typeof value === 'number' && Number.isFinite(value) ? value : 0;
  return {
    total: readCount(source?.total),
    entered: readCount(source?.entered),
    pending: readCount(source?.pending),
    unassigned: readCount(source?.unassigned),
    breakdown: readCount(source?.breakdown),
    maintenance: readCount(source?.maintenance),
  };
}

/**
 * Maximum character threshold before an operator's display name is truncated
 * with a trailing ellipsis (`...`) on Today's Shift Monitor cards across Web & Mobile.
 */
export const MONITOR_OPERATOR_NAME_MAX_LENGTH = 20;

/**
 * Truncates an operator display name past `maxLength` characters (default 20),
 * trimming dangling whitespace before appending `...` so both Web and Native Mobile
 * display identical ellipsis indicators on long names.
 */
export function truncateOperatorName(
  name?: string | null,
  maxLength: number = MONITOR_OPERATOR_NAME_MAX_LENGTH
): string {
  const cleaned = typeof name === 'string' ? name.replace(/\s+/g, ' ').trim() : '';
  if (!cleaned) return '';
  if (maxLength <= 3) return cleaned.slice(0, Math.max(0, maxLength));
  if (cleaned.length <= maxLength) return cleaned;
  return `${cleaned.slice(0, maxLength - 3).trimEnd()}...`;
}

// ─── Today Shift Monitor Action Drawer View Model (Shared Web + Mobile) ──────

export type ShiftDrawerAvatarKind = 'operator' | 'unassigned' | 'breakdown' | 'maintenance';
export type ShiftDrawerBadgeVariant = 'success' | 'warning' | 'error';
export type ShiftDrawerActionKind = 'enter' | 'edit' | 'add' | 'assign' | 'activate_assign';

export interface ShiftDrawerViewModel {
  isUnassigned: boolean;
  isEntered: boolean;
  isStandby: boolean;
  isBreakdown: boolean;
  isMaintenance: boolean;
  avatarKind: ShiftDrawerAvatarKind;
  initials: string | null;
  title: string;
  subtitle: string | null;
  menuTargetLabel: string;
  badgeLabel: string;
  badgeVariant: ShiftDrawerBadgeVariant;
  badgeStatus: 'entered' | 'warning' | 'breakdown' | 'maintenance' | 'unassigned' | 'pending';
  shiftValue: string;
  clientValue: string;
  equipmentModel: string;
  equipmentSerial: string | null;
  showContactActions: boolean;
  primaryAction: {
    kind: ShiftDrawerActionKind;
    label: string;
  } | null;
}

/**
 * Normalizes a shift code and client shift mode into a clean drawer display label:
 * `A` -> `Shift A`, `SHIFT S1` -> `Shift S1`, variable -> `Variable Shift`, absent -> `—`.
 */
export function formatDrawerShiftLabel(
  shiftCode?: string | null,
  clientShiftType?: 'fixed' | 'variable' | null
): string {
  const normalizedType = typeof clientShiftType === 'string' ? clientShiftType.trim().toLowerCase() : '';
  if (normalizedType === 'variable') return 'Variable Shift';
  const raw = typeof shiftCode === 'string' ? shiftCode.trim() : '';
  if (!raw) return '—';
  const withoutPrefix = raw.replace(/^shift\s*/i, '').trim();
  if (!withoutPrefix) return '—';
  return `Shift ${withoutPrefix}`;
}

/**
 * Single source of truth for the `/operations` shift card action drawer across
 * Web (`MonitorRowMenu` / `ShiftRowActionSheet`) and Native Mobile (`ShiftRowActionSheet`).
 *
 * Keeps headers, top-right status badges, `SHIFT` / `CLIENT` / `EQUIPMENT` metadata,
 * unassigned `Shift · Model · Serial` subtitle order, contact visibility, and
 * RBAC-safe primary actions (`Enter Shift`, `Edit Entry`, `Add Shift`,
 * `Assign Operator`, `Activate & Assign`) 100% identical across both platforms.
 */
export function buildShiftDrawerViewModel(
  row: OperationsRosterRow,
  options: { canEnterLog?: boolean; isAdmin?: boolean; canEditEntry?: boolean } = {}
): ShiftDrawerViewModel {
  const canEnterLog = Boolean(options.canEnterLog);
  const canEditEntry = Boolean(options.canEditEntry ?? options.isAdmin);
  const entryStatus = getEntryStatus(row);
  const isUnassigned = entryStatus === 'unassigned' || !cleanText(row.operator_id);
  const isEntered = entryStatus === 'entered' && !isUnassigned;
  const isStandby = Boolean(row.is_standby);
  const isBreakdown = isRosterRowBreakdown(row);
  const isMaintenance = isRosterRowMaintenance(row);

  const machineModel = getMachineModel(row) ?? (getMachineCode(row) || 'Machine');
  const rawSerial = getMachineSerial(row) ?? (getMachineCode(row) || null);
  const equipmentSerial =
    rawSerial && rawSerial.toLowerCase() !== machineModel.toLowerCase() ? rawSerial : null;
  const shiftValue = formatDrawerShiftLabel(row.shift_code, getClientShiftType(row));
  const clientValue = getClientName(row) ?? 'Unassigned';

  let badgeLabel: string;
  let badgeVariant: ShiftDrawerBadgeVariant;
  let badgeStatus: ShiftDrawerViewModel['badgeStatus'];
  if (isEntered) {
    if (isStandby) {
      badgeLabel = 'Standby';
      badgeVariant = 'warning';
      badgeStatus = 'warning';
    } else {
      badgeLabel = 'Entered';
      badgeVariant = 'success';
      badgeStatus = 'entered';
    }
  } else if (isBreakdown) {
    badgeLabel = 'Breakdown';
    badgeVariant = 'error';
    badgeStatus = 'breakdown';
  } else if (isMaintenance) {
    badgeLabel = 'Maintenance';
    badgeVariant = 'warning';
    badgeStatus = 'maintenance';
  } else if (isUnassigned) {
    badgeLabel = 'Unassigned';
    badgeVariant = 'warning';
    badgeStatus = 'unassigned';
  } else {
    badgeLabel = 'Pending';
    badgeVariant = 'warning';
    badgeStatus = 'pending';
  }

  let avatarKind: ShiftDrawerAvatarKind;
  let initials: string | null = null;
  let title: string;
  let subtitle: string | null;
  let menuTargetLabel: string;

  if (isUnassigned) {
    avatarKind = isBreakdown ? 'breakdown' : isMaintenance ? 'maintenance' : 'unassigned';
    title = isBreakdown
      ? 'Breakdown Machine'
      : isMaintenance
        ? 'Under Maintenance'
        : 'Unassigned Machine';
    subtitle = null;
    menuTargetLabel = `${title} (${machineModel})`;
  } else {
    avatarKind = 'operator';
    title = getOperatorName(row) ?? 'Operator';
    initials = getUserInitials(title);
    subtitle = getOperatorEmployeeId(row);
    menuTargetLabel = title;
  }

  let primaryAction: ShiftDrawerViewModel['primaryAction'] = null;
  if (canEnterLog) {
    if (isUnassigned) {
      primaryAction =
        isBreakdown || isMaintenance
          ? { kind: 'activate_assign', label: 'Activate & Assign' }
          : { kind: 'assign', label: 'Assign Operator' };
    } else if (isEntered) {
      primaryAction = canEditEntry
        ? { kind: 'edit', label: 'Edit Entry' }
        : { kind: 'add', label: 'Add Shift' };
    } else {
      primaryAction = { kind: 'enter', label: 'Enter Shift' };
    }
  }

  return {
    isUnassigned,
    isEntered,
    isStandby,
    isBreakdown,
    isMaintenance,
    avatarKind,
    initials,
    title,
    subtitle,
    menuTargetLabel,
    badgeLabel,
    badgeVariant,
    badgeStatus,
    shiftValue,
    clientValue,
    equipmentModel: machineModel,
    equipmentSerial,
    showContactActions: !isUnassigned,
    primaryAction,
  };
}

/**
 * Pure adapter mapping a Today's Shift Monitor row onto the universal
 * {@link ActionDrawerConfig} contract consumed by both Web and Native `<ActionDrawer />`.
 */
export function buildShiftActionDrawerConfig(
  row: OperationsRosterRow,
  options: { canEnterLog?: boolean; isAdmin?: boolean; canEditEntry?: boolean; hasPhone?: boolean } = {}
): ActionDrawerConfig {
  const vm = buildShiftDrawerViewModel(row, options);
  const hasPhone =
    options.hasPhone !== undefined ? options.hasPhone : Boolean(cleanText(getOperatorPhone(row)));

  const avatarTone: ActionDrawerTone =
    vm.avatarKind === 'operator'
      ? 'info'
      : vm.avatarKind === 'breakdown'
        ? 'error'
        : 'warning';
  const avatarIcon: ActionDrawerIconName | undefined =
    vm.avatarKind === 'operator'
      ? undefined
      : vm.avatarKind === 'maintenance'
        ? 'wrench'
        : 'alert-circle';

  const sections: ActionDrawerSection[] = [];
  const canEditEntry = Boolean(options.canEditEntry ?? options.isAdmin);
  const shiftActionItems: ActionDrawerSection['items'] = [];
  if (vm.isEntered && options.canEnterLog && canEditEntry) {
    shiftActionItems.push({
      id: 'add_shift',
      label: 'Add Another Shift',
      icon: 'square-pen',
      tone: 'info',
      iconVariant: 'soft',
      haptic: 'select',
    });
  }
  if (vm.isEntered && options.canEnterLog && isRosterRowFlagged(row)) {
    shiftActionItems.push({
      id: 'review_log',
      label: 'Review Flagged HMR',
      icon: 'alert-circle',
      tone: 'warning',
      iconVariant: 'soft',
      haptic: 'select',
    });
  }
  if (shiftActionItems.length > 0) {
    sections.push({
      id: 'shift_actions',
      title: 'Shift Actions',
      layout: 'stack',
      items: shiftActionItems,
    });
  }

  if (vm.showContactActions) {
    sections.push({
      id: 'contact',
      title: 'Contact Operator',
      layout: 'grid',
      items: [
        {
          id: 'call',
          label: 'Call Operator',
          icon: 'phone',
          tone: 'success',
          iconVariant: 'solid',
          disabled: !hasPhone,
          disabledReason: !hasPhone ? 'No phone number registered' : undefined,
          haptic: 'select',
        },
        {
          id: 'whatsapp',
          label: 'WhatsApp Reminder',
          icon: 'whatsapp',
          tone: 'success',
          iconVariant: 'solid',
          disabled: !hasPhone,
          disabledReason: !hasPhone ? 'No phone number registered' : undefined,
          haptic: 'select',
        },
      ],
    });
  } else if (options.canEnterLog && Boolean(options.canEditEntry) && !vm.isBreakdown && !vm.isMaintenance) {
    sections.push({
      id: 'shift_actions',
      title: 'Shift Actions',
      layout: 'stack',
      items: [
        {
          id: 'fill_shift',
          label: 'Fill Unassigned Shift',
          icon: 'square-pen',
          tone: 'info',
          iconVariant: 'soft',
          haptic: 'select',
        },
      ],
    });
  }

  const primaryIcon: ActionDrawerIconName =
    vm.primaryAction?.kind === 'assign'
      ? 'user-plus'
      : vm.primaryAction?.kind === 'activate_assign'
        ? 'wrench'
        : 'square-pen';

  return {
    ariaLabel: `Actions for ${vm.menuTargetLabel}`,
    avatar: {
      kind: vm.avatarKind === 'operator' ? 'initials' : 'icon',
      initials: vm.initials,
      icon: avatarIcon,
      tone: avatarTone,
    },
    title: vm.title,
    subtitleParts: vm.subtitle ? [vm.subtitle] : undefined,
    badge: {
      label: vm.badgeLabel,
      tone: vm.badgeVariant,
      dot: true,
      status: vm.badgeStatus,
    },
    metadata: {
      topRow: [
        { label: 'Shift', value: vm.shiftValue },
        { label: 'Client', value: vm.clientValue },
      ],
      bottomRow: {
        label: 'Equipment',
        value: vm.equipmentModel,
        secondaryValue: vm.equipmentSerial ? `· ${vm.equipmentSerial}` : null,
      },
    },
    sections,
    primaryAction: vm.primaryAction
      ? {
          id: 'primary',
          label: vm.primaryAction.label,
          icon: primaryIcon,
          tone: 'info',
          haptic: 'select',
        }
      : null,
    cancelLabel: 'Cancel',
  };
}

/** Canonical roster sort keys. */
export type OperationsRosterSortKey =
  | 'date-asc'
  | 'date-desc'
  | 'hours-asc'
  | 'hours-desc'
  | 'meter-asc'
  | 'meter-desc';

/** Group key used when a row has no usable `log_date`. */
export const OPERATIONS_ROSTER_UNKNOWN_DATE = 'Unknown Date';

// ─── Row Contract ────────────────────────────────────────────────────────────

/** Optional nested machine relation (running-hours logs join this shape). */
export interface OperationsRosterNestedMachine {
  machine_id?: string | null;
  serial_number?: string | null;
  model?: string | null;
  city?: string | null;
  hour_meter?: number | null;
  status?: string | null;
  health_status?: string | null;
}

/** Optional nested client relation. */
export interface OperationsRosterNestedClient {
  client_name?: string | null;
  company_name?: string | null;
  code?: string | null;
  city?: string | null;
  shift_type?: string | null;
}

/** Optional nested operator relation. */
export interface OperationsRosterNestedOperator {
  full_name?: string | null;
  name?: string | null;
  phone?: string | null;
  employee_id?: string | null;
}

/**
 * Minimal structural contract every roster-capable row must satisfy.
 * `TodayShiftMonitorRow` and `MachineHourLog` both fit without adaptation.
 */
export interface OperationsRosterRow {
  machine_id: string;
  id?: string | null;
  operator_id?: string | null;
  operator_name?: string | null;
  operator_phone?: string | null;
  operator_employee_id?: string | null;
  machine_code?: string | null;
  machine_serial_number?: string | null;
  machine_model?: string | null;
  client_id?: string | null;
  client_code?: string | null;
  client_name?: string | null;
  client_city?: string | null;
  client_shift_type?: 'fixed' | 'variable' | null;
  site_name?: string | null;
  location?: string | null;
  shift_code?: string | null;
  shift_name?: string | null;
  shift_start?: string | null;
  shift_end?: string | null;
  status?: OperationsEntryStatus | null;
  log_id?: string | null;
  log_date?: string | null;
  created_at?: string | null;
  start_meter?: number | null;
  end_meter?: number | null;
  current_meter?: number | null;
  running_hours?: number | null;
  remarks?: string | null;
  is_breakdown?: boolean | null;
  is_standby?: boolean | null;
  is_flagged_for_review?: boolean | null;
  review_status?: 'flagged' | 'pending' | 'approved' | 'rejected' | null;
  review_reasons?: string[] | null;
  review_notes?: string | null;
  machine_status?: string | null;
  machine_health_status?: string | null;
  machine?: OperationsRosterNestedMachine | null;
  client?: OperationsRosterNestedClient | null;
  operator?: OperationsRosterNestedOperator | null;
}

/** Filter selector for {@link filterRoster}. */
export interface OperationsRosterFilter {
  status?: OperationsStatusFilter | null;
  clientId?: string | null;
  machineId?: string | null;
  shift?: string | null;
  query?: string | null;
}

/** Counts + totals used by KPI strips and filter pills. */
export interface OperationsRosterSummary {
  total: number;
  entered: number;
  pending: number;
  unassigned: number;
  breakdown: number;
  maintenance: number;
  uniqueMachines: number;
  uniqueOperators: number;
  totalRunningHours: number;
  byStatus: Record<OperationsStatus, number>;
}

/** Machine grouping produced by {@link groupRosterByMachine}. */
export interface OperationsRosterMachineGroup<T extends OperationsRosterRow = OperationsRosterRow> {
  machineId: string;
  machineCode: string;
  machineSerialNumber: string | null;
  machineModel: string | null;
  clientId: string | null;
  clientName: string | null;
  siteName: string | null;
  rows: T[];
  summary: OperationsRosterSummary;
}

/** Date grouping produced by {@link groupRosterByDate}. */
export interface OperationsRosterDateGroup<T extends OperationsRosterRow = OperationsRosterRow> {
  date: string;
  rows: T[];
  summary: OperationsRosterSummary;
}

// ─── Internal Normalizers ────────────────────────────────────────────────────

function cleanText(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function foldText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function normalizeShiftCodeValue(shiftCode?: string | null): string | null {
  const cleaned = cleanText(shiftCode);
  if (!cleaned) return null;
  const stripped = cleaned.replace(/^shift\s*/i, '').toUpperCase();
  return stripped.length > 0 ? stripped : null;
}

function getClientShiftType(row: OperationsRosterRow): "fixed" | "variable" | null {
  const raw = cleanText(row.client_shift_type) ?? cleanText(row.client?.shift_type);
  if (!raw) return null;
  const lowered = raw.toLowerCase();
  if (lowered === 'variable') return 'variable';
  if (lowered === 'fixed') return 'fixed';
  return null;
}

function getMachineCode(row: OperationsRosterRow): string {
  return (
    cleanText(row.machine_code) ??
    cleanText(row.machine?.machine_id) ??
    cleanText(row.machine_id) ??
    ''
  );
}

function getMachineSerial(row: OperationsRosterRow): string | null {
  return cleanText(row.machine_serial_number) ?? cleanText(row.machine?.serial_number);
}

function getMachineModel(row: OperationsRosterRow): string | null {
  return cleanText(row.machine_model) ?? cleanText(row.machine?.model);
}

function getClientName(row: OperationsRosterRow): string | null {
  return (
    cleanText(row.client_name) ??
    cleanText(row.client?.client_name) ??
    cleanText(row.client?.company_name)
  );
}

function getClientCode(row: OperationsRosterRow): string | null {
  return cleanText(row.client_code) ?? cleanText(row.client?.code);
}

function getOperatorName(row: OperationsRosterRow): string | null {
  return (
    cleanText(row.operator_name) ??
    cleanText(row.operator?.full_name) ??
    cleanText(row.operator?.name)
  );
}

function getOperatorPhone(row: OperationsRosterRow): string | null {
  return cleanText(row.operator_phone) ?? cleanText(row.operator?.phone);
}

function getOperatorEmployeeId(row: OperationsRosterRow): string | null {
  return cleanText(row.operator_employee_id) ?? cleanText(row.operator?.employee_id);
}

function getShiftCode(row: OperationsRosterRow): string | null {
  return normalizeShiftCodeValue(row.shift_code);
}

function isVariableShift(row: OperationsRosterRow): boolean {
  return getClientShiftType(row) === 'variable' || getShiftCode(row) === null;
}

function getEntryStatus(row: OperationsRosterRow): OperationsEntryStatus {
  const raw = cleanText(row.status)?.toLowerCase();
  if (raw === 'entered' || raw === 'pending' || raw === 'unassigned') return raw;
  // Missing/unknown status is derived from the authoritative row evidence.
  if (cleanText(row.log_id)) return "entered";
  if (cleanText(row.operator_id)) return "pending";
  return "unassigned";
}

function normalizeHealthToken(value: unknown): string | null {
  const cleaned = cleanText(value);
  if (!cleaned) return null;
  return cleaned.toLowerCase().replace(/[\s-]+/g, '_');
}

function getHealthStatus(row: OperationsRosterRow): string | null {
  return normalizeHealthToken(row.machine_health_status) ?? normalizeHealthToken(row.machine?.health_status);
}

function getMachineStatus(row: OperationsRosterRow): string | null {
  return normalizeHealthToken(row.machine_status) ?? normalizeHealthToken(row.machine?.status);
}

function getLogDateKey(row: OperationsRosterRow): string | null {
  const cleaned = cleanText(row.log_date);
  if (!cleaned) return null;
  return cleaned.length >= 10 ? cleaned.slice(0, 10) : cleaned;
}

function getRunningHours(row: OperationsRosterRow): number | null {
  const explicit = toFiniteNumber(row.running_hours);
  if (explicit !== null) return explicit;
  const start = toFiniteNumber(row.start_meter);
  const end = toFiniteNumber(row.end_meter);
  if (start === null || end === null) return null;
  return roundTo(end - start, 1);
}

function getMeterReading(row: OperationsRosterRow): number | null {
  return (
    toFiniteNumber(row.current_meter) ??
    toFiniteNumber(row.end_meter) ??
    toFiniteNumber(row.start_meter) ??
    toFiniteNumber(row.machine?.hour_meter)
  );
}

function getRowIdentity(row: OperationsRosterRow): string {
  return cleanText(row.id) ?? cleanText(row.log_id) ?? '';
}

// ─── Search ──────────────────────────────────────────────────────────────────

/**
 * Normalizes a raw search query once per render: trim, lowercase, dedupe internal
 * whitespace, and strip diacritics. Pass the result to {@link matchesSearch}.
 */
export function normalizeRosterSearchQuery(query?: string | null): string {
  if (typeof query !== 'string') return '';
  return foldText(query).replace(/\s+/g, ' ').trim();
}

function getSearchableFields(row: OperationsRosterRow): Array<string | null | undefined> {
  return [
    // machine
    cleanText(row.machine_id),
    getMachineCode(row),
    getMachineSerial(row),
    getMachineModel(row),
    // location
    cleanText(row.site_name),
    cleanText(row.location),
    cleanText(row.client_city) ?? cleanText(row.client?.city) ?? cleanText(row.machine?.city),
    // remarks
    cleanText(row.remarks),
    // operator
    getOperatorName(row),
    getOperatorPhone(row),
    getOperatorEmployeeId(row),
    // client
    getClientName(row),
    getClientCode(row),
  ];
}

/**
 * Diacritic-insensitive multi-token substring match against the canonical search field list.
 * Every space-separated token must match across the row's searchable fields (AND-across-tokens),
 * including normalized digit-only matching for phone numbers. An empty query matches every row.
 */
export function matchesSearch(row: OperationsRosterRow, normalizedQuery?: string | null): boolean {
  const query = normalizeRosterSearchQuery(normalizedQuery);
  if (!query) return true;
  const tokens = query.split(' ').filter(Boolean);
  if (tokens.length === 0) return true;

  const foldedFields = getSearchableFields(row)
    .map((v) => cleanText(v))
    .filter((v): v is string => Boolean(v))
    .flatMap((text) => {
      const folded = foldText(text);
      const digits = text.replace(/\D/g, '');
      return digits.length >= 2 && digits !== folded ? [folded, digits] : [folded];
    });

  if (foldedFields.length === 0) return false;
  return tokens.every((tok) => {
    const tokDigits = tok.replace(/\D/g, '');
    return foldedFields.some(
      (field) => field.includes(tok) || (tokDigits.length >= 2 && field.includes(tokDigits))
    );
  });
}

// ─── Normalize & Dedupe ──────────────────────────────────────────────────────

/**
 * Returns a normalized shallow copy of every valid roster row.
 *
 * - Drops rows without a `machine_id` (they cannot be grouped or deduped).
 * - Trims text, coerces numeric strings, normalizes status and shift codes, and
 *   flattens `machine` / `client` / `operator` relations into the flat fields.
 * - Never mutates the input and preserves any consumer-specific extra fields.
 */
export function normalizeRoster<T extends OperationsRosterRow>(
  rows: readonly T[] | null | undefined
): T[] {
  if (!Array.isArray(rows) || rows.length === 0) return [];
  const normalized: T[] = [];

  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const machineId = cleanText(row.machine_id);
    if (!machineId) continue;

    const clientShiftType = getClientShiftType(row);
    const shiftCode =
      clientShiftType === 'variable' ? null : normalizeShiftCodeValue(row.shift_code);

    normalized.push(
      Object.assign({}, row, {
        machine_id: machineId,
        machine_code: getMachineCode(row) || null,
        machine_serial_number: getMachineSerial(row),
        machine_model: getMachineModel(row),
        client_id: cleanText(row.client_id),
        client_code: getClientCode(row),
        client_name: getClientName(row),
        client_city:
          cleanText(row.client_city) ?? cleanText(row.client?.city) ?? cleanText(row.machine?.city),
        client_shift_type: clientShiftType,
        site_name: cleanText(row.site_name),
        location: cleanText(row.location),
        operator_id: cleanText(row.operator_id),
        operator_name: getOperatorName(row),
        operator_phone: getOperatorPhone(row),
        operator_employee_id: getOperatorEmployeeId(row),
        shift_code: shiftCode,
        shift_name: cleanText(row.shift_name),
        shift_start: cleanText(row.shift_start),
        shift_end: cleanText(row.shift_end),
        status: getEntryStatus(row),
        log_id: cleanText(row.log_id),
        log_date: cleanText(row.log_date),
        created_at: cleanText(row.created_at),
        start_meter: toFiniteNumber(row.start_meter),
        end_meter: toFiniteNumber(row.end_meter),
        current_meter: toFiniteNumber(row.current_meter),
        running_hours: getRunningHours(row),
        remarks: cleanText(row.remarks),
        is_breakdown: typeof row.is_breakdown === 'boolean' ? row.is_breakdown : null,
        machine_status: getMachineStatus(row),
        machine_health_status: getHealthStatus(row),
      })
    );
  }

  return normalized;
}

/**
 * Canonical roster dedupe. Delegates to `dedupeShiftMonitorRows` (entered >
 * pending > unassigned, one row per machine + normalized shift tuple) after
 * normalizing the payload so the dedupe keys are always comparable.
 */
export function dedupeRoster<T extends OperationsRosterRow>(
  rows: readonly T[] | null | undefined
): T[] {
  const normalized = normalizeRoster(rows);
  return normalized.length > 1 ? dedupeShiftMonitorRows(normalized) : normalized;
}

// ─── Filter ──────────────────────────────────────────────────────────────────

type ResolvedOperationsStatusFilter = OperationsStatus | 'flagged';

function normalizeStatusFilter(status?: OperationsStatusFilter | null): ResolvedOperationsStatusFilter | null {
  if (!status || status === 'all') return null;
  if (status === 'flagged') return 'flagged';
  return (OPERATIONS_STATUS_ORDER as readonly string[]).includes(status)
    ? (status as OperationsStatus)
    : null;
}

/**
 * Returns true when the log row has an active unreviewed `flagged` review state.
 */
export function isRosterRowFlagged(row: OperationsRosterRow): boolean {
  return (
    row.review_status === 'flagged' ||
    Boolean(row.is_flagged_for_review)
  );
}

function normalizeShiftFilter(shift?: string | null): string | null {
  const cleaned = cleanText(shift);
  if (!cleaned) return null;
  if (cleaned.toLowerCase() === 'all') return null;
  return cleaned.replace(/^shift\s*/i, '').toUpperCase() || null;
}

/**
 * Returns true when the row's machine is currently in breakdown (`health_status === 'breakdown'`).
 */
export function isRosterRowBreakdown(row: OperationsRosterRow): boolean {
  return getHealthStatus(row) === 'breakdown';
}

/**
 * Returns true when the row's machine is under maintenance (`under_maintenance` on
 * `machine_health_status` or `machine_status`) and not already superseded by breakdown.
 */
export function isRosterRowMaintenance(row: OperationsRosterRow): boolean {
  if (isRosterRowBreakdown(row)) return false;
  return (
    getHealthStatus(row) === 'under_maintenance' ||
    getMachineStatus(row) === 'under_maintenance'
  );
}

/**
 * Resolves the single authoritative display & filter status for a roster row,
 * matching StatusBadge precedence across Web, Native Mobile, and Postgres RPCs:
 * `entered` > `breakdown` > `maintenance` > `unassigned` > `pending`.
 */
export function getEffectiveOperationsStatus(row: OperationsRosterRow): OperationsStatus {
  const entryStatus = getEntryStatus(row);
  if (entryStatus === 'entered') return 'entered';
  if (isRosterRowBreakdown(row)) return 'breakdown';
  if (isRosterRowMaintenance(row)) return 'maintenance';
  if (entryStatus === 'unassigned') return 'unassigned';
  return 'pending';
}

function matchesStatusFilter(
  row: OperationsRosterRow,
  status: ResolvedOperationsStatusFilter | null
): boolean {
  if (!status) return true;
  if (status === 'flagged') return isRosterRowFlagged(row);
  const isBreakdown = isRosterRowBreakdown(row);
  const isMaintenance = isRosterRowMaintenance(row);
  if (status === 'breakdown') return isBreakdown;
  if (status === 'maintenance') return isMaintenance;
  const entryStatus = getEntryStatus(row);
  if (status === 'entered') return entryStatus === 'entered';
  return entryStatus === status && !isBreakdown && !isMaintenance;
}

function matchesClientFilter(row: OperationsRosterRow, clientId: string | null): boolean {
  if (!clientId) return true;
  const target = clientId.trim();
  if (!target) return true;

  if (target.toLowerCase() === 'unassigned') {
    const clientName = getClientName(row)?.toLowerCase() ?? null;
    return (
      !cleanText(row.client_id) &&
      (!clientName || clientName === 'available / unassigned' || clientName === 'unassigned')
    );
  }

  if (target.toLowerCase().startsWith('name:')) {
    const name = target.slice('name:'.length).trim().toLowerCase();
    return (getClientName(row) ?? '').toLowerCase() === name;
  }

  return cleanText(row.client_id) === target;
}

function matchesMachineFilter(row: OperationsRosterRow, machineId: string | null): boolean {
  if (!machineId) return true;
  const target = machineId.trim().toLowerCase();
  if (!target) return true;
  const rowId = cleanText(row.machine_id)?.toLowerCase() ?? null;
  return rowId === target || getMachineCode(row).toLowerCase() === target;
}

function matchesShiftFilter(row: OperationsRosterRow, shift: string | null): boolean {
  if (!shift) return true;
  if (shift === 'VARIABLE') return isVariableShift(row);
  return getShiftCode(row) === shift;
}

/**
 * Filters a roster by status, client, machine, shift, and search query.
 *
 * Entity/search inputs are normalized with the shared `normalizeOperationsFilter`
 * (single `all`/empty handling for every Operations view); `clientId` additionally
 * accepts the UI selectors `unassigned` and `name:<client name>`.
 */
export function filterRoster<T extends OperationsRosterRow>(
  rows: readonly T[] | null | undefined,
  filter: OperationsRosterFilter = {}
): T[] {
  if (!Array.isArray(rows) || rows.length === 0) return [];

  const normalized = normalizeOperationsFilter({
    machineId: filter.machineId,
    clientId: filter.clientId,
    search: filter.query,
  });
  const machineId = normalized.machineId ?? null;
  const clientId = normalized.clientId ?? null;
  const status = normalizeStatusFilter(filter.status);
  const shift = normalizeShiftFilter(filter.shift);
  const query = normalizeRosterSearchQuery(normalized.search);

  return rows.filter(
    (row) =>
      matchesStatusFilter(row, status) &&
      matchesClientFilter(row, clientId) &&
      matchesMachineFilter(row, machineId) &&
      matchesShiftFilter(row, shift) &&
      matchesSearch(row, query)
  );
}

// ─── Sort ────────────────────────────────────────────────────────────────────

function resolveSortKey(sortKey?: OperationsRosterSortKey | string | null): OperationsRosterSortKey {
  switch (sortKey) {
    case 'date-asc':
    case 'date-desc':
    case 'hours-asc':
    case 'hours-desc':
    case 'meter-asc':
    case 'meter-desc':
      return sortKey;
    // Legacy aliases produced by the current monitor UI.
    case 'time_asc':
      return 'date-asc';
    case 'time_desc':
      return 'date-desc';
    default:
      return 'date-desc';
  }
}

function compareNullableNumber(a: number | null, b: number | null, direction: 1 | -1): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1; // Nulls last in both directions (mirrors `NULLS LAST`).
  if (b === null) return -1;
  return (a - b) * direction;
}

function compareNullableString(a: string | null, b: string | null, direction: 1 | -1): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  if (a === b) return 0;
  return (a < b ? -1 : 1) * direction;
}

function comparePrimaryKey<T extends OperationsRosterRow>(
  a: T,
  b: T,
  sortKey: OperationsRosterSortKey,
  direction: 1 | -1
): number {
  if (sortKey === 'hours-asc' || sortKey === 'hours-desc') {
    return compareNullableNumber(getRunningHours(a), getRunningHours(b), direction);
  }
  if (sortKey === 'meter-asc' || sortKey === 'meter-desc') {
    return compareNullableNumber(getMeterReading(a), getMeterReading(b), direction);
  }

  // date-asc / date-desc: date, then shift start time (RPC time ordering).
  const dateCompare = compareNullableString(getLogDateKey(a), getLogDateKey(b), direction);
  if (dateCompare !== 0) return dateCompare;

  const startCompare = compareNullableNumber(
    parseTimeToMinutes(a.shift_start),
    parseTimeToMinutes(b.shift_start),
    direction
  );
  if (startCompare !== 0) return startCompare;

  // Deterministic secondary ordering mirrored from migration 266.
  const machineCompare = getMachineCode(a).localeCompare(getMachineCode(b));
  if (machineCompare !== 0) return machineCompare;
  return (getShiftCode(a) ?? '').localeCompare(getShiftCode(b) ?? '');
}

function compareTieBreak(a: OperationsRosterRow, b: OperationsRosterRow): number {
  // Newest row first, matching `l.created_at DESC` in migration 266.
  const createdCompare = compareNullableString(
    cleanText(a.created_at),
    cleanText(b.created_at),
    -1
  );
  if (createdCompare !== 0) return createdCompare;
  return getRowIdentity(a).localeCompare(getRowIdentity(b));
}

/**
 * Stable, non-mutating roster sort for the six canonical sort keys.
 * Ties resolve by `created_at` DESC, then `id`/`log_id` ASC, then input order.
 */
export function sortRoster<T extends OperationsRosterRow>(
  rows: readonly T[] | null | undefined,
  sortKey?: OperationsRosterSortKey | string | null
): T[] {
  if (!Array.isArray(rows) || rows.length === 0) return [];
  const resolved = resolveSortKey(sortKey);
  const direction: 1 | -1 = resolved.endsWith('-desc') ? -1 : 1;

  return rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => {
      const primary = comparePrimaryKey(a.row, b.row, resolved, direction);
      if (primary !== 0) return primary;
      const tie = compareTieBreak(a.row, b.row);
      if (tie !== 0) return tie;
      return a.index - b.index;
    })
    .map((entry) => entry.row);
}

// ─── Summary ─────────────────────────────────────────────────────────────────

/**
 * Counts roster rows by the canonical status vocabulary.
 *
 * `entered` counts rows with a submitted log; `breakdown` / `maintenance` are
 * machine-health states that take precedence over unlogged `pending` / `unassigned`
 * slots (matching StatusBadge, Postgres RPCs, and Web/Native KPI strips).
 */
export function summarizeRoster<T extends OperationsRosterRow>(
  rows: readonly T[] | null | undefined
): OperationsRosterSummary {
  const byStatus: Record<OperationsStatus, number> = {
    pending: 0,
    entered: 0,
    unassigned: 0,
    breakdown: 0,
    maintenance: 0,
  };
  const machines = new Set<string>();
  const operators = new Set<string>();
  let totalRunningHours = 0;

  if (Array.isArray(rows)) {
    for (const row of rows) {
      if (!row || typeof row !== 'object') continue;
      const entryStatus = getEntryStatus(row);
      const isBreakdown = isRosterRowBreakdown(row);
      const isMaintenance = isRosterRowMaintenance(row);

      if (entryStatus === 'entered') {
        byStatus.entered += 1;
      } else if (!isBreakdown && !isMaintenance) {
        byStatus[entryStatus] += 1;
      }
      if (isBreakdown) byStatus.breakdown += 1;
      if (isMaintenance) byStatus.maintenance += 1;
      const machineId = cleanText(row.machine_id);
      if (machineId) machines.add(machineId);
      const operatorId = cleanText(row.operator_id);
      if (operatorId) operators.add(operatorId);
      totalRunningHours += getRunningHours(row) ?? 0;
    }
  }

  const total = rows && Array.isArray(rows) ? rows.length : 0;

  return {
    total,
    entered: byStatus.entered,
    pending: byStatus.pending,
    unassigned: byStatus.unassigned,
    breakdown: byStatus.breakdown,
    maintenance: byStatus.maintenance,
    uniqueMachines: machines.size,
    uniqueOperators: operators.size,
    totalRunningHours: roundTo(totalRunningHours, 2),
    byStatus,
  };
}

// ─── Grouping ────────────────────────────────────────────────────────────────

/**
 * Groups rows by machine in first-appearance order. Each group carries its own
 * summary, and its rows keep the caller-provided order (sort before grouping when
 * deterministic ordering is required).
 */
export function groupRosterByMachine<T extends OperationsRosterRow>(
  rows: readonly T[] | null | undefined
): OperationsRosterMachineGroup<T>[] {
  if (!Array.isArray(rows) || rows.length === 0) return [];

  const groups = new Map<string, T[]>();
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const key = cleanText(row.machine_id) || getMachineCode(row) || 'unknown-machine';
    const existing = groups.get(key);
    if (existing) existing.push(row);
    else groups.set(key, [row]);
  }

  return Array.from(groups.entries()).map(([key, groupRows]) => {
    const first = groupRows[0];
    return {
      machineId: key,
      machineCode: getMachineCode(first),
      machineSerialNumber: getMachineSerial(first),
      machineModel: getMachineModel(first),
      clientId: cleanText(first.client_id),
      clientName: getClientName(first),
      siteName: cleanText(first.site_name) ?? cleanText(first.location),
      rows: groupRows,
      summary: summarizeRoster(groupRows),
    };
  });
}

/**
 * Groups rows by IST log date (`YYYY-MM-DD`) in first-appearance order.
 * Rows without a usable date are grouped under `OPERATIONS_ROSTER_UNKNOWN_DATE`
 * at the end of the result.
 */
export function groupRosterByDate<T extends OperationsRosterRow>(
  rows: readonly T[] | null | undefined
): OperationsRosterDateGroup<T>[] {
  if (!Array.isArray(rows) || rows.length === 0) return [];

  const groups = new Map<string, T[]>();
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const key = getLogDateKey(row) ?? OPERATIONS_ROSTER_UNKNOWN_DATE;
    const existing = groups.get(key);
    if (existing) existing.push(row);
    else groups.set(key, [row]);
  }

  const unknown = groups.get(OPERATIONS_ROSTER_UNKNOWN_DATE);
  if (unknown) {
    groups.delete(OPERATIONS_ROSTER_UNKNOWN_DATE);
    groups.set(OPERATIONS_ROSTER_UNKNOWN_DATE, unknown);
  }

  return Array.from(groups.entries()).map(([date, groupRows]) => ({
    date,
    rows: groupRows,
    summary: summarizeRoster(groupRows),
  }));
}
