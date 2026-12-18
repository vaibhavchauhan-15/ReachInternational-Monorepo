/**
 * ReachInternational Dashboard Domain Types
 *
 * Strict role-specific DTOs for the 6-role dashboard architecture.
 * Each role gets its own read model — no "fetch everything then hide" pattern.
 */

// ---------------------------------------------------------------------------
// Role union
// ---------------------------------------------------------------------------

export type DashboardRole =
  | "super_admin"
  | "admin"
  | "manager"
  | "supervisor"
  | "hr"
  | "operator";

// ---------------------------------------------------------------------------
// Shared primitives
// ---------------------------------------------------------------------------

export type DashboardTimeframe = "1d" | "week" | "month" | "year";

export type DashboardChartTone =
  | "primary"
  | "success"
  | "warning"
  | "error"
  | "info"
  | "violet"
  | "neutral";

export interface DashboardDailyMetricPoint {
  date: string;
  label: string;
  logs: number;
  runningHours: number;
  overtimeHours: number;
  breakdowns: number;
  activeOperators?: number;
}

export interface DashboardSeriesItem {
  key: string;
  label: string;
  value: number;
  secondaryValue?: number;
  tone: DashboardChartTone;
}

export interface DashboardHistogramBin {
  bucket: string;
  count: number;
  percentage?: number;
  tone?: DashboardChartTone;
}

export interface DashboardAuditTrendPoint {
  date: string;
  label: string;
  events: number;
}

export interface SuperAdminTimeframeSlice {
  dailyTrend: DashboardDailyMetricPoint[];
  fleetStatus: DashboardSeriesItem[];
  shiftDurationHistogram?: DashboardHistogramBin[];
  topClients: DashboardSeriesItem[];
  roleDistribution: DashboardSeriesItem[];
  auditTrend: DashboardAuditTrendPoint[];
  auditCategories: DashboardSeriesItem[];
  approvalsBreakdown?: DashboardSeriesItem[];
  auditSeverity?: DashboardSeriesItem[];
  summary: {
    logs: number;
    runningHours: number;
    overtimeHours: number;
    breakdowns: number;
    fleetCount: number;
    shiftCount?: number;
    activeClients: number;
    totalClients?: number;
    usersCount: number;
    inactiveUsers?: number;
    auditEvents: number;
    criticalAuditEvents?: number;
    warningAuditEvents?: number;
    approvalsTotal?: number;
    pendingApprovals?: number;
    approvalRatePct?: number;
  };
}

export interface SuperAdminAnalyticsDTO {
  dailyTrend?: DashboardDailyMetricPoint[];
  fleetStatus?: DashboardSeriesItem[];
  shiftDurationHistogram?: DashboardHistogramBin[];
  topClients?: DashboardSeriesItem[];
  roleDistribution?: DashboardSeriesItem[];
  auditTrend?: DashboardAuditTrendPoint[];
  auditCategories?: DashboardSeriesItem[];
  approvalsBreakdown?: DashboardSeriesItem[];
  auditSeverity?: DashboardSeriesItem[];
  byTimeframe?: Partial<Record<DashboardTimeframe, SuperAdminTimeframeSlice>>;
}

export interface AdminTimeframeSlice {
  dailyTrend: DashboardDailyMetricPoint[];
  fleetStatus: DashboardSeriesItem[];
  shiftDurationHistogram: DashboardHistogramBin[];
  topClients: DashboardSeriesItem[];
  roleDistribution: DashboardSeriesItem[];
  approvalsBreakdown?: DashboardSeriesItem[];
  summary: {
    logs: number;
    breakdowns: number;
    overtimeEntries: number;
    fleetCount: number;
    shiftCount: number;
    activeClients: number;
    usersCount: number;
    approvalsTotal?: number;
    pendingApprovals?: number;
    docApprovals?: number;
    registrationApprovals?: number;
    conflictApprovals?: number;
  };
}

export interface AdminAnalyticsDTO {
  dailyTrend?: DashboardDailyMetricPoint[];
  fleetStatus?: DashboardSeriesItem[];
  shiftDurationHistogram?: DashboardHistogramBin[];
  topClients?: DashboardSeriesItem[];
  roleDistribution?: DashboardSeriesItem[];
  approvalsBreakdown?: DashboardSeriesItem[];
  byTimeframe?: Partial<Record<DashboardTimeframe, AdminTimeframeSlice>>;
}

