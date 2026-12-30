/**
 * Shared Audit Log Formatting & Readability Helpers
 *
 * Single source of truth for Web (apps/web) and Native Mobile (apps/mobile).
 * Converts raw audit_logs rows + optional enriched entity lookups into
 * human-readable action titles, machine displays (model, serial, machine ID),
 * modification summaries, and clean detail dialog view models with zero raw
 * UUIDs or noisy system payloads.
 */

export interface AuditMachineDisplayInfo {
  id?: string | null;
  machine_id?: string | null;
  machine_name?: string | null;
  model?: string | null;
  serial_number?: string | null;
  manufacturer?: string | null;
}

export interface AuditClientDisplayInfo {
  id?: string | null;
  company_name?: string | null;
  client_id?: string | null;
}

export interface AuditSiteDisplayInfo {
  id?: string | null;
  site_name?: string | null;
  city?: string | null;
}

export interface AuditFormattableLog {
  id?: string | null;
  user_id?: string | null;
  action: string;
  entity_type?: string | null;
  entity_id?: string | null;
  entity_name?: string | null;
  category?: string | null;
  severity?: string | null;
  actor_name?: string | null;
  actor_role?: string | null;
  ip_address?: string | null;
  metadata?: Record<string, unknown> | null;
  details?: Record<string, unknown> | string | null;
  before_state?: Record<string, unknown> | null;
  after_state?: Record<string, unknown> | null;
  created_at?: string | null;
  user?: {
    id?: string | null;
    full_name?: string | null;
    email?: string | null;
    role?: string | null;
  } | null;
  machine_info?: AuditMachineDisplayInfo | null;
  client_info?: AuditClientDisplayInfo | null;
  site_info?: AuditSiteDisplayInfo | null;
  resolved_names?: Record<string, string> | null;
}

export interface AuditMachineDisplay {
  model: string | null;
  serialNumber: string | null;
  machineId: string | null;
  manufacturer: string | null;
  machineName: string | null;
  hasAny: boolean;
  /** Single-line compact display e.g. "Volvo EC210D • SN: VOL210-2023-004 (M/C-0004)" */
  inlineLabel: string | null;
}

export interface AuditTargetDisplay {
  kind: 'machine' | 'client' | 'user' | 'document' | 'assignment' | 'generic';
  label: string;
  primary: string;
  secondary: string | null;
  tertiary: string | null;
  machine: AuditMachineDisplay | null;
  clientName: string | null;
  clientCode: string | null;
  siteName: string | null;
  linkType: 'machine' | 'client' | 'user' | null;
  linkSearch: string | null;
  linkId: string | null;
}

export interface AuditReadableChange {
  field: string;
  label: string;
  before: string;
  after: string;
}

export interface AuditReadableField {
  key: string;
  label: string;
  value: string;
  /** Optional tone for compact UI emphasis */
  tone?: 'default' | 'positive' | 'warning' | 'danger';
}

export interface AuditDetailViewModel {
  title: string;
  summary: string;
  actorName: string;
  actorRoleLabel: string;
  actorEmail: string | null;
  formattedDateTime: string;
  ipAddress: string | null;
  target: AuditTargetDisplay | null;
  changes: AuditReadableChange[];
  details: AuditReadableField[];
}