export interface ManagerTimeframeSlice {
  dailyTrend: DashboardDailyMetricPoint[];
  fleetStatus: DashboardSeriesItem[];
  meterAgeHistogram: DashboardHistogramBin[];
  shiftDurationHistogram: DashboardHistogramBin[];
  topClients: DashboardSeriesItem[];
  summary: {
    logs: number;
    runningHours: number;
    overtimeHours?: number;
    breakdowns?: number;
    overtimeEntries?: number;
    standbyEntries?: number;
    fleetCount: number;
    rentedMachines: number;
    availableMachines?: number;
    spareMachines: number;
    breakdownMachines: number;
    highWearMachines?: number;
    rentPct: number;
    shiftCount: number;
    activeClients: number;
    totalClients?: number;
  };
}

export interface ManagerAnalyticsDTO {
  dailyTrend?: DashboardDailyMetricPoint[];
  fleetStatus?: DashboardSeriesItem[];
  meterAgeHistogram?: DashboardHistogramBin[];
  shiftDurationHistogram?: DashboardHistogramBin[];
  topClients?: DashboardSeriesItem[];
  byTimeframe?: Partial<Record<DashboardTimeframe, ManagerTimeframeSlice>>;
}

export interface SupervisorTimeframeSlice {
  dailyTrend: DashboardDailyMetricPoint[];
  shiftCompliance?: DashboardSeriesItem[];
  shiftDurationHistogram: DashboardHistogramBin[];
  topMachines: DashboardSeriesItem[];
  fleetStatus?: DashboardSeriesItem[];
  topOperators?: DashboardSeriesItem[];
  summary: {
    submitted: number;
    pending: number;
    totalOperators?: number;
    breakdowns: number;
    overtimeEntries: number;
    logs: number;
    runningHours?: number;
    assistedEntries?: number;
    conflicts?: number;
    agedPending?: number;
    fleetCount?: number;
    activeOperatorsCount?: number;
    shiftCount: number;
    activeMachines: number;
  };
}

export interface SupervisorAnalyticsDTO {
  dailyTrend?: DashboardDailyMetricPoint[];
  shiftCompliance?: DashboardSeriesItem[];
  shiftDurationHistogram?: DashboardHistogramBin[];
  topMachines?: DashboardSeriesItem[];
  fleetStatus?: DashboardSeriesItem[];
  topOperators?: DashboardSeriesItem[];
  byTimeframe?: Partial<Record<DashboardTimeframe, SupervisorTimeframeSlice>>;
}

export interface HRTimeframeSlice {
  dailyAttendanceTrend: DashboardDailyMetricPoint[];
  roleDistribution: DashboardSeriesItem[];
  profileRequestsBreakdown?: DashboardSeriesItem[];
  shiftDurationHistogram: DashboardHistogramBin[];
  documentVerification?: DashboardSeriesItem[];
  payrollStatus?: DashboardSeriesItem[];
  hiringPipeline?: DashboardSeriesItem[];
  summary: {
    logs: number;
    activeOperators: number;
    attendanceRatePct?: number;
    overtimeEntries?: number;
    longShifts?: number;
    usersCount: number;
    profileCompletePct?: number;
    inactiveUsers?: number;
    pendingRequests?: number;
    totalRequests?: number;
    documentsTotal?: number;
    pendingDocuments?: number;
    rejectedDocuments?: number;
    payrollStatements?: number;
    draftPayrolls?: number;
    paidPayrolls?: number;
    payrollOtHours?: number;
    openRoles?: number;
    applicationsTotal?: number;
    newApplications?: number;
    shiftCount: number;
  };
}

export interface HRAnalyticsDTO {
  dailyAttendanceTrend?: DashboardDailyMetricPoint[];
  roleDistribution?: DashboardSeriesItem[];
  profileRequestsBreakdown?: DashboardSeriesItem[];
  shiftDurationHistogram?: DashboardHistogramBin[];
  documentVerification?: DashboardSeriesItem[];
  payrollStatus?: DashboardSeriesItem[];
  hiringPipeline?: DashboardSeriesItem[];
  byTimeframe?: Partial<Record<DashboardTimeframe, HRTimeframeSlice>>;
}

export interface OperatorTimeframeSlice {
  dailyTrend: DashboardDailyMetricPoint[];
  shiftDurationHistogram: DashboardHistogramBin[];
  shiftMix?: DashboardSeriesItem[];
  coverage: {
    submitted: number;
    pending: number;
    total: number;
    runningHours: number;
  };
  summary: {
    logs: number;
    runningHours: number;
    normalHours?: number;
    overtimeHours?: number;
    breakdowns?: number;
    standbyEntries?: number;
    daysLogged?: number;
    pending7d?: number;
    shiftCount: number;
  };
}

export interface OperatorAnalyticsDTO {
  dailyTrend?: DashboardDailyMetricPoint[];
  shiftDurationHistogram?: DashboardHistogramBin[];
  shiftMix?: DashboardSeriesItem[];
  pending7d?: number;
  todayCoverage?: {
    submitted: number;
    pending: number;
    total: number;
    runningHours: number;
  };
  byTimeframe?: Partial<Record<DashboardTimeframe, OperatorTimeframeSlice>>;
}

export interface DashboardAlert {
  id: string;
  severity: "critical" | "warning" | "info" | "success";
  title: string;
  description?: string;
  actionUrl?: string;
}

// ---------------------------------------------------------------------------
// Super Admin Dashboard DTO
// ---------------------------------------------------------------------------

export interface SuperAdminDashboardDTO {
  totalUsers: number;
  inactiveUsers?: number;
  activeMachines: number;
  totalClients: number;
  activeAssignments: number;
  todayLogs: number;
  recentAuditActions: number;
  alerts: DashboardAlert[];
  analytics?: SuperAdminAnalyticsDTO;
}

// ---------------------------------------------------------------------------
// Admin Dashboard DTO
// ---------------------------------------------------------------------------

export interface AdminDashboardDTO {
  totalMachines: number;
  activeUsers: number;
  totalClients: number;
  activeAssignments: number;
  todayLogs: number;
  operationalKpis: {
    breakdowns: number;
    overlappingLogs?: number;
    overtimeEntries: number;
    incompleteEntries?: number;
  };
  alerts: DashboardAlert[];
  analytics?: AdminAnalyticsDTO;
}

// ---------------------------------------------------------------------------
// Manager Dashboard DTO
// ---------------------------------------------------------------------------

export interface ManagerDashboardDTO {
  machineUtilization: {
    total: number;
    active?: number;
    rented: number;
    spare: number;
    breakdown: number;
  };
  operationsToday: {
    totalLogs: number;
    totalHours: number;
  };
  totalClients?: number;
  activeAssignments: number;
  alerts: DashboardAlert[];
  analytics?: ManagerAnalyticsDTO;
}

// ---------------------------------------------------------------------------
// Supervisor Dashboard DTO
// ---------------------------------------------------------------------------

export interface SupervisorDashboardDTO {
  assignedMachines: number;
  assignedOperators: number;
  agedPending?: number;
  todayLogs: {
    submitted: number;
    pending: number;
  };
  breakdowns: number;
  overtimeEntries: number;
  alerts: DashboardAlert[];
  analytics?: SupervisorAnalyticsDTO;
}

// ---------------------------------------------------------------------------
// HR Dashboard DTO
// ---------------------------------------------------------------------------

export interface HRDashboardDTO {
  totalEmployees: number;
  inactiveUsers?: number;
  profileCompletePct?: number;
  activeOperators: number;
  pendingProfileChanges?: number;
  todayLogsCount: number;
  openRoles?: number;
  newApplications?: number;
  alerts: DashboardAlert[];
  analytics?: HRAnalyticsDTO;
}

// ---------------------------------------------------------------------------
// Operator Dashboard DTO
// ---------------------------------------------------------------------------

export interface OperatorDashboardDTO {
  hasMachine?: boolean;
  hasClient?: boolean;
  operator?: {
    id: string;
    name: string;
  } | null;
  machine?: {
    id: string;
    name: string;
    model: string;
    serialNumber: string;
  } | null;
  client?: {
    id: string;
    name: string;
    site: string;
  } | null;
  today: {
    entryStatus: "pending" | "submitted" | "partial";
    lastHmr: number | null;
    submittedCount?: number;
    totalAssignedCount?: number;
    totalRunningHoursToday?: number;
  };
  shift?: {
    start: string;
    end: string;
  };
  assigned_shifts?: Array<{
    /**
     * Client shift code (e.g. "A" / "S1"), or null for variable-shift clients.
     * `get_operator_dashboard` deliberately returns NULL here for variable
     * clients (no configured shift codes), so consumers MUST null-guard.
     */
    code: string | null;
    /** Shift display name; null when the client has no configured shift code. */
    name: string | null;
    /** Ready-to-render start time ("06:00 AM"); null for variable-shift clients. */
    start_time: string | null;
    /** Ready-to-render end time ("02:00 PM"); null for variable-shift clients. */
    end_time: string | null;
    raw_start_time?: string | null;
    raw_end_time?: string | null;
    crosses_midnight?: boolean;
    is_logged_today: boolean;
    running_hours_today?: number;
    end_meter_today?: number | null;
  }>;
  alerts: DashboardAlert[];
  analytics?: OperatorAnalyticsDTO;
}

// ---------------------------------------------------------------------------
// Union type for type-safe role resolution
// ---------------------------------------------------------------------------

export type RoleDashboardMap = {
  super_admin: SuperAdminDashboardDTO;
  admin: AdminDashboardDTO;
  manager: ManagerDashboardDTO;
  supervisor: SupervisorDashboardDTO;
  hr: HRDashboardDTO;
  operator: OperatorDashboardDTO;
};