export interface AuditEnrichmentIds {
  machineIds: string[];
  clientIds: string[];
  siteIds: string[];
  userIds: string[];
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuidString(value: unknown): value is string {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

/** Return trimmed string only if non-empty and NOT a UUID */
export function nonUuidText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || isUuidString(trimmed)) return null;
  return trimmed;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function pushUuid(set: Set<string>, value: unknown) {
  if (isUuidString(value)) set.add(value.trim());
}

function pushUuidArray(set: Set<string>, value: unknown) {
  if (!Array.isArray(value)) return;
  for (const item of value) {
    pushUuid(set, item);
  }
}

const MACHINE_ID_KEYS = ['machineId', 'machine_id'];
const CLIENT_ID_KEYS = ['clientId', 'client_id', 'previous_client_id', 'previousClientId', 'newClientId', 'new_client_id'];
const SITE_ID_KEYS = ['siteId', 'site_id'];
const USER_ID_KEYS = [
  'operatorId',
  'operator_id',
  'supervisorId',
  'supervisor_id',
  'assignedBy',
  'assigned_by',
  'enteredBy',
  'entered_by',
  'endedBy',
  'ended_by',
  'activated_by',
  'removedBy',
  'removed_by',
  'target_user_id',
  'performed_by_id',
  'approved_by_id',
  'rejected_by_id',
  'owner_id',
  'viewer_id',
  'updated_by',
  'current_supervisor_id',
  'current_operator_id',
  'old_supervisor_id',
  'new_supervisor_id',
];
const USER_ID_ARRAY_KEYS = [
  'supervisor_ids',
  'operator_ids',
  'old_supervisor_ids',
  'new_supervisor_ids',
];

/**
 * Collect unique referenced entity UUIDs across a batch of audit logs so
 * Web (Server Admin) and Mobile (RLS client) can enrich labels in one query batch.
 */
export function collectAuditEnrichmentIds(logs: AuditFormattableLog[]): AuditEnrichmentIds {
  const machineIds = new Set<string>();
  const clientIds = new Set<string>();
  const siteIds = new Set<string>();
  const userIds = new Set<string>();

  for (const log of logs) {
    const entityType = (log.entity_type || '').toLowerCase();
    if (entityType === 'machine') pushUuid(machineIds, log.entity_id);
    if (entityType === 'client' || entityType === 'clients') pushUuid(clientIds, log.entity_id);
    if (entityType === 'user' || entityType === 'employee' || entityType === 'users') {
      pushUuid(userIds, log.entity_id);
    }

    const sources = [
      asRecord(log.metadata),
      asRecord(log.details),
      asRecord(log.before_state),
      asRecord(log.after_state),
    ];

    for (const src of sources) {
      for (const k of MACHINE_ID_KEYS) pushUuid(machineIds, src[k]);
      pushUuidArray(machineIds, src.machine_ids);
      for (const k of CLIENT_ID_KEYS) pushUuid(clientIds, src[k]);
      for (const k of SITE_ID_KEYS) pushUuid(siteIds, src[k]);
      for (const k of USER_ID_KEYS) pushUuid(userIds, src[k]);
      for (const k of USER_ID_ARRAY_KEYS) pushUuidArray(userIds, src[k]);
    }
  }

  return {
    machineIds: Array.from(machineIds),
    clientIds: Array.from(clientIds),
    siteIds: Array.from(siteIds),
    userIds: Array.from(userIds),
  };
}

/** Extract primary machine UUID referenced by an audit log (if any). */
export function getAuditMachineUuid(log: AuditFormattableLog): string | null {
  if ((log.entity_type || '').toLowerCase() === 'machine' && isUuidString(log.entity_id)) {
    return log.entity_id.trim();
  }
  const meta = asRecord(log.metadata);
  const details = asRecord(log.details);
  const after = asRecord(log.after_state);
  const before = asRecord(log.before_state);
  for (const src of [meta, details, after, before]) {
    for (const k of MACHINE_ID_KEYS) {
      if (isUuidString(src[k])) return (src[k] as string).trim();
    }
  }
  return null;
}

/** Extract primary client UUID referenced by an audit log (if any). */
export function getAuditClientUuid(log: AuditFormattableLog): string | null {
  const et = (log.entity_type || '').toLowerCase();
  if ((et === 'client' || et === 'clients') && isUuidString(log.entity_id)) {
    return log.entity_id.trim();
  }
  const meta = asRecord(log.metadata);
  const details = asRecord(log.details);
  const after = asRecord(log.after_state);
  for (const src of [meta, details, after]) {
    for (const k of ['clientId', 'client_id', 'newClientId', 'new_client_id']) {
      if (isUuidString(src[k])) return (src[k] as string).trim();
    }
  }
  return null;
}

/** Extract primary site UUID referenced by an audit log (if any). */
export function getAuditSiteUuid(log: AuditFormattableLog): string | null {
  const meta = asRecord(log.metadata);
  const details = asRecord(log.details);
  const after = asRecord(log.after_state);
  for (const src of [meta, details, after]) {
    for (const k of SITE_ID_KEYS) {
      if (isUuidString(src[k])) return (src[k] as string).trim();
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Complete Human-Readable Action Label Map
// ---------------------------------------------------------------------------

export const SHARED_AUDIT_ACTION_LABELS: Record<string, string> = {
  // Auth
  'auth.login': 'User Signed In',
  'auth.logout': 'User Signed Out',
  'auth.login_failed': 'Login Failed',
  'auth.session_expired': 'Session Expired',
  'user.signup': 'User Registered',

  // Employees / Users
  'user.approved': 'Employee Approved',
  'user.rejected': 'Employee Rejected',
  'user.created': 'Employee Created',
  'user.edited': 'Profile Updated',
  'user.updated': 'Profile Updated',
  'user.password_reset': 'Password Reset',
  'user.activated': 'Account Activated',
  'user.deactivated': 'Account Deactivated',
  'user.role_updated': 'Role Updated',
  'user.supervisor_updated': 'Supervisor Updated',
  'user.profile_change_requested': 'Profile Change Requested',
  'user.profile_change_approved': 'Profile Change Approved',
  'user.profile_change_rejected': 'Profile Change Rejected',
  'user.deleted': 'Employee Deleted',
  'users.bulk_rejected': 'Users Bulk Rejected',
  'employee.created': 'Employee Created',
  'employee.updated': 'Employee Updated',
  'employee.deleted': 'Employee Deleted',
  'employee.activated': 'Employee Activated',
  'employee.deactivated': 'Employee Deactivated',
  'employee.approved': 'Employee Approved',
  'employee.rejected': 'Employee Rejected',
  'employee.role_changed': 'Employee Role Changed',
  'employee.password_reset': 'Employee Password Reset',
  'employee.profile_change_requested': 'Profile Change Requested',
  'employee.profile_change_approved': 'Profile Change Approved',
  'employee.profile_change_rejected': 'Profile Change Rejected',

  // Machines
  'machine.created': 'Machine Created',
  'machine.updated': 'Machine Updated',
  'machine.info_updated': 'Machine Info Updated',
  'machine.reassigned': 'Engineer Reassigned',
  'machine.deleted': 'Machine Deleted',
  'machine.status_changed': 'Machine Status Changed',
  'machine.health_status_changed': 'Health Status Changed',
  'machine.hmr_updated': 'Hour Meter Updated',
  'machine.hour_logged': 'Machine Hour Logged',
  'machine.assigned_to_client': 'Machine Assigned to Client',
  'machine.removed_from_client': 'Machine Removed from Client',
  'machine.client_assignment_updated': 'Client Assignment Updated',
  'machine.client_batch_assigned': 'Machines Assigned to Client',
  'machine.operator_assigned': 'Operator Assigned',
  'machine.operator_shift_assigned': 'Operator Shift Assigned',
  'machine.operator_assignment_ended': 'Operator Unassigned',
  'machine.supervisors_updated': 'Supervisors Updated',
  'machine_log.reviewed': 'Machine Log Reviewed',

  // Assignments
  'assignment.created': 'Assignment Created',
  'assignment.range_ended': 'Assignment Ended',
  'assignment.planned_removed': 'Planned Shift Removed',
  'assignment.backfill_removed': 'Backfill Shift Removed',
  'assignment.client_reassigned_unassigned': 'Unassigned (Client Changed)',
  'assignment.operator_assigned': 'Operator Assigned',
  'assignment.operator_changed': 'Operator Changed',
  'assignment.operator_unassigned': 'Operator Unassigned',
  'assignment.supervisor_assigned': 'Supervisor Assigned',
  'assignment.supervisor_changed': 'Supervisor Changed',
  'assignment.supervisor_unassigned': 'Supervisor Unassigned',
  'operator_machine_assignment.created': 'Operator Assignment Created',

  // Clients & Rental
  'CLIENT_CREATE': 'Client Created',
  'CLIENT_UPDATE': 'Client Updated',
  'client.created': 'Client Created',
  'client.updated': 'Client Updated',
  'client.deleted': 'Client Deleted',
  'client.operator_assigned': 'Client Operator Assigned',
  'client.operator_unassigned_reassigned': 'Operator Reassigned',
  'client.supervisor_assigned': 'Client Supervisor Assigned',
  'client.supervisor_removed': 'Client Supervisor Removed',
  'rental.machine_rented': 'Machine Rented',
  'rental.rental_ended': 'Rental Ended',
  'rental.extended': 'Rental Extended',
  'rental.cancelled': 'Rental Cancelled',
  'rental.dispatched': 'Rental Dispatched',
  'rental.returned': 'Rental Returned',
  'rental.inspected': 'Rental Inspected',
  'rental.damage_reported': 'Damage Reported',

  // Operations
  'ASSISTED_OVERRIDE_ENTRY': 'Assisted Hour Log',
  'operations.log_created': 'Machine Log Created',
  'operations.log_updated': 'Machine Log Updated',
  'operations.log_deleted': 'Machine Log Deleted',
  'operations.shift_started': 'Shift Started',
  'operations.shift_ended': 'Shift Ended',
  'operations.shift_changed': 'Shift Changed',
  'operations.breakdown_created': 'Breakdown Reported',
  'operations.breakdown_updated': 'Breakdown Updated',
  'operations.breakdown_resolved': 'Breakdown Resolved',

  // Documents & Statutory
  'document.view': 'Document Viewed',
  'document.viewed': 'Document Viewed',
  'document.downloaded': 'Document Downloaded',
  'document.uploaded': 'Document Uploaded',
  'document.deleted': 'Document Deleted',
  'document.verified': 'Document Verified',
  'document.rejected': 'Document Rejected',
  'document.replacement_requested': 'Replacement Requested',
  'document.replacement_updated': 'Replacement Updated',
  'document.replacement_approved': 'Replacement Approved',
  'document.replacement_applied': 'Replacement Applied',
  'document.replacement_rejected': 'Replacement Rejected',
  'document.replacement_rejection_acknowledged': 'Rejection Acknowledged',
  'aadhaar.reveal': 'Aadhaar Viewed',
  'bank_account.reveal': 'Bank Details Viewed',

  // Approvals & Hiring
  'approval.approve': 'Approval Granted',
  'approval.reject': 'Approval Rejected',
  'application.submitted': 'Application Submitted',
  'application.note_saved': 'Application Note Saved',
  'application.resume_viewed': 'Resume Viewed',

  // Services
  'service.completed': 'Service Logged',
  'service.reassigned': 'Service Engineer Reassigned',
  'service.created': 'Service Created',
  'service.cancelled': 'Service Cancelled',

  // Permissions & Security
  'permission.role_changed': 'Role Changed',
  'permission.access_granted': 'Access Granted',
  'permission.access_revoked': 'Access Revoked',
  'security.unauthorized_action': 'Unauthorized Action',
  'security.event': 'Security Event',
  'security.rls_violation': 'RLS Violation',
  'security.blocked_mutation': 'Blocked Mutation',

  // System
  'system.settings_updated': 'Settings Updated',
  'system.import_started': 'Data Import Started',
  'system.import_completed': 'Data Import Completed',
  'system.notification_sent': 'Notification Sent',
  'system.reminder_dispatched': 'Reminder Dispatched',
  'system.alert_run_started': 'Cron Alert Started',
  'system.alert_run_completed': 'Cron Alert Finished',
  'manual.reminder.sent': 'Manual Reminder Sent',
  'reminders.sent': 'Scheduled Reminders Sent',
  'notification.resent': 'Notification Resent',
  'import.started': 'Data Import Started',
  'import.completed': 'Data Import Completed',
  'alert_run.started': 'Cron Alert Started',
  'alert_run.completed': 'Cron Alert Finished',
  'settings.updated': 'Settings Updated',
};

export function getAuditActionLabel(action: string, entityType?: string | null): string {
  if (!action) return 'Activity Logged';
  if (action === 'INSERT' && (entityType || '').toLowerCase() === 'machine_hour_logs') {
    return 'Machine Hour Logged';
  }
  if (SHARED_AUDIT_ACTION_LABELS[action]) {
    return SHARED_AUDIT_ACTION_LABELS[action];
  }
  return action
    .split(/[._]/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');
}

// ---------------------------------------------------------------------------
// Formatting Primitives (Human Dates, Times, Enums, Field Labels)
// ---------------------------------------------------------------------------

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatAuditRole(role: string | null | undefined): string {
  if (!role) return 'System';
  const map: Record<string, string> = {
    super_admin: 'Super Admin',
    admin: 'Admin',
    manager: 'Manager',
    supervisor: 'Supervisor',
    hr: 'HR',
    operator: 'Operator',
    system: 'System',
  };
  const key = role.trim().toLowerCase();
  return map[key] || role.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export function formatAuditShortDate(dateStr: unknown): string | null {
  if (typeof dateStr !== 'string' || !dateStr.trim()) return null;
  const isoDateMatch = dateStr.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoDateMatch) {
    const year = Number(isoDateMatch[1]);
    const month = Number(isoDateMatch[2]);
    const day = Number(isoDateMatch[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${day} ${MONTHS[month - 1]} ${year}`;
    }
  }
  const parsed = new Date(dateStr);
  if (Number.isNaN(parsed.getTime())) return nonUuidText(dateStr);
  return `${parsed.getDate()} ${MONTHS[parsed.getMonth()]} ${parsed.getFullYear()}`;
}

export function formatAuditClockTime(timeStr: unknown): string | null {
  if (typeof timeStr !== 'string' || !timeStr.trim()) return null;
  const match = timeStr.trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!match) return nonUuidText(timeStr);
  let hour = Number(match[1]);
  const minute = match[2];
  if (hour < 0 || hour > 23) return nonUuidText(timeStr);
  const period = hour >= 12 ? 'PM' : 'AM';
  hour = hour % 12 || 12;
  return `${hour}:${minute} ${period}`;
}

export function formatAuditTimestamp(dateStr?: string | null): string {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return '—';
  const datePart = `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
  const hour24 = d.getHours();
  const min = String(d.getMinutes()).padStart(2, '0');
  const period = hour24 >= 12 ? 'PM' : 'AM';
  const hour12 = hour24 % 12 || 12;
  return `${datePart}, ${hour12}:${min} ${period}`;
}

const ENUM_LABELS: Record<string, string> = {
  active: 'Active',
  inactive: 'Inactive',
  pending: 'Pending',
  approved: 'Approved',
  rejected: 'Rejected',
  breakdown: 'Breakdown',
  under_maintenance: 'Under Maintenance',
  maintenance: 'Maintenance',
  spare: 'Spare',
  available: 'Available',
  rented: 'On Rent',
  good: 'Good',
  fair: 'Fair',
  poor: 'Poor',
  needs_service: 'Needs Service',
  daily: 'Daily',
  monthly: 'Monthly',
  stored: 'Stored',
  fixed: 'Fixed',
  variable: 'Variable',
  operator: 'Operator',
  supervisor: 'Supervisor',
  admin: 'Admin',
  super_admin: 'Super Admin',
  manager: 'Manager',
  hr: 'HR',
  removed: 'Removed',
  reassigned: 'Reassigned',
  client_reassigned: 'Client Changed',
  activated_for_operator_assignment: 'Activated for operator assignment',
  aadhaar: 'Aadhaar Card',
  driving_license: 'Driving License',
  bank_document: 'Bank Document',
  bank_account: 'Bank Account',
  pan: 'PAN Card',
  resume: 'Resume',
};

function formatHumanEnum(val: string): string {
  const trimmed = val.trim();
  const lower = trimmed.toLowerCase();
  if (ENUM_LABELS[lower]) return ENUM_LABELS[lower];
  if (lower.includes('_') && !trimmed.includes(' ') && !trimmed.includes('@')) {
    return trimmed
      .replace(/_/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase());
  }
  return trimmed;
}

function formatNumber(n: number): string {
  if (!Number.isFinite(n)) return String(n);
  return Number.isInteger(n) ? n.toLocaleString('en-IN') : n.toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

function formatHours(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return `${formatNumber(value)} ${value === 1 ? 'hr' : 'hrs'}`;
  }
  return null;
}

function formatFieldLabel(key: string): string {
  const map: Record<string, string> = {
    startMeter: 'Start Meter',
    start_meter: 'Start Meter',
    endMeter: 'End Meter',
    end_meter: 'End Meter',
    hour_meter: 'Hour Meter',
    runningHours: 'Running Hours',
    running_hours: 'Running Hours',
    overtimeHours: 'Overtime Hours',
    overtime_hours: 'Overtime Hours',
    breakdownHours: 'Breakdown Hours',
    breakdown_hours: 'Breakdown Hours',
    normalWorkingHours: 'Normal Working Hours',
    normal_working_hours: 'Normal Working Hours',
    shiftCode: 'Shift',
    shift_code: 'Shift',
    shift: 'Shift',
    startTime: 'Start Time',
    start_time: 'Start Time',
    endTime: 'End Time',
    end_time: 'End Time',
    shiftStartTime: 'Shift Start',
    shiftEndTime: 'Shift End',
    shiftStart: 'Shift Start',
    shiftEnd: 'Shift End',
    shift_start: 'Shift Start',
    shift_end: 'Shift End',
    condition: 'Condition',
    isStandby: 'Standby',
    standbyReason: 'Standby Reason',
    isBreakdown: 'Breakdown',
    is_breakdown: 'Breakdown',
    entrySource: 'Entry Source',
    entry_source: 'Entry Source',
    isAssistedOverride: 'Assisted Entry',
    is_assisted_override: 'Assisted Entry',
    otBasis: 'OT Calculation',
    clientShiftType: 'Shift Mode',
    clientMachineType: 'Machine Mode',
    health_status: 'Health Status',
    previous_health_status: 'Previous Health',
    new_health_status: 'New Health',
    status: 'Status',
    previous_status: 'Previous Status',
    new_status: 'New Status',
    old_role: 'Previous Role',
    new_role: 'New Role',
    role: 'Role',
    reason: 'Reason',
    endReason: 'End Reason',
    notes: 'Notes',
    note: 'Note',
    decision: 'Decision',
    rejection_reason: 'Rejection Reason',
    assignmentDate: 'Date',
    validFrom: 'Start Date',
    valid_from: 'Start Date',
    validTo: 'End Date',
    valid_to: 'End Date',
    operatorName: 'Operator',
    operator_name: 'Operator',
    supervisorName: 'Supervisor',
    supervisor_name: 'Supervisor',
    clientName: 'Client',
    client_name: 'Client',
    company_name: 'Company Name',
    previousClientName: 'Previous Client',
    previous_client_name: 'Previous Client',
    newClientName: 'New Client',
    new_client_name: 'New Client',
    clientCode: 'Client ID',
    client_code: 'Client ID',
    client_id: 'Client',
    machine_codes: 'Machines',
    machine_count: 'Machine Count',
    model: 'Model',
    serial_number: 'Serial Number',
    year_of_mfg: 'Year of Mfg',
    manufacturer: 'Manufacturer',
    machine_id: 'Machine ID',
    machineCode: 'Machine ID',
    machine_code: 'Machine ID',
    document_type: 'Document Type',
    document_type_code: 'Document Type',
    file_name: 'File Name',
    candidate_name: 'Candidate',
    application_code: 'Application ID',
    old_rating: 'Previous Rating',
    new_rating: 'New Rating',
    user_name: 'Employee',
    target_user_name: 'Employee',
    target_user_role: 'Employee Role',
    target_user_email: 'Email',
    user_email: 'Email',
    full_name: 'Full Name',
    phone: 'Phone',
    location: 'Location',
    city: 'City',
    district: 'District',
    state: 'State',
    street: 'Street',
    address: 'Address',
    shift_time: 'Shift Timing',
    shift_type: 'Shift Mode',
    machine_type: 'Machine Mode',
    gstin: 'GSTIN',
    aadhaar_number: 'Aadhaar',
    license_number: 'License No.',
    rejected_count: 'Rejected Count',
    ended_assignments_count: 'Ended Assignments',
    crossesMidnight: 'Overnight Shift',
    has_aadhaar: 'Aadhaar Uploaded',
    has_license: 'License Uploaded',
    has_bank_details: 'Bank Details Added',
    has_bank_document: 'Bank Document Uploaded',
    field: 'Field Accessed',
  };
  if (map[key]) return map[key];
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function maskAadhaar(val: string): string {
  const digits = val.replace(/\D/g, '');
  if (digits.length >= 4) {
    return `XXXX-XXXX-${digits.slice(-4)}`;
  }
  return 'XXXX-XXXX';
}

function formatReadableValue(
  key: string,
  val: unknown,
  resolvedNames?: Record<string, string> | null
): string | null {
  if (val === null || val === undefined || val === '') return null;

  if (typeof val === 'boolean') return val ? 'Yes' : 'No';

  if (typeof val === 'number') {
    if (key.toLowerCase().includes('hour')) {
      return `${formatNumber(val)} ${val === 1 ? 'hr' : 'hrs'}`;
    }
    if (key === 'year_of_mfg') return String(val);
    return formatNumber(val);
  }

  if (Array.isArray(val)) {
    const items = val
      .map((item) => {
        if (typeof item === 'string') {
          if (isUuidString(item)) return resolvedNames?.[item] || null;
          return formatHumanEnum(item);
        }
        return null;
      })
      .filter((x): x is string => Boolean(x));
    return items.length > 0 ? items.join(', ') : null;
  }

  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return null;
    if (isUuidString(trimmed)) {
      return resolvedNames?.[trimmed] || null;
    }
    if (key === 'aadhaar_number') return maskAadhaar(trimmed);
    if (key.toLowerCase().includes('time') && !key.toLowerCase().includes('shift_time')) {
      return formatAuditClockTime(trimmed) || trimmed;
    }
    if (
      key.toLowerCase().includes('date') ||
      key === 'validFrom' ||
      key === 'valid_from' ||
      key === 'validTo' ||
      key === 'valid_to'
    ) {
      return formatAuditShortDate(trimmed) || trimmed;
    }
    if (key === 'field' || key === 'document_type' || key === 'document_type_code') {
      return formatHumanEnum(trimmed);
    }
    if (trimmed === 'None (Available)') return 'Unassigned (Available)';
    return formatHumanEnum(trimmed);
  }

  return null;
}

function normalizeCompare(val: unknown): string {
  if (val === null || val === undefined || val === '') return '';
  if (typeof val === 'boolean' || typeof val === 'number') return String(val);
  if (typeof val === 'string') return val.trim();
  if (Array.isArray(val)) return [...val].map(normalizeCompare).sort().join('|');
  try {
    return JSON.stringify(val);
  } catch {
    return String(val);
  }
}

// ---------------------------------------------------------------------------
// Machine & Target Resolution (ZERO UUIDs)
// ---------------------------------------------------------------------------

export function resolveAuditMachineDisplay(log: AuditFormattableLog): AuditMachineDisplay {
  const info = log.machine_info;
  const meta = asRecord(log.metadata);
  const details = asRecord(log.details);
  const after = asRecord(log.after_state);
  const before = asRecord(log.before_state);

  const pick = (...values: unknown[]): string | null => {
    for (const v of values) {
      const cleaned = nonUuidText(v);
      if (cleaned) return cleaned;
    }
    return null;
  };

  const model = pick(
    info?.model,
    meta.model,
    details.model,
    after.model,
    before.model
  );
  const serialNumber = pick(
    info?.serial_number,
    meta.serial_number,
    meta.serialNumber,
    details.serial_number,
    details.serialNumber,
    after.serial_number,
    before.serial_number
  );
  const machineId = pick(
    info?.machine_id,
    meta.machineCode,
    meta.machine_code,
    details.machineCode,
    details.machine_code,
    details.machine_id,
    meta.machine_id,
    after.machine_id,
    before.machine_id,
    (log.entity_type || '').toLowerCase() === 'machine' ? log.entity_name : null
  );
  const manufacturer = pick(
    info?.manufacturer,
    meta.manufacturer,
    details.manufacturer,
    after.manufacturer,
    before.manufacturer
  );
  const machineName = pick(
    info?.machine_name,
    meta.machine_name,
    meta.machineName,
    details.machine_name
  );

  const hasAny = Boolean(model || serialNumber || machineId || machineName);

  let inlineLabel: string | null = null;
  if (hasAny) {
    const primary = model || machineName || machineId || serialNumber || '';
    const parts = [primary];
    if (serialNumber && serialNumber !== primary) parts.push(`SN: ${serialNumber}`);
    if (machineId && machineId !== primary) parts.push(machineId);
    inlineLabel = parts.join(' • ');
  }

  return {
    model,
    serialNumber,
    machineId,
    manufacturer,
    machineName,
    hasAny,
    inlineLabel,
  };
}

export function resolveAuditTargetDisplay(log: AuditFormattableLog): AuditTargetDisplay | null {
  const entityType = (log.entity_type || '').toLowerCase();
  const meta = asRecord(log.metadata);
  const details = asRecord(log.details);
  const names = log.resolved_names || {};

  const machine = resolveAuditMachineDisplay(log);
  const machineUuid = getAuditMachineUuid(log);
  const clientName =
    nonUuidText(log.client_info?.company_name) ||
    nonUuidText(meta.client_name) ||
    nonUuidText(meta.clientName) ||
    nonUuidText(meta.company_name) ||
    nonUuidText(details.clientName) ||
    nonUuidText(details.newClientName) ||
    (entityType === 'client' || entityType === 'clients' ? nonUuidText(log.entity_name) : null);
  const clientCode =
    nonUuidText(log.client_info?.client_id) ||
    nonUuidText(meta.client_id) ||
    nonUuidText(meta.client_code) ||
    nonUuidText(meta.clientCode) ||
    nonUuidText(details.clientCode);
  const siteName = nonUuidText(log.site_info?.site_name) || nonUuidText(meta.site_name);
  const clientUuid = getAuditClientUuid(log);

  // Machine entity or machine-centric event
  if (
    entityType === 'machine' ||
    entityType === 'machine_hour_logs' ||
    entityType === 'machine_hour_log' ||
    (entityType === 'operator_machine_assignment' && machine.hasAny) ||
    (machine.hasAny && !entityType)
  ) {
    if (!machine.hasAny) {
      return {
        kind: 'machine',
        label: 'Machine',
        primary: 'Machine Record',
        secondary: null,
        tertiary: null,
        machine: null,
        clientName,
        clientCode,
        siteName,
        linkType: machineUuid ? 'machine' : null,
        linkSearch: null,
        linkId: machineUuid,
      };
    }
    return {
      kind: 'machine',
      label: 'Machine',
      primary: machine.model || machine.machineName || machine.machineId || 'Machine',
      secondary: machine.serialNumber ? `SN: ${machine.serialNumber}` : null,
      tertiary: machine.machineId && machine.machineId !== machine.model ? machine.machineId : null,
      machine,
      clientName,
      clientCode,
      siteName,
      linkType: machineUuid ? 'machine' : null,
      linkSearch: machine.machineId || machine.serialNumber || machine.model,
      linkId: machineUuid,
    };
  }

  // Client entity
  if (entityType === 'client' || entityType === 'clients' || log.action === 'machine.client_batch_assigned') {
    if (clientName || clientCode) {
      return {
        kind: 'client',
        label: 'Client',
        primary: clientName || clientCode || 'Client',
        secondary: clientCode && clientCode !== clientName ? clientCode : null,
        tertiary: siteName,
        machine: machine.hasAny ? machine : null,
        clientName,
        clientCode,
        siteName,
        linkType: clientUuid ? 'client' : null,
        linkSearch: clientName || clientCode,
        linkId: clientUuid,
      };
    }
  }

  // User / Employee entity
  if (entityType === 'user' || entityType === 'employee' || entityType === 'users' || entityType === 'profile_change_request') {
    const resolvedTarget =
      (isUuidString(log.entity_id) ? names[log.entity_id.trim()] : null) ||
      (isUuidString(meta.target_user_id) ? names[(meta.target_user_id as string).trim()] : null);
    const name =
      nonUuidText(log.entity_name) ||
      nonUuidText(meta.target_user_name) ||
      nonUuidText(meta.user_name) ||
      nonUuidText(meta.full_name) ||
      nonUuidText(meta.requester_name) ||
      resolvedTarget ||
      nonUuidText(log.actor_name);
    const roleText = nonUuidText(meta.target_user_role) || nonUuidText(meta.role) || nonUuidText(meta.requester_role);
    if (name) {
      return {
        kind: 'user',
        label: 'Employee',
        primary: name,
        secondary: roleText ? formatAuditRole(roleText) : null,
        tertiary: null,
        machine: null,
        clientName: null,
        clientCode: null,
        siteName: null,
        linkType: 'user',
        linkSearch: name,
        linkId: isUuidString(log.entity_id) ? log.entity_id.trim() : null,
      };
    }
  }

  // Document entity
  if (entityType.includes('document')) {
    const docType = nonUuidText(meta.document_type) || nonUuidText(meta.document_type_code);
    const ownerName = isUuidString(meta.owner_id) ? names[(meta.owner_id as string).trim()] : null;
    const entityResolved = isUuidString(log.entity_id) ? names[log.entity_id.trim()] : null;
    const primary = docType ? formatHumanEnum(docType) : 'Document';
    const secondary = ownerName || entityResolved || nonUuidText(meta.file_name);
    return {
      kind: 'document',
      label: 'Document',
      primary,
      secondary,
      tertiary: null,
      machine: null,
      clientName: null,
      clientCode: null,
      siteName: null,
      linkType: null,
      linkSearch: null,
      linkId: null,
    };
  }

  // Generic readable fallback (NEVER returns UUIDs)
  const cleanEntityName =
    nonUuidText(log.entity_name) && (log.entity_name || '').toLowerCase() !== 'machine_hour_logs'
      ? nonUuidText(log.entity_name)
      : null;
  const cleanType = entityType
    ? entityType.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
    : null;

  if (!cleanEntityName && !cleanType) return null;

  return {
    kind: 'generic',
    label: cleanType || 'Record',
    primary: cleanEntityName || cleanType || 'Record',
    secondary: cleanEntityName && cleanType ? cleanType : null,
    tertiary: null,
    machine: machine.hasAny ? machine : null,
    clientName,
    clientCode,
    siteName,
    linkType: null,
    linkSearch: null,
    linkId: null,
  };
}

// ---------------------------------------------------------------------------
// Diff Extraction (ONLY Genuine Changes, Human-Readable)
// ---------------------------------------------------------------------------

const IGNORED_DIFF_KEYS = new Set([
  'id',
  'updated_at',
  'created_at',
  'machine_id',
  'operator_id',
  'supervisor_id',
  'site_id',
  'idempotency_key',
  'idempotencyKey',
  'machines',
  'machine_ids',
]);

export function extractAuditChanges(log: AuditFormattableLog): AuditReadableChange[] {
  const names = log.resolved_names || {};
  const meta = asRecord(log.metadata);
  const changes: AuditReadableChange[] = [];
  const seen = new Set<string>();

  const pushChange = (field: string, beforeRaw: unknown, afterRaw: unknown) => {
    if (seen.has(field)) return;
    if (IGNORED_DIFF_KEYS.has(field)) return;
    if (normalizeCompare(beforeRaw) === normalizeCompare(afterRaw)) return;

    const beforeFormatted = formatReadableValue(field, beforeRaw, names) ?? 'None';
    const afterFormatted = formatReadableValue(field, afterRaw, names) ?? 'None';
    if (beforeFormatted === afterFormatted) return;

    seen.add(field);
    changes.push({
      field,
      label: formatFieldLabel(field),
      before: beforeFormatted,
      after: afterFormatted,
    });
  };

  // 1. Structured metadata.changes ({ previous, updated })
  const metaChanges = asRecord(meta.changes);
  for (const [key, entry] of Object.entries(metaChanges)) {
    const rec = asRecord(entry);
    if ('previous' in rec || 'updated' in rec) {
      pushChange(key, rec.previous, rec.updated);
    }
  }

  // 2. Explicit previous_* / new_* / old_* pairs on metadata
  const pairs: Array<[string, string, string]> = [
    ['health_status', 'previous_health_status', 'new_health_status'],
    ['status', 'previous_status', 'new_status'],
    ['role', 'old_role', 'new_role'],
    ['client_id', 'previousClientName', 'newClientName'],
    ['client_id', 'previous_client_name', 'new_client_name'],
    ['supervisor_ids', 'old_supervisor_ids', 'new_supervisor_ids'],
    ['rating', 'old_rating', 'new_rating'],
  ];
  for (const [field, prevKey, nextKey] of pairs) {
    if (prevKey in meta || nextKey in meta) {
      pushChange(field, meta[prevKey], meta[nextKey]);
    }
  }

  // 3. before_state vs after_state
  const before = asRecord(log.before_state);
  const after = asRecord(log.after_state);
  const stateKeys = new Set([...Object.keys(before), ...Object.keys(after)]);
  for (const key of stateKeys) {
    pushChange(key, before[key], after[key]);
  }

  return changes;
}

// ---------------------------------------------------------------------------
// Human-Readable Modification Summary (Table Column & Dialog Callout)
// ---------------------------------------------------------------------------

export function buildAuditModificationSummary(log: AuditFormattableLog): string {
  const action = log.action || '';
  const lower = action.toLowerCase();
  const meta = asRecord(log.metadata);
  const detailsObj = asRecord(log.details);
  const detailsStr = nonUuidText(log.details);
  const src: Record<string, unknown> = { ...meta, ...detailsObj };
  const names = log.resolved_names || {};

  const machine = resolveAuditMachineDisplay(log);
  const changes = extractAuditChanges(log);

  const resolvePerson = (...keys: string[]): string | null => {
    for (const k of keys) {
      const val = src[k];
      if (nonUuidText(val)) return nonUuidText(val);
      if (isUuidString(val) && names[val.trim()]) return names[val.trim()];
    }
    return null;
  };

  // Hour log events (machine.hour_logged, INSERT on machine_hour_logs, ASSISTED_OVERRIDE_ENTRY)
  if (
    lower === 'machine.hour_logged' ||
    lower === 'assisted_override_entry' ||
    (lower === 'insert' && (log.entity_type || '').toLowerCase() === 'machine_hour_logs')
  ) {
    const startMeter = src.startMeter ?? src.start_meter;
    const endMeter = src.endMeter ?? src.end_meter;
    const runHrs = src.runningHours ?? src.running_hours;
    const otHrs = src.overtimeHours ?? src.overtime_hours;
    const shiftCode = nonUuidText(src.shiftCode ?? src.shift_code ?? src.shift);
    const startTime = formatAuditClockTime(src.startTime ?? src.start_time);
    const endTime = formatAuditClockTime(src.endTime ?? src.end_time);
    const condition = nonUuidText(src.condition);
    const isStandby = src.isStandby === true;
    const standbyReason = nonUuidText(src.standbyReason);
    const isBreakdown = src.is_breakdown === true || src.isBreakdown === true;
    const isAssisted = src.isAssistedOverride === true || src.is_assisted_override === true;

    const parts: string[] = [];
    if (typeof startMeter === 'number' && typeof endMeter === 'number') {
      const hrsText = formatHours(runHrs);
      parts.push(
        `Meter ${formatNumber(startMeter)} → ${formatNumber(endMeter)}${hrsText ? ` (${hrsText})` : ''}`
      );
    } else if (typeof runHrs === 'number') {
      parts.push(`${formatHours(runHrs)} logged`);
    }
    if (typeof otHrs === 'number' && otHrs > 0) {
      parts.push(`+${formatHours(otHrs)} OT`);
    }
    if (startTime && endTime) {
      parts.push(`${startTime}–${endTime}`);
    } else if (shiftCode) {
      parts.push(shiftCode.toLowerCase().startsWith('shift') ? shiftCode : `Shift ${shiftCode}`);
    }
    if (isBreakdown) {
      parts.push('Breakdown');
    } else if (isStandby) {
      parts.push(standbyReason ? `Standby: ${formatHumanEnum(standbyReason)}` : 'Standby');
    } else if (condition) {
      parts.push(`Condition: ${formatHumanEnum(condition)}`);
    }
    if (isAssisted) {
      parts.push('Assisted entry');
    }
    if (parts.length > 0) return parts.join(' • ');
  }

  // Health / status change
  if (lower === 'machine.health_status_changed' || lower === 'machine.status_changed') {
    const parts = changes.map((c) => `${c.label}: ${c.before} → ${c.after}`);
    const reason = nonUuidText(src.reason);
    if (reason) parts.push(formatHumanEnum(reason));
    if (parts.length > 0) return parts.join(' • ');
  }

  // Client batch assignment
  if (lower === 'machine.client_batch_assigned') {
    const codes = Array.isArray(src.machine_codes)
      ? (src.machine_codes as unknown[]).map(nonUuidText).filter((x): x is string => Boolean(x))
      : [];
    const count = typeof src.machine_count === 'number' ? src.machine_count : codes.length;
    const clientName = nonUuidText(log.client_info?.company_name) || nonUuidText(src.client_name);
    const listText = codes.length > 0 ? ` (${codes.join(', ')})` : '';
    if (count > 0 && clientName) {
      return `Assigned ${count} ${count === 1 ? 'machine' : 'machines'}${listText} to ${clientName}`;
    }
    if (clientName) return `Assigned machines to ${clientName}`;
  }

  // Machine client assignment updated
  if (lower === 'machine.client_assignment_updated') {
    const parts = changes.map((c) => `${c.label}: ${c.before} → ${c.after}`);
    if (parts.length > 0) return parts.join(' • ');
    const prevClient = nonUuidText(src.previous_client_name);
    if (prevClient && !src.client_id) return `Unassigned from ${prevClient}`;
  }

  // Operator assigned / shifted / ended / assignment events
  if (
    lower === 'machine.operator_assigned' ||
    lower === 'machine.operator_shift_assigned' ||
    lower === 'assignment.created' ||
    lower === 'operator_machine_assignment.created'
  ) {
    const opName = resolvePerson('operatorName', 'operator_name', 'operatorId', 'operator_id');
    const shiftCode = nonUuidText(src.shiftCode ?? src.shift_code);
    const startT = formatAuditClockTime(src.shiftStartTime ?? src.shiftStart ?? src.shift_start);
    const endT = formatAuditClockTime(src.shiftEndTime ?? src.shiftEnd ?? src.shift_end);
    const validFrom = formatAuditShortDate(src.validFrom ?? src.valid_from ?? src.assignmentDate);

    const parts: string[] = [];
    if (opName) parts.push(`${opName} assigned`);
    if (shiftCode) parts.push(`Shift ${shiftCode}${startT && endT ? ` (${startT}–${endT})` : ''}`);
    else if (startT && endT) parts.push(`${startT}–${endT}`);
    if (validFrom) parts.push(`From ${validFrom}`);
    if (parts.length > 0) return parts.join(' • ');
  }

  if (
    lower === 'machine.operator_assignment_ended' ||
    lower === 'assignment.range_ended' ||
    lower === 'assignment.planned_removed' ||
    lower === 'assignment.backfill_removed'
  ) {
    const opName = resolvePerson('operatorName', 'operator_name', 'operatorId', 'operator_id');
    const shiftCode = nonUuidText(src.shiftCode ?? src.shift_code);
    const dateText = formatAuditShortDate(src.assignmentDate ?? src.validTo ?? src.valid_to);
    const reason = nonUuidText(src.endReason ?? src.reason);

    const parts: string[] = [];
    if (opName) parts.push(`${opName} removed`);
    else parts.push('Operator removed');
    if (shiftCode) parts.push(`Shift ${shiftCode}`);
    if (dateText) parts.push(dateText);
    if (reason) parts.push(`Reason: ${formatHumanEnum(reason)}`);
    return parts.join(' • ');
  }

  if (lower === 'assignment.client_reassigned_unassigned') {
    const opName = resolvePerson('operatorId', 'operator_id');
    const prevClient = nonUuidText(src.previousClientName);
    const newClient = nonUuidText(src.newClientName);
    const parts: string[] = [];
    if (opName) parts.push(`${opName} unassigned`);
    else parts.push('Operator unassigned');
    if (prevClient && newClient) parts.push(`Client: ${prevClient} → ${newClient}`);
    return parts.join(' • ');
  }

  if (lower === 'machine.supervisors_updated') {
    const supIds = Array.isArray(src.supervisor_ids) ? src.supervisor_ids : [];
    const supNames = supIds
      .map((id) => (isUuidString(id) ? names[id.trim()] : null))
      .filter((x): x is string => Boolean(x));
    if (supNames.length > 0) return `Supervisors: ${supNames.join(', ')}`;
    return 'Supervisor roster updated';
  }

  // Client operator / supervisor events
  if (lower.startsWith('client.')) {
    const person = resolvePerson(
      'operatorName',
      'supervisorName',
      'operatorId',
      'supervisorId',
      'operator_id',
      'supervisor_id'
    );
    const clientName = nonUuidText(src.clientName ?? src.client_name ?? src.newClientName);
    const prevClient = nonUuidText(src.previousClientName);
    if (lower === 'client.operator_unassigned_reassigned' && prevClient && clientName) {
      return `${person ? `${person}: ` : ''}${prevClient} → ${clientName}`;
    }
    if (person && clientName) return `${person} • ${clientName}`;
    if (clientName) return clientName;
  }

  if (lower === 'client_create' || lower === 'client_update') {
    const company = nonUuidText(src.company_name);
    const code = nonUuidText(src.client_code ?? src.client_id);
    const shiftType = nonUuidText(src.shift_type);
    const machineType = nonUuidText(src.machine_type);
    const parts: string[] = [];
    if (company) parts.push(company);
    if (code) parts.push(code);
    if (shiftType || machineType) {
      parts.push(
        [shiftType ? `Shift: ${formatHumanEnum(shiftType)}` : null, machineType ? `Machine: ${formatHumanEnum(machineType)}` : null]
          .filter(Boolean)
          .join(', ')
      );
    }
    if (parts.length > 0) return parts.join(' • ');
  }

  // Machine log review
  if (lower === 'machine_log.reviewed') {
    const st = nonUuidText(src.status);
    const notes = nonUuidText(src.notes);
    return [st ? `Review: ${formatHumanEnum(st)}` : null, notes].filter(Boolean).join(' • ') || 'Hour log reviewed';
  }

  // User profile change requests
  if (lower === 'user.profile_change_approved' || lower === 'user.profile_change_requested') {
    const targetName = resolvePerson('target_user_name', 'requester_name', 'target_user_id');
    const changedObj = asRecord(src.applied_changes ?? src.requested_fields);
    const fieldNames = Object.keys(changedObj).slice(0, 4).map(formatFieldLabel);
    const extraCount = Math.max(0, Object.keys(changedObj).length - 4);
    const fieldsText = fieldNames.length > 0 ? `${fieldNames.join(', ')}${extraCount > 0 ? ` +${extraCount} more` : ''}` : '';
    const prefix = targetName ? `${targetName}: ` : '';
    return fieldsText ? `${prefix}Updated ${fieldsText}` : `${prefix}Profile changes ${lower.includes('approved') ? 'approved' : 'requested'}`;
  }

  if (lower === 'user.supervisor_updated') {
    const targetName = resolvePerson('user_name', 'target_user_name');
    const newSups = formatReadableValue('new_supervisor_ids', src.new_supervisor_ids, names);
    const oldSups = formatReadableValue('old_supervisor_ids', src.old_supervisor_ids, names);
    if (oldSups || newSups) {
      return `${targetName ? `${targetName}: ` : ''}${oldSups || 'None'} → ${newSups || 'None'}`;
    }
  }

  if (lower === 'users.bulk_rejected') {
    const count = typeof src.rejected_count === 'number' ? src.rejected_count : null;
    if (count !== null) return `Rejected ${count} pending ${count === 1 ? 'account' : 'accounts'}`;
  }

  // Document & statutory events
  if (lower.startsWith('document.') || lower === 'aadhaar.reveal' || lower === 'bank_account.reveal') {
    const docType = nonUuidText(src.document_type ?? src.document_type_code ?? src.field);
    const docLabel = docType ? formatHumanEnum(docType) : 'Document';
    const targetPerson = resolvePerson('owner_id', 'target_user_id');
    const reason = nonUuidText(src.rejection_reason);
    const parts: string[] = [docLabel];
    if (targetPerson) parts.push(`for ${targetPerson}`);
    if (reason) parts.push(`Reason: ${reason}`);
    return parts.join(' • ');
  }

  // Approval events
  if (lower === 'approval.approve' || lower === 'approval.reject') {
    const note = nonUuidText(src.note);
    return note ? `Note: ${note}` : lower === 'approval.approve' ? 'Request approved' : 'Request rejected';
  }

  // Hiring events
  if (lower.startsWith('application.')) {
    const appCode = nonUuidText(src.application_code);
    const cand = nonUuidText(src.candidate_name);
    const file = nonUuidText(src.file_name);
    const parts = [cand, appCode, file].filter(Boolean) as string[];
    if (changes.length > 0) {
      parts.push(...changes.map((c) => `${c.label}: ${c.before} → ${c.after}`));
    }
    if (parts.length > 0) return parts.join(' • ');
  }

  // Auth events
  if (lower === 'auth.login' || lower === 'auth.logout' || lower === 'auth.login_failed') {
    const email = nonUuidText(src.user_email ?? log.user?.email);
    const verb =
      lower === 'auth.login'
        ? 'Signed in'
        : lower === 'auth.logout'
          ? 'Signed out'
          : 'Failed sign-in attempt';
    return email ? `${verb} (${email})` : verb;
  }

  // Plain readable string details (e.g. user.activated, user.deactivated, user.role_updated)
  if (detailsStr && !detailsStr.includes('{')) {
    return detailsStr;
  }

  // Any detected field changes
  if (changes.length > 0) {
    return changes
      .slice(0, 3)
      .map((c) => `${c.label}: ${c.before} → ${c.after}`)
      .join(' • ');
  }

  // Machine info fallback (never raw UUID)
  if (machine.inlineLabel) {
    return `${getAuditActionLabel(action, log.entity_type)} — ${machine.inlineLabel}`;
  }

  // General readable user/entity fallback (never raw UUID!)
  const userName = nonUuidText(src.target_user_name ?? src.user_name ?? src.full_name ?? log.entity_name);
  if (userName) {
    return `${getAuditActionLabel(action, log.entity_type)} — ${userName}`;
  }

  return getAuditActionLabel(action, log.entity_type);
}

// ---------------------------------------------------------------------------
// Clean Detail Dialog View Model (Zero Raw JSON, Zero Unwanted IDs)
// ---------------------------------------------------------------------------

const HIDDEN_DETAIL_KEYS = new Set([
  // Raw IDs / UUIDs / keys
  'id',
  'logId',
  'log_id',
  'assignmentId',
  'assignment_id',
  'idempotencyKey',
  'idempotency_key',
  'machineId',
  'machine_id',
  'operatorId',
  'operator_id',
  'supervisorId',
  'supervisor_id',
  'clientId',
  'client_id',
  'previous_client_id',
  'previousClientId',
  'newClientId',
  'new_client_id',
  'siteId',
  'site_id',
  'enteredBy',
  'entered_by',
  'assignedBy',
  'assigned_by',
  'endedBy',
  'ended_by',
  'removedBy',
  'removed_by',
  'activated_by',
  'performed_by_id',
  'approved_by_id',
  'rejected_by_id',
  'target_user_id',
  'viewer_id',
  'owner_id',
  'updated_by',
  'job_id',
  'request_id',
  'change_request_id',
  'approval_request_id',
  'document_id',
  'user_ids',
  'machine_ids',
  'current_supervisor_id',
  'current_operator_id',
  'old_supervisor_id',
  'new_supervisor_id',
  // Internal technical noise / storage paths
  'staging_session',
  'staging_path',
  'storage_path',
  'thumb_path',
  'final_storage_path',
  'final_thumb_path',
  'files_removed',
  'bucket',
  'is_staging',
  'mime_type',
  'file_size_bytes',
  'relievedOtherClients',
  'changes',
  'applied_changes',
  'requested_fields',
  'created_at',
  'updated_at',
  'assignedAt',
  'otBasis',
  'clientShiftType',
  'clientMachineType',
  // Redundant fields already shown in Actor / Target / Diff cards
  'performed_by_name',
  'performed_by_role',
  'performed_by_email',
  'approved_by_name',
  'approved_by_role',
  'approved_by_email',
  'approved_by',
  'rejected_by_name',
  'rejected_by_role',
  'rejected_by_email',
  'updated_by_name',
  'updated_by_email',
  'reset_by',
  'reset_by_name',
  'viewer_role',
  'previous_health_status',
  'new_health_status',
  'previous_status',
  'new_status',
  'old_role',
  'new_role',
  'old_rating',
  'new_rating',
  'old_supervisor_ids',
  'new_supervisor_ids',
  'previousClientName',
  'previous_client_name',
  'newClientName',
  'new_client_name',
  'model',
  'serial_number',
  'serialNumber',
  'machineCode',
  'machine_code',
  'manufacturer',
  'machine_name',
  'user_emails',
  'state_id',
]);

export function buildAuditDetailViewModel(log: AuditFormattableLog): AuditDetailViewModel {
  const title = getAuditActionLabel(log.action, log.entity_type);
  const summary = buildAuditModificationSummary(log);
  const actorName =
    nonUuidText(log.actor_name) ||
    nonUuidText(log.user?.full_name) ||
    'System';
  const actorRoleLabel = formatAuditRole(log.actor_role || log.user?.role);
  const actorEmail =
    nonUuidText(log.user?.email) && log.user?.email !== '[Hidden]'
      ? nonUuidText(log.user?.email)
      : null;
  const formattedDateTime = formatAuditTimestamp(log.created_at);
  const ipAddress = nonUuidText(log.ip_address);
  const target = resolveAuditTargetDisplay(log);
  const changes = extractAuditChanges(log);

  const meta = asRecord(log.metadata);
  const detailsObj = asRecord(log.details);
  const merged: Record<string, unknown> = { ...meta, ...detailsObj };
  const names = log.resolved_names || {};

  // Combine start/end time into a single friendly Shift Timing row when both exist
  const combinedItems: AuditReadableField[] = [];
  const usedKeys = new Set<string>();

  const startT = formatAuditClockTime(merged.startTime ?? merged.start_time ?? merged.shiftStartTime ?? merged.shiftStart ?? merged.shift_start);
  const endT = formatAuditClockTime(merged.endTime ?? merged.end_time ?? merged.shiftEndTime ?? merged.shiftEnd ?? merged.shift_end);
  if (startT && endT) {
    combinedItems.push({
      key: 'shift_timing',
      label: 'Shift Timing',
      value: `${startT} – ${endT}`,
    });
    usedKeys.add('startTime');
    usedKeys.add('start_time');
    usedKeys.add('endTime');
    usedKeys.add('end_time');
    usedKeys.add('shiftStartTime');
    usedKeys.add('shiftEndTime');
    usedKeys.add('shiftStart');
    usedKeys.add('shiftEnd');
    usedKeys.add('shift_start');
    usedKeys.add('shift_end');
  }

  const changedFieldKeys = new Set(changes.map((c) => c.field));
  // For machine hour logs, prefer clean ordered fields first
  const priorityOrder = [
    'shift_timing',
    'shiftCode',
    'shift_code',
    'shift',
    'startMeter',
    'start_meter',
    'endMeter',
    'end_meter',
    'runningHours',
    'running_hours',
    'overtimeHours',
    'overtime_hours',
    'breakdownHours',
    'breakdown_hours',
    'normalWorkingHours',
    'normal_working_hours',
    'condition',
    'isStandby',
    'standbyReason',
    'isBreakdown',
    'is_breakdown',
    'entrySource',
    'entry_source',
    'isAssistedOverride',
    'is_assisted_override',
    'operatorName',
    'operator_name',
    'supervisorName',
    'supervisor_name',
    'clientName',
    'client_name',
    'company_name',
    'machine_codes',
    'machine_count',
    'reason',
    'endReason',
    'rejection_reason',
    'notes',
    'note',
  ];

  // Skip target fields already displayed clearly in the Target Card
  if (target?.kind === 'client') {
    usedKeys.add('clientName');
    usedKeys.add('client_name');
    usedKeys.add('company_name');
    usedKeys.add('clientCode');
    usedKeys.add('client_code');
  }
  if (target?.kind === 'user') {
    usedKeys.add('target_user_name');
    usedKeys.add('user_name');
    usedKeys.add('full_name');
    usedKeys.add('target_user_role');
  }

  const detailMap = new Map<string, AuditReadableField>();
  for (const item of combinedItems) {
    detailMap.set(item.key, item);
  }

  for (const [key, rawValue] of Object.entries(merged)) {
    if (HIDDEN_DETAIL_KEYS.has(key) || usedKeys.has(key) || changedFieldKeys.has(key)) {
      continue;
    }
    // Skip zero-noise optional booleans/zeros that add clutter unless meaningful
    if (key === 'standbyReason' && !rawValue) continue;
    if ((key === 'breakdown_minutes' || key === 'maintenance_minutes') && rawValue === 0) continue;
    if (key === 'breakdown_hours' && rawValue === 0) continue;
    if (key === 'is_breakdown' && rawValue === false) continue;
    if (key === 'isStandby' && rawValue === false) continue;
    if (key === 'ended_assignments_count' && rawValue === 0) continue;
    if (key === 'crossesMidnight' && rawValue === false) continue;
    if (rawValue === '[Hidden]') continue;

    // Deduplicate snake_case / camelCase siblings that already got formatted
    const label = formatFieldLabel(key);
    const alreadyHasLabel = Array.from(detailMap.values()).some((d) => d.label === label);
    if (alreadyHasLabel) continue;

    const formatted = formatReadableValue(key, rawValue, names);
    if (!formatted) continue;

    let tone: AuditReadableField['tone'] = 'default';
    if (key === 'condition' && formatted.toLowerCase() === 'good') tone = 'positive';
    if (key === 'condition' && formatted.toLowerCase() === 'poor') tone = 'danger';
    if (key === 'isStandby' && rawValue === true) tone = 'warning';
    if ((key === 'is_breakdown' || key === 'isBreakdown') && rawValue === true) tone = 'danger';
    if (key === 'status' && formatted.toLowerCase() === 'rejected') tone = 'danger';
    if (key === 'status' && formatted.toLowerCase() === 'approved') tone = 'positive';

    detailMap.set(key, {
      key,
      label,
      value: formatted,
      tone,
    });
  }

  // Sort by priorityOrder first, then preserve remaining insertion order
  const orderedDetails: AuditReadableField[] = [];
  for (const k of priorityOrder) {
    const entry = detailMap.get(k);
    if (entry) {
      orderedDetails.push(entry);
      detailMap.delete(k);
    }
  }
  for (const entry of detailMap.values()) {
    orderedDetails.push(entry);
  }

  return {
    title,
    summary,
    actorName,
    actorRoleLabel,
    actorEmail,
    formattedDateTime,
    ipAddress,
    target,
    changes,
    details: orderedDetails,
  };
}

/** Produce clean human-readable text suitable for clipboard copy (no raw JSON / UUIDs). */
export function formatAuditDetailPlainText(model: AuditDetailViewModel): string {
  const lines: string[] = [
    model.title,
    `Summary: ${model.summary}`,
    `Performed By: ${model.actorName} (${model.actorRoleLabel})`,
    `Date & Time: ${model.formattedDateTime}`,
  ];
  if (model.ipAddress) lines.push(`IP Address: ${model.ipAddress}`);
  if (model.target) {
    if (model.target.machine) {
      const m = model.target.machine;
      const parts = [
        m.model ? `Model: ${m.model}` : null,
        m.serialNumber ? `Serial: ${m.serialNumber}` : null,
        m.machineId ? `Machine ID: ${m.machineId}` : null,
      ].filter(Boolean);
      lines.push(`Machine: ${parts.join(' | ')}`);
    } else {
      lines.push(`${model.target.label}: ${model.target.primary}${model.target.secondary ? ` (${model.target.secondary})` : ''}`);
    }
  }
  if (model.changes.length > 0) {
    lines.push('Changes:');
    for (const c of model.changes) {
      lines.push(`  - ${c.label}: ${c.before} -> ${c.after}`);
    }
  }
  if (model.details.length > 0) {
    lines.push('Details:');
    for (const d of model.details) {
      lines.push(`  - ${d.label}: ${d.value}`);
    }
  }
  return lines.join('\n');
}
