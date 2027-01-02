export type CanonicalUserRole = 
  | "super_admin"
  | "admin"
  | "manager"
  | "supervisor"
  | "hr"
  | "operator";

export type ExtendedUserRole = "sales" | "marketing";

export type UserRole = CanonicalUserRole | ExtendedUserRole;

export type PermissionScope = 
  | "ORGANIZATION"
  | "REGION"
  | "DEPARTMENT"
  | "WAREHOUSE"
  | "ASSIGNED"
  | "SELF";

export type UserStatus = "active" | "inactive" | "pending";
export type MachineStatus = "available" | "rented" | "active" | "inactive" | "on_rent" | "under_maintenance";
export type MachineHealthStatus = "active" | "under_maintenance" | "breakdown" | "spare";
export type OwnershipType = "company_owned" | "customer_owned" | "rental_fleet";
export type ComplaintStatus = "open" | "in_progress" | "pending_parts" | "resolved" | "closed";
export type ServiceStatus = "scheduled" | "in_progress" | "completed" | "overdue";
export type InventoryTransactionType = 
  | "OPENING_STOCK"
  | "PURCHASE" 
  | "PURCHASE_RECEIPT"
  | "STOCK_IN" 
  | "STOCK_OUT" 
  | "PART_ISSUE"
  | "PART_RETURN"
  | "SERVICE_ISSUE" 
  | "RETURN" 
  | "TRANSFER" 
  | "ADJUSTMENT" 
  | "DAMAGE"
  | "LOSS"
  | "REVERSAL";
export type StockTransferStatus = "pending" | "accepted" | "rejected" | "cancelled";
export type EmploymentType = "full_time" | "contract" | "part_time";
export type EmployeeStatus = "pending_onboarding" | "active" | "on_leave" | "notice_period" | "resigned" | "terminated" | "retired" | "inactive" | "archived";

export type AlertType = 
  | "today" 
  | "tomorrow" 
  | "overdue" 
  | "new_machine" 
  | "machine_updated" 
  | "machine_deleted" 
  | "excel_import" 
  | "system_error" 
  | "reminder_failed" 
  | "daily_summary" 
  | "engineer_summary" 
  | "weekly_report" 
  | "monthly_report";

export type NotificationStatus = "pending" | "sent" | "failed";
export type NotificationChannel = "whatsapp" | "sms" | "email" | "in_app";
export type ImportBatchStatus = "processing" | "completed" | "failed";

export interface Role {
  id: string;
  code: UserRole;
  name: string;
  description: string | null;
  created_at: string;
}

export interface Permission {
  id: string;
  code: string;
  module: string;
  description: string | null;
  created_at: string;
}

export interface User {
  id: string;
  employee_id?: string | null;
  full_name: string;
  phone: string | null;
  role: UserRole;
  status: UserStatus;
  branch_id?: string | null;
  location?: string | null;
  street?: string | null;
  address?: string | null;
  shift_time?: string | null;
  shift_code?: string | null;
  shift_start_time?: string | null;
  shift_end_time?: string | null;
  city?: string | null;
  district?: string | null;
  state?: string | null;
  state_id?: number | null;
  aadhaar_number?: string | null;
  license_number?: string | null;
  machine_category?: string | null;
  complete_profile?: boolean | "yes" | "no" | null;
  supervisor_id?: string | null;
  supervisor_ids?: string[] | null;
  supervisor?: {
    id: string;
    full_name: string;
    email?: string | null;
    phone?: string | null;
  } | null;
  supervisors?: Array<{
    id: string;
    full_name: string;
    email?: string | null;
    phone?: string | null;
  }>;
  working_location_id?: string | null;
  working_location?: {
    id: string;
    name: string;
    type?: string;
    city?: string | null;
    state?: string | null;
    address?: string | null;
  } | null;
  daily_rate?: number | null;
  ot_hourly_rate?: number | null;
  monthly_salary?: number | null;
  doj?: string | null;
  bank_account_number?: string | null;
  bank_ifsc_code?: string | null;
  total_pl_quota?: number | null;
  pl_used_as_on_date?: number | null;
  assigned_machines?: Array<{
    id: string;
    machine_id: string;
    machine_name: string;
    model?: string | null;
    status?: string | null;
  }> | null;
  email: string;
  created_at: string;
  updated_at: string;
}

export interface UserSupervisor {
  id: string;
  user_id: string;
  supervisor_id: string;
  created_at: string;
  user?: Pick<User, "id" | "full_name" | "role" | "phone" | "email"> | null;
  supervisor?: Pick<User, "id" | "full_name" | "role" | "phone" | "email"> | null;
}

export interface UserDocumentType {
  code: string;
  label: string;
  visibility: "private" | "public";
  allowed_mime_types: string[];
  max_size_bytes: number;
  requires_approval?: boolean;
  created_at: string;
}

export interface UserDocument {
  id: string;
  user_id: string;
  document_type_code: string;
  storage_path: string;
  thumb_path?: string | null;
  file_name?: string | null;
  mime_type: string;
  file_size_bytes: number;
  status: "pending" | "verified" | "rejected";
  verification_status?: "pending" | "verified" | "rejected";
  verified_by?: string | null;
  verified_at?: string | null;
  rejection_reason?: string | null;
  uploaded_by?: string | null;
  created_at: string;
  updated_at: string;
  signed_url?: string | null;
  document_type?: UserDocumentType | null;
}

export interface DocumentChangeRequest {
  id: string;
  user_id: string;
  document_type_code: string;
  staging_path: string;
  staging_thumb_path?: string | null;
  status: "pending" | "approved" | "rejected" | "cancelled";
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  rejection_reason?: string | null;
  created_at: string;
}

export interface OperatorPayroll {
  id: string;
  operator_id: string;
  payroll_month: string;
  daily_rate: number;
  ot_hourly_rate: number;
  work_days: number;
  normal_hours: number;
  ot_hours: number;
  regular_pay: number;
  ot_pay: number;
  total_pay: number;
  status: "draft" | "reviewed" | "approved" | "paid";
  paid_at?: string | null;
  approved_by?: string | null;
  notes?: string | null;
  created_at: string;
  updated_at: string;

  // Statement fields
  basic_salary?: number;
  earned_basic?: number;
  working_days?: number;
  attended_days?: number;
  ot_days?: number;
  pl_adjusted?: number;
  total_days?: number;
  attended_amount?: number;
  pl_amount?: number;
  night_travel_days?: number;
  night_travel_amount?: number;
  total_earned?: number;
  loan_deduction?: number;
  additional_balance_salary?: number;
  advance_deduction?: number;
  advance_balance?: number;
  other_deductions?: number;
  pl_used_as_on_date?: number;
  ot_amount?: number;
  gross_pay?: number;
  net_pay?: number;
  paid_reach?: number;
  paid_ss?: number;
  paid_quess?: number;
  balance_pay?: number;
  total_pl_quota?: number;
  pl_balance?: number;
  bank_account_number?: string | null;
  bank_ifsc_code?: string | null;

  // Operator profile dynamically joined from public.users (not duplicated in table)
  operator?: Pick<User, "id" | "full_name" | "phone" | "city" | "state">;
}

export interface HRPayrollOperator {
  id?: string;
  sl_no?: number;
  operator_id: string;
  full_name: string;
  phone: string | null;
  city: string | null;
  state: string | null;
  doj?: string | null;
  daily_rate: number;
  ot_hourly_rate: number;
  work_days: number;
  normal_hours: number;
  ot_hours: number;
  regular_pay: number;
  ot_pay: number;
  total_pay: number;
  status?: "draft" | "reviewed" | "approved" | "paid";
  paid_at?: string | null;
  notes?: string | null;

  // Full Industrial Salary Statement Fields (Excel Reference Parity)
  basic_salary: number;
  earned_basic: number;
  working_days: number;
  attended_days: number;
  ot_days: number;
  pl_adjusted: number;
  total_days: number;
  attended_amount: number;
  pl_amount: number;
  night_travel_days: number;
  night_travel_amount: number;
  total_earned: number;
  loan_deduction: number;
  additional_balance_salary: number;
  advance_deduction: number;
  advance_balance: number;
  other_deductions: number;
  pl_used_as_on_date: number;
  ot_amount: number;
  gross_pay: number;
  net_pay: number;
  paid_reach: number;
  paid_ss: number;
  paid_quess: number;
  balance_pay: number;
  total_pl_quota: number;
  pl_balance: number;
  bank_account_number?: string | null;
  bank_ifsc_code?: string | null;
}

export interface HRPayrollSummary {
  payrollMonth: string;
  regularPeriod: string;
  otPeriod: string;
  operators: HRPayrollOperator[];
}

export interface WorkingLocation {
  id: string;
  name: string;
  type: "yard" | "workshop" | "office" | "warehouse" | "site" | string;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  pincode?: string | null;
  status: "active" | "inactive";
  created_at: string;
  updated_at: string;
}

export interface ProfileChangeRequest {
  id: string;
  user_id: string;
  requester_role: UserRole;
  current_data: Partial<User>;
  requested_data: Partial<User>;
  target_approver_role: string;
  status: "pending" | "approved" | "rejected" | "cancelled";
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  rejection_reason?: string | null;
  created_at: string;
  updated_at: string;
  user?: Pick<User, "id" | "full_name" | "email" | "role" | "phone"> | null;
}

export type AccountDeletionSource = "web" | "mobile" | "public_web";
export type AccountDeletionStatus = "pending" | "approved" | "rejected" | "cancelled";

export interface AccountDeletionRequest {
  id: string;
  user_id?: string | null;
  email: string;
  full_name?: string | null;
  phone?: string | null;
  role?: string | null;
  reason?: string | null;
  source: AccountDeletionSource;
  status: AccountDeletionStatus;
  admin_notes?: string | null;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  created_at: string;
  updated_at: string;
  user?: Pick<User, "id" | "full_name" | "email" | "role" | "phone"> | null;
}

export interface Employee {
  id: string;
  employee_code: string;
  full_name: string;
  phone: string | null;
  email: string | null;
  designation: string;
  department: string | null;
  branch_id?: string | null;
  user_id: string | null;
  joining_date: string;
  employment_type: EmploymentType;
  reporting_manager_id: string | null;
  salary: number | null;
  bank_name: string | null;
  account_number: string | null;
  ifsc_code: string | null;
  status: EmployeeStatus;
  created_at: string;
  updated_at: string;
  user?: Pick<User, "id" | "email" | "role"> | null;
  reporting_manager?: Pick<Employee, "id" | "full_name" | "employee_code"> | null;
}

export interface Department {
  id: string;
  code: string;
  name: string;
  description: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  employee_count?: number;
}

export interface Designation {
  id: string;
  code: string;
  title: string;
  department_code: string | null;
  description: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  employee_count?: number;
}

export interface EmployeeSalaryHistory {
  id: string;
  employee_id: string;
  salary: number;
  fixed_component: number;
  variable_component: number;
  ctc: number | null;
  effective_date: string;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  creator?: Pick<User, "id" | "email" | "full_name"> | null;
}

export interface EmployeeDocument {
  id: string;
  employee_id: string;
  document_type: "joining" | "identity" | "qualification" | "employment" | "offer_letter" | "appointment_letter" | "resignation" | "experience" | "other";
  file_name: string;
  file_url: string;
  file_size_bytes: number | null;
  uploaded_by: string | null;
  created_at: string;
}

export interface UserAccountRequest {
  id: string;
  employee_id: string;
  requested_by: string;
  request_type: "create_account" | "deactivate_account" | "role_change";
  requested_role: UserRole;
  target_branch_id: string | null;
  status: "pending" | "approved" | "rejected" | "completed";
  admin_notes: string | null;
  created_at: string;
  updated_at: string;
  employee?: Pick<Employee, "id" | "employee_code" | "full_name" | "email"> | null;
  requester?: Pick<User, "id" | "full_name" | "email"> | null;
}

export interface Manufacturer {
  id: string;
  name: string;
  country: string | null;
  created_at: string;
}

export interface MachineModel {
  id: string;
  manufacturer_id: string;
  model_name: string;
  category_id: string | null;
  specs: Record<string, unknown> | null;
  created_at: string;
  manufacturer?: Manufacturer | null;
}

export interface MachineCategory {
  id: string;
  name: string;
  description: string | null;
  created_at: string;
  updated_at: string;
}

export interface Machine {
  id: string;
  machine_id: string;
  model: string | null;
  serial_number: string | null;
  year_of_mfg: string | null;
  manufacturer: string | null;
  current_supervisor_id: string | null;
  supervisor_ids?: string[] | null;
  hour_meter: number;
  current_operator_id: string | null;
  operator_ids?: string[] | null;
  client_id?: string | null;
  site_id?: string | null;
  health_status: MachineHealthStatus;
  status: MachineStatus;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  current_operator?: Pick<User, "id" | "full_name" | "phone" | "email" | "shift_time"> | null;
  current_supervisor?: Pick<User, "id" | "full_name" | "phone" | "email" | "shift_time"> | null;
  supervisors?: Array<Pick<User, "id" | "full_name" | "phone" | "email" | "shift_time">> | null;
  operators?: Array<Pick<User, "id" | "full_name" | "phone" | "email" | "shift_time">> | null;
  active_assignments?: OperatorMachineAssignment[] | null;
  client?: Pick<
    CRMClient,
    | "id"
    | "code"
    | "company_name"
    | "city"
    | "district"
    | "state"
    | "pincode"
    | "phone"
    | "contact_person"
    | "street"
    | "address"
    | "gstin"
    | "pan_number"
    | "is_billing_address_different"
    | "billing_address"
    | "billing_city"
    | "billing_district"
    | "billing_state"
    | "billing_pincode"
    | "status"
  > | CRMClient | null;

  // Backward-compatibility optional fields for transition
  machine_code?: string;
  machine_name?: string;
  customer_name?: string;
  customer_mobile?: string;
  customer_email?: string | null;
  customer_address?: string | null;
  city?: string;
  state?: string;
  branch_id?: string | null;
  engineer_id?: string | null;
}

export interface MachineWithEngineer extends Machine {
  engineer?: Pick<User, "id" | "full_name" | "phone" | "email"> | null;
  category?: MachineCategory | null;
}

export interface OperatorMachineAssignment {
  id: string;
  machine_id: string;
  operator_id: string;
  shift_start_time: string;
  shift_end_time: string;
  shift_code?: string | null;
  crosses_midnight: boolean;
  is_active: boolean;
  valid_from?: string;
  valid_to?: string | null;
  assigned_by: string;
  assigned_at: string;
  ended_at: string | null;
  ended_by: string | null;
  end_reason: "reassigned" | "removed" | "shift_changed" | "migrated" | null;
  created_at: string;
  updated_at: string;
  operator?: Pick<User, "id" | "full_name" | "phone" | "email" | "shift_time" | "shift_code"> | null;
  assigner?: Pick<User, "id" | "full_name"> | null;
  machine?: Pick<Machine, "id" | "machine_id" | "model" | "serial_number"> | null;
}

export interface MachineOperatorAssignmentPayload {
  operatorId: string;
  shiftCode?: string | null;
  shiftStartTime?: string | null;
  shiftEndTime?: string | null;
  notes?: string | null;
}

export interface ActiveOperatorOtherAssignment {
  id?: string;
  operatorId: string;
  operatorName: string;
  machineId: string;
  machineCode: string;
  clientId?: string | null;
  clientName?: string | null;
  shiftCode?: string | null;
  shiftName?: string | null;
  clientShiftType?: "fixed" | "variable";
  shiftStartTime: string;
  shiftEndTime: string;
}

export interface MachineAssignment {
  id: string;
  machine_id: string;
  operator_id: string;
  assigned_by: string | null;
  assigned_at: string;
  unassigned_at: string | null;
  status: "active" | "ended";
  notes: string | null;
  created_at: string;
  operator?: Pick<User, "id" | "full_name" | "phone" | "email"> | null;
  assigner?: Pick<User, "id" | "full_name"> | null;
  machine?: Pick<Machine, "id" | "machine_code" | "machine_name" | "model" | "serial_number"> | null;
}

export interface MachineHourLog {
  id: string;
  machine_id: string;
  operator_id: string;
  assignment_id?: string | null;
  supervisor_id?: string | null;
  client_id?: string | null;
  site_id?: string | null;
  log_date: string;
  end_date?: string | null;
  start_datetime?: string | null;
  end_datetime?: string | null;
  start_meter: number;
  end_meter: number;
  running_hours: number;
  location: string | null;
  remarks: string | null;
  shift?: "shift_1" | "shift_2" | "shift_3" | "custom" | string | null;
  shift_code?: string | null;
  shift_scheduled_minutes?: number | null;
  machine_condition?: "good" | "fair" | "needs_attention" | "breakdown" | string | null;
  start_time?: string | null;
  end_time?: string | null;
  overtime_hours?: number | null;
  normal_working_hours?: number | null;
  is_breakdown?: boolean | null;
  breakdown_start_time?: string | null;
  breakdown_end_time?: string | null;
  breakdown_duration?: string | null;
  breakdown_hours?: number | null;
  /** Integer minutes of breakdown for this log. Derived from breakdown_hours * 60. */
  breakdown_minutes?: number | null;
  /**
   * Minutes of breakdown_minutes covered by the client monthly maintenance allowance.
   * Auto-computed by the recompute_maintenance database trigger — never set by callers.
   * net_breakdown_minutes = breakdown_minutes - maintenance_minutes.
   */
  maintenance_minutes?: number;
  idempotency_key?: string | null;
  conflict_flag?: boolean | null;
  conflict_reason?: string | null;
  conflict_status?: "pending" | "acknowledged" | "adjusted" | null;
  conflict_resolved_by?: string | null;
  conflict_resolved_at?: string | null;
  conflict_resolution_notes?: string | null;
  entered_by?: string | null;
  entry_source?: "operator" | "supervisor" | "manager" | "admin" | "super_admin" | string | null;
  is_standby?: boolean;
  standby_reason?: "weather_heavy_rain" | "client_site_stoppage" | "client_no_material" | "client_requested_standby" | null;
  standby_minutes?: number;
  ot_basis?: "stored" | "daily";
  replaces_log_id?: string | null;
  effective_shift_label?: string;
  review_status?: "unflagged" | "flagged" | "approved" | "rejected";
  review_reasons?: string[];
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  review_notes?: string | null;
  is_payable?: boolean;
  created_at: string;
  operator?: Pick<User, "id" | "full_name" | "phone" | "email"> | null;
  supervisor?: Pick<User, "id" | "full_name" | "phone" | "email"> | null;
  machine?: Pick<Machine, "id" | "machine_code" | "machine_name" | "model" | "serial_number"> | null;
  client?: CRMClient | null;
}

export interface ClientShiftCode {
  id: string;
  client_id: string;
  code: string;
  name?: string | null;
  start_time: string;
  end_time: string;
  raw_start_time?: string;
  raw_end_time?: string;
  crosses_midnight: boolean;
  scheduled_minutes: number;
  normal_minutes: number;
  default_ot_minutes?: number;
  display_order: number;
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface OperatorLastLogSummary {
  id: string;
  log_date: string;
  start_meter: number;
  end_meter: number;
  start_time?: string | null;
  end_time?: string | null;
  running_hours: number;
  normal_working_hours?: number;
  overtime_hours: number;
  shift?: string | null;
  shift_code?: string | null;
  is_breakdown: boolean;
  breakdown_duration?: string | null;
  is_standby?: boolean;
  standby_reason?: string | null;
  end_date?: string | null;
  start_datetime?: string | null;
  end_datetime?: string | null;
  remarks?: string | null;
  operator_id?: string | null;
  operator_name?: string | null;
  entered_by?: string | null;
  entered_by_name?: string | null;
  entry_source?: string | null;
}

export interface MachineHmrNextLogSummary {
  id: string;
  log_date: string;
  end_date?: string | null;
  start_time?: string | null;
  end_time?: string | null;
  start_datetime?: string | null;
  end_datetime?: string | null;
  start_meter: number;
  end_meter: number;
  shift?: string | null;
  shift_code?: string | null;
  is_breakdown?: boolean;
  is_standby?: boolean;
  operator_id?: string | null;
  operator_name?: string | null;
}

export interface MachineHmrLatestLogSummary {
  id: string;
  log_date: string;
  end_time?: string | null;
  start_meter: number;
  end_meter: number;
  shift_code?: string | null;
  operator_name?: string | null;
}

export interface MachineHmrBounds {
  success: boolean;
  machine_id: string;
  machine_code?: string | null;
  machine_hour_meter: number;
  client_id?: string | null;
  client_shift_type?: "fixed" | "variable" | null;
  target_date: string;
  effective_start_datetime?: string | null;
  has_future_logs_only: boolean;
  has_legacy_chain_inversion: boolean;
  has_standby_on_date: boolean;
  recommended_start_meter: number | null;
  min_start_meter: number | null;
  max_end_meter: number | null;
  prev_log: OperatorLastLogSummary | null;
  next_log: MachineHmrNextLogSummary | null;
  latest_log: MachineHmrLatestLogSummary | null;
  day_logs: OperatorLastLogSummary[];
}

export interface ClientOperatorAssignmentSummary {
  id: string;
  client_id: string;
  shift_code?: string | null;
  shift_start?: string | null;
  shift_end?: string | null;
  raw_shift_start?: string | null;
  raw_shift_end?: string | null;
}

export interface OperatorEntryContext {
  assignment_id?: string | null;
  client_assignment_id?: string | null;
  client_assignment?: ClientOperatorAssignmentSummary | null;
  operator: {
    id: string;
    name: string;
    role: string;
    shift_code?: string | null;
    shift_name?: string | null;
    shift_start: string | null;
    shift_end: string | null;
    raw_shift_start: string | null;
    raw_shift_end: string | null;
  } | null;
  machine: {
    id: string;
    machine_id: string;
    model?: string | null;
    serial_number?: string | null;
    client_id?: string | null;
    site_id?: string | null;
    hour_meter?: number | null;
    status?: string | null;
  } | null;
  assigned_machine?: {
    id: string;
    machine_id: string;
    model?: string | null;
    serial_number?: string | null;
    hour_meter?: number;
  } | null;
  client: {
    id: string;
    company_name: string;
    site: string;
    shift_type?: "fixed" | "variable";
    machine_type?: "fixed" | "variable";
  } | null;
  client_shift_type?: "fixed" | "variable";
  client_machine_type?: "fixed" | "variable";
  site_machines?: Array<{
    id: string;
    machine_id: string;
    model?: string | null;
    serial_number?: string | null;
    hour_meter?: number;
    status?: string | null;
    client_id?: string | null;
    site_id?: string | null;
    client_name?: string | null;
    client_shift_type?: "fixed" | "variable" | null;
    client_machine_type?: "fixed" | "variable" | null;
    site_name?: string | null;
    site_city?: string | null;
  }>;
  last_hmr: number;
  last_log?: OperatorLastLogSummary | null;
  hmr_bounds?: MachineHmrBounds | null;
  shift_codes?: ClientShiftCode[];
  assigned_shift_code?: string | null;
  assigned_shift_codes?: string[];
  assigned_shifts?: Array<{
    assignment_id: string;
    machine_id: string;
    machine_code: string;
    client_shift_type?: "fixed" | "variable" | null;
    client_machine_type?: "fixed" | "variable" | null;
    shift_code: string | null;
    shift_start: string | null;
    shift_end: string | null;
    raw_shift_start: string | null;
    raw_shift_end: string | null;
  }>;
  assigned_machines?: Array<{
    id: string;
    machine_id: string;
    model?: string | null;
    serial_number?: string | null;
    client_id?: string | null;
    client_shift_type?: "fixed" | "variable" | null;
    client_machine_type?: "fixed" | "variable" | null;
  }>;
  today_logged_shift_codes?: string[];
  today_logs?: Array<{
    id?: string;
    shift_code: string | null;
    start_meter: number;
    end_meter: number;
    running_hours: number;
    start_time: string;
    end_time: string;
    is_breakdown?: boolean;
    is_standby?: boolean;
    standby_reason?: string | null;
  }>;
  has_standby_today?: boolean;
}

export interface MachineLogReview {
  id: string;
  log_id: string;
  status: "flagged" | "approved" | "rejected";
  flagged_reasons: string[];
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  review_notes?: string | null;
  created_at: string;
  updated_at: string;
}

export type FlaggedMachineLogReviewStatus = "flagged" | "approved" | "rejected";

export interface FlaggedMachineLogNeighborSummary {
  id: string;
  log_date: string;
  shift_code: string | null;
  end_meter?: number | null;
  start_meter?: number | null;
}

export interface FlaggedMachineLogReviewItem {
  review_id: string;
  log_id: string;
  status: FlaggedMachineLogReviewStatus;
  flagged_reasons: string[];
  review_notes: string | null;
  reviewed_by: string | null;
  reviewed_by_name: string | null;
  reviewed_at: string | null;
  flagged_at: string;
  machine_id: string;
  machine_code: string;
  machine_model: string | null;
  machine_serial_number: string | null;
  client_id: string | null;
  client_name: string;
  client_shift_type: "fixed" | "variable";
  operator_id: string;
  operator_name: string;
  operator_employee_id: string | null;
  log_date: string;
  end_date: string | null;
  start_time: string | null;
  end_time: string | null;
  shift: string | null;
  shift_code: string | null;
  start_meter: number | null;
  end_meter: number | null;
  running_hours: number;
  overtime_hours: number;
  is_breakdown: boolean;
  breakdown_minutes: number;
  is_standby: boolean;
  standby_reason: string | null;
  entered_by_name: string | null;
  entry_source: string | null;
  prev_log: FlaggedMachineLogNeighborSummary | null;
  next_log: FlaggedMachineLogNeighborSummary | null;
  prev_gap_hours: number | null;
  next_gap_hours: number | null;
}

export interface FlaggedMachineLogReviewsCounts {
  flagged: number;
  approved: number;
  rejected: number;
  all: number;
}

export interface FlaggedMachineLogReviewsResponse {
  counts: FlaggedMachineLogReviewsCounts;
  rows: FlaggedMachineLogReviewItem[];
}

export interface TodayShiftMonitorRow {
  operator_id: string | null;
  operator_name: string | null;
  operator_phone?: string | null;
  operator_employee_id?: string | null;
  machine_id: string;
  machine_code: string;
  machine_serial_number?: string | null;
  machine_model?: string | null;
  client_id?: string | null;
  client_code?: string | null;
  client_name: string;
  client_city?: string | null;
  client_shift_type?: "fixed" | "variable" | null;
  client_machine_type?: "fixed" | "variable" | null;
  site_name?: string | null;
  current_meter?: number | null;
  shift_code: string | null;
  shift_name?: string | null;
  shift_start: string | null;
  shift_end: string | null;
  status: "entered" | "pending" | "unassigned";
  log_id: string | null;
  hour_log_id?: string | null;
  entered_by: string | null;
  entered_by_name: string | null;
  entry_source: string | null;
  log_date: string | null;
  start_meter: number | null;
  end_meter: number | null;
  running_hours: number | null;
  remarks: string | null;
  machine_status?: string | null;
  machine_health_status?: "active" | "under_maintenance" | "breakdown" | "spare" | string | null;
  is_standby?: boolean | null;
  standby_reason?: string | null;
  standby_minutes?: number | null;
  is_flagged_for_review?: boolean | null;
  review_status?: "flagged" | "pending" | "approved" | "rejected" | null;
  review_reasons?: string[] | null;
  review_notes?: string | null;
}

export interface ShiftTaskRow {
  assignment_id: string;
  operator_id: string;
  operator_name: string | null;
  operator_employee_id: string | null;
  machine_id: string;
  machine_code: string;
  serial_number: string | null;
  model: string | null;
  client_id: string | null;
  client_name: string | null;
  site_id: string | null;
  site_name: string | null;
  current_meter: number | null;
  machine_status: string | null;
  machine_health_status: string | null;
  shift_code: string;
  shift_start_time: string | null;
  shift_end_time: string | null;
  work_date: string;
  log_id: string | null;
  start_meter: number | null;
  end_meter: number | null;
  running_hours: number | null;
  is_breakdown: boolean | null;
  remarks: string | null;
  log_created_at: string | null;
  status: "pending" | "entered";
}

export interface ShiftTasksResponse {
  page: number;
  pageSize: number;
  totalCount: number;
  hasMore: boolean;
  fromDate: string;
  toDate: string;
  rows: ShiftTaskRow[];
}

export interface MachineComplaint {
  id: string;
  complaint_no: string;
  machine_id: string;
  supervisor_id: string | null;
  engineer_id: string | null;
  complaint_date: string;
  end_date: string | null;
  location: string | null;
  state_name: string | null;
  city: string | null;
  hour_meter: number;
  required_part: string | null;
  part_quantity: number;
  complaint: string;
  work_done: string | null;
  pending_work: string | null;
  images: string[];
  pdf_report_url: string | null;
  checklist_data: Record<string, unknown> | null;
  status: ComplaintStatus;
  created_at: string;
  updated_at: string;
}

export interface ComplaintWithDetails extends MachineComplaint {
  machine?: Pick<Machine, "id" | "machine_code" | "machine_name" | "model" | "serial_number" | "city" | "state" | "branch_id">;
  supervisor?: Pick<User, "id" | "full_name" | "phone" | "email"> | null;
  engineer?: Pick<User, "id" | "full_name" | "phone" | "email"> | null;
}

export interface ServiceRecord {
  id: string;
  machine_id: string;
  engineer_id: string | null;
  supervisor_id: string | null;
  service_date: string;
  service_category: string | null;
  service_status: ServiceStatus;
  service_due_date: string | null;
  service_completion_date: string | null;
  hour_meter: number;
  location: string | null;
  pdf_report_url: string | null;
  notes: string | null;
  photo_urls: string[] | null;
  next_service_due_date: string | null;
  created_at: string;
}

export interface ServiceRecordWithDetails extends ServiceRecord {
  machine?: Pick<Machine, "id" | "machine_code" | "machine_name" | "model" | "serial_number" | "customer_name" | "city" | "state">;
  engineer?: Pick<User, "id" | "full_name" | "phone" | "email"> | null;
  supervisor?: Pick<User, "id" | "full_name" | "phone" | "email"> | null;
}

export interface InventoryProduct {
  id: string;
  part_number: string;
  name: string;
  description?: string | null;
  category: string | null;
  subcategory?: string | null;
  manufacturer?: string | null;
  brand?: string | null;
  oem_part_number?: string | null;
  alternate_part_number?: string | null;
  barcode?: string | null;
  unit: string;
  min_stock_level: number;
  reorder_level?: number;
  reorder_quantity?: number;
  max_stock_level?: number;
  reserved_quantity?: number;
  unit_cost: number;
  last_purchase_price?: number;
  average_purchase_price?: number;
  default_branch_id?: string | null;
  warehouse_zone?: string;
  rack_number?: string;
  shelf_number?: string;
  bin_number?: string;
  storage_location?: string | null;
  compatible_machines?: string | null;
  compatible_models?: string | null;
  part_type?: "spare" | "consumable" | "tool" | "assembly" | "lubricant";
  criticality?: "normal" | "high" | "critical";
  status?: "active" | "inactive" | "discontinued";
  notes?: string | null;
  created_at: string;
  updated_at?: string;
  current_stock?: number;
  available_stock?: number;
}

export interface StorageLocation {
  id: string;
  branch_id: string;
  store_name: string;
  zone: string;
  rack: string;
  shelf: string;
  bin: string;
  capacity: number;
  notes?: string | null;
  created_at: string;
}

export interface PurchaseRequestItem {
  id: string;
  request_id: string;
  product_id: string;
  current_stock: number;
  min_stock: number;
  requested_quantity: number;
  approved_quantity?: number | null;
  unit: string;
  estimated_unit_cost: number;
  remarks?: string | null;
  created_at: string;
  product?: InventoryProduct | null;
}

export interface PurchaseRequest {
  id: string;
  request_no: string;
  branch_id: string;
  requested_by: string;
  sent_to_manager_id: string;
  priority: "normal" | "high" | "urgent";
  reason: string;
  status: "draft" | "submitted" | "pending_approval" | "approved" | "partially_approved" | "rejected" | "converted_to_po" | "cancelled";
  manager_remarks?: string | null;
  approved_by?: string | null;
  approved_at?: string | null;
  created_at: string;
  updated_at: string;
  requester?: Pick<User, "id" | "full_name" | "email" | "role"> | null;
  target_manager?: Pick<User, "id" | "full_name" | "email" | "role"> | null;
  approver?: Pick<User, "id" | "full_name" | "email" | "role"> | null;
  items?: PurchaseRequestItem[];
}

export interface PurchaseOrderItem {
  id: string;
  po_id: string;
  product_id?: string | null;
  part_number: string;
  product_description: string;
  quantity: number;
  unit: string;
  unit_price: number;
  discount_percent: number;
  gst_percent: number;
  gst_amount: number;
  total_amount: number;
  created_at: string;
  product?: InventoryProduct | null;
}

export interface GoodsReceiptItem {
  id: string;
  grn_id: string;
  product_id: string;
  quantity_ordered: number;
  quantity_received: number;
  unit_price: number;
  tax_amount: number;
  total_amount: number;
  rack: string;
  shelf: string;
  bin: string;
  batch_number?: string | null;
  serial_number?: string | null;
  created_at: string;
  product?: InventoryProduct | null;
}

export interface GoodsReceipt {
  id: string;
  grn_number: string;
  po_id?: string | null;
  supplier_id?: string | null;
  supplier_name: string;
  supplier_gstin?: string | null;
  bill_number: string;
  bill_date: string;
  delivery_date: string;
  transport_details?: string | null;
  bill_document_url?: string | null;
  branch_id: string;
  received_by: string;
  remarks?: string | null;
  created_at: string;
  receiver?: Pick<User, "id" | "full_name" | "email"> | null;
  items?: GoodsReceiptItem[];
  po?: PurchaseOrder | null;
}

export interface PartIssueItem {
  id: string;
  issue_id: string;
  product_id: string;
  quantity_issued: number;
  quantity_returned: number;
  unit: string;
  machine_code?: string | null;
  is_returnable: boolean;
  created_at: string;
  product?: InventoryProduct | null;
}

export interface PartIssue {
  id: string;
  issue_number: string;
  challan_number: string;
  branch_id: string;
  machine_id?: string | null;
  complaint_id?: string | null;
  service_record_id?: string | null;
  issued_by: string;
  issued_to_user_id?: string | null;
  issued_to_name: string;
  issue_date: string;
  is_returnable: boolean;
  expected_return_date?: string | null;
  status: "issued" | "partially_returned" | "fully_returned" | "cancelled";
  remarks?: string | null;
  created_at: string;
  updated_at: string;
  machine?: Pick<Machine, "id" | "machine_code" | "machine_name"> | null;
  issuer?: Pick<User, "id" | "full_name"> | null;
  recipient?: Pick<User, "id" | "full_name"> | null;
  items?: PartIssueItem[];
}

export interface PartReturnItem {
  id: string;
  return_id: string;
  product_id: string;
  quantity_returned: number;
  condition: "good" | "damaged" | "scrap";
  remarks?: string | null;
  created_at: string;
  product?: InventoryProduct | null;
}

export interface PartReturn {
  id: string;
  return_number: string;
  issue_id: string;
  returned_by_name: string;
  received_by: string;
  return_date: string;
  remarks?: string | null;
  created_at: string;
  receiver?: Pick<User, "id" | "full_name"> | null;
  issue?: PartIssue | null;
  items?: PartReturnItem[];
}

export interface DeliveryChallanItem {
  id: string;
  challan_id: string;
  product_id?: string | null;
  part_number: string;
  description: string;
  quantity: number;
  unit: string;
  machine_number?: string | null;
  issue_to?: string | null;
  returnable_status: string;
  created_at: string;
  product?: InventoryProduct | null;
}

export interface InventoryStock {
  id: string;
  product_id: string;
  branch_id: string;
  quantity: number;
  updated_at: string;
  product?: InventoryProduct | null;
}

export interface InventoryTransaction {
  id: string;
  transaction_no: string;
  product_id: string;
  branch_id: string;
  type: InventoryTransactionType;
  quantity: number;
  reference_id: string | null;
  user_id: string | null;
  remarks: string | null;
  created_at: string;
  product?: InventoryProduct | null;
  user?: Pick<User, "id" | "full_name" | "email"> | null;
}

export interface StockTransfer {
  id: string;
  transfer_no: string;
  from_branch_id: string;
  to_branch_id: string;
  product_id: string;
  quantity: number;
  status: StockTransferStatus;
  requested_by: string | null;
  accepted_by: string | null;
  remarks: string | null;
  created_at: string;
  updated_at: string;
  product?: InventoryProduct | null;
  requester?: Pick<User, "id" | "full_name"> | null;
  accepter?: Pick<User, "id" | "full_name"> | null;
}

export interface Notification {
  id: string;
  machine_id: string | null;
  recipient_id: string | null;
  alert_type: AlertType;
  alert_date: string;
  channel: NotificationChannel;
  status: NotificationStatus;
  whatsapp_message_id: string | null;
  email_message_id: string | null;
  payload: Record<string, unknown> | null;
  provider_response: Record<string, unknown> | null;
  retry_count: number;
  error_message: string | null;
  sent_at: string | null;
  created_at: string;
}

export interface NotificationWithDetails extends Notification {
  machine?: Pick<Machine, "id" | "machine_code" | "machine_name" | "customer_name" | "customer_mobile"> | null;
  recipient?: Pick<User, "id" | "full_name" | "phone" | "email" | "role"> | null;
}

export interface ImportBatch {
  id: string;
  uploaded_by: string | null;
  filename: string;
  total_rows: number;
  success_count: number;
  failed_count: number;
  status: ImportBatchStatus;
  created_at: string;
}

export interface ImportError {
  id: string;
  batch_id: string;
  row_number: number;
  error_message: string;
  raw_data: Record<string, unknown>;
}

export interface AuditMachineInfo {
  id: string;
  machine_id: string | null;
  machine_name: string | null;
  model: string | null;
  serial_number: string | null;
  manufacturer: string | null;
}

export interface AuditClientInfo {
  id: string;
  company_name: string | null;
  client_id: string | null;
}

export interface AuditSiteInfo {
  id: string;
  site_name: string | null;
  city: string | null;
}

export interface AuditResolvedUserInfo {
  id: string;
  full_name: string | null;
  role: string | null;
}

export interface AuditLog {
  id: string;
  user_id: string | null;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  category?: string | null;
  severity?: string | null;
  metadata: Record<string, unknown> | null;
  details?: Record<string, unknown> | null;
  before_state?: Record<string, unknown> | null;
  after_state?: Record<string, unknown> | null;
  actor_name?: string | null;
  actor_role?: string | null;
  entity_name?: string | null;
  ip_address?: string | null;
  created_at: string;
  /** Enriched read-time display references (never persisted to audit_logs) */
  machine_info?: AuditMachineInfo | null;
  client_info?: AuditClientInfo | null;
  site_info?: AuditSiteInfo | null;
  resolved_names?: Record<string, string> | null;
}

export interface AuditLogWithUser extends AuditLog {
  user?: Pick<User, "id" | "full_name" | "email" | "role"> | null;
}

export interface SystemSettings {
  id: string;
  whatsapp_phone_number_id: string | null;
  whatsapp_access_token_ref: string | null;
  gmail_sender_email: string | null;
  gmail_app_password_ref: string | null;
  email_from_name: string | null;
  daily_run_time: string;
  default_service_interval_days: number;
  updated_at: string;
}

/**
 * @deprecated Legacy service-machine KPI summary. Use role-specific DTOs from `./dashboard` instead.
 */
export interface DashboardSummary {
  total_machines: number;
  active_machines: number;
  today_due: number;
  tomorrow_due: number;
  overdue: number;
  completed_today: number;
  notifications_sent_today: number;
  notifications_failed_today: number;
  total_branches?: number;
  open_complaints?: number;
  active_operators?: number;
}

/**
 * @deprecated Legacy monthly service data.
 */
export interface MonthlyServiceData {
  month: string;
  count: number;
}

/**
 * @deprecated Legacy store manager metrics.
 */
export interface StoreManagerDashboardMetrics {
  totalParts: number;
  totalStockQty: number;
  totalStockValue: number;
  inStockCount: number;
  lowStockCount: number;
  outOfStockCount: number;
  pendingPartRequests: number;
  pendingPurchaseRequests: number;
  pendingPurchaseOrders: number;
  incomingShipments: number;
  partsIssuedToday: number;
  partsReceivedToday: number;
  partsReturnedToday: number;
  overdueReturnablePartsCount: number;
}

export interface CRMClient {
  id: string;
  client_id: string;
  code: string;
  company_name: string;
  contact_person: string | null;
  phone: string | null;
  gstin?: string | null;
  pan_number?: string | null;
  street: string;
  /** Dynamically formatted full address: street + city + district + state + pincode */
  address?: string;
  city: string;
  district?: string | null;
  state: string;
  pincode?: string | null;
  is_billing_address_different?: boolean;
  billing_address?: string | null;
  billing_city?: string | null;
  billing_district?: string | null;
  billing_state?: string | null;
  billing_pincode?: string | null;
  branch_id?: string | null;
  machine_count?: number;
  open_complaints?: number;
  /**
   * Monthly maintenance allowance in minutes per machine.
   * 0 = no allowance. Resets on 1st of each month.
   * Breakdowns up to this total per machine per month are classified as Maintenance.
   */
  maintenance_allowance_minutes?: number;
  shift_type?: "fixed" | "variable";
  machine_type?: "fixed" | "variable";
  status: "active" | "inactive";
  deleted_at?: string | null;
  created_at: string;
  /** Operational sites associated with this client */
  client_sites?: ClientSite[];
  /** Count of operational sites for this client */
  site_count?: number;
  /** Primary supervisor assigned at the client account level */
  supervisor_id?: string | null;
  /** All supervisors assigned at the client account level */
  supervisor_ids?: string[] | null;
  /** Hydrated supervisors associated with this client */
  supervisors?: ClientSupervisor[];
  /** @deprecated Backward compatibility alias mapped from company_name */
  client_name?: string;
  /** @deprecated Backward compatibility optional alias */
  email?: string | null;
  /** @deprecated Backward compatibility optional alias */
  notes?: string | null;
}


export interface ClientSite {
  id: string;
  client_id: string;
  site_no: number;
  code: string;
  site_code: string;
  legacy_code?: string | null;
  site_name: string;
  street: string;
  city: string;
  district: string;
  state_id: number;
  state_name?: string;
  pincode: string;
  address_full?: string;
  address_key?: string;
  is_default: boolean;
  status: 'active' | 'inactive';
  deleted_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ClientSiteDropdownItem {
  id: string;
  code: string;
  site_code: string;
  site_name: string;
  city: string;
  address_full?: string;
  is_default: boolean;
  site_no: number;
}

export interface ClientWithSitesResponse {
  client: CRMClient;
  sites: ClientSite[];
  counts: {
    total_sites: number;
    active_sites: number;
    assigned_machines: number;
    total_logs: number;
  };
}

export interface ClientSupervisor {
  id: string;
  client_id: string;
  supervisor_id: string;
  assigned_by?: string | null;
  assigned_at: string;
  created_at: string;
  supervisor?: {
    id: string;
    full_name: string;
    email?: string | null;
    phone?: string | null;
    status: string;
  };
}

export interface Vendor {
  id: string;
  vendor_name: string;
  code: string;
  contact_person: string | null;
  email: string | null;
  phone: string | null;
  category: string | null;
  city: string;
  rating: number;
  status: "active" | "inactive";
  created_at: string;
}

export interface OverdueTrendData {
  date: string;
  count: number;
}

export interface PurchaseOrder {
  id: string;
  po_number: string;
  request_id?: string | null;
  vendor_id: string;
  vendor_name: string;
  vendor_gstin?: string | null;
  contact_person?: string | null;
  contact_phone?: string | null;
  billing_address?: string | null;
  shipping_address?: string | null;
  amount: number;
  subtotal?: number;
  tax_amount?: number;
  grand_total?: number;
  payment_terms?: string | null;
  delivery_terms?: string | null;
  status: "draft" | "pending_approval" | "approved" | "rejected" | "sent" | "received" | "closed";
  due_date: string | null;
  requested_by: string | null;
  branch_id: string | null;
  created_at: string;
}

export interface DeliveryChallan {
  id: string;
  challan_number: string;
  client_name: string;
  destination: string;
  status: "draft" | "pending" | "dispatched" | "in_transit" | "delivered" | "returned" | "cancelled";
  amount: number;
  issue_date: string;
  expected_delivery: string | null;
  created_at: string;
}

export interface DocumentRecord {
  id: string;
  document_name: string;
  entity_type: "machine" | "client" | "vendor" | "hr" | "po" | "challan";
  entity_id: string;
  entity_label: string;
  document_type: string;
  file_url: string;
  status: "valid" | "expiring_soon" | "expired" | "pending_approval" | "missing_required";
  expiry_date: string | null;
  branch_id: string | null;
  owner_id: string | null;
  created_at: string;
}

export type LeadStatus = "New" | "Contacted" | "Qualified" | "Requirement Identified" | "Quotation" | "Negotiation" | "Won" | "Lost";
export type OpportunityStage = "Lead" | "Qualified" | "Opportunity" | "Quotation" | "Negotiation" | "Order Won" | "Order Lost";
export type QuotationStatus = "draft" | "pending_approval" | "sent" | "accepted" | "rejected" | "revised" | "cancelled" | "expired";
export type DiscountApprovalStatus = "auto_approved" | "pending_approval" | "approved" | "rejected";
export type SalesOrderStatus = "draft" | "pending_approval" | "approved" | "machine_reserved" | "delivery_requested" | "dispatched" | "delivered" | "handover_completed" | "cancelled";
export type SalesOrderApprovalStatus = "pending_approval" | "sales_manager_approved" | "admin_approved" | "finance_approved" | "rejected";
export type SalesDeliveryStatus = "requested" | "store_confirmed" | "in_transit" | "delivered" | "handover_completed";

export interface SalesLead {
  id: string;
  lead_number: string;
  lead_name: string;
  company_name: string;
  contact_person: string;
  phone: string;
  email: string | null;
  location: string | null;
  city: string;
  state: string;
  requirement: string | null;
  machine_model: string | null;
  category_id: string | null;
  expected_quantity: number;
  expected_purchase_date: string | null;
  lead_source: string;
  status: LeadStatus;
  assigned_to: string | null;
  branch_id: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  assignee?: Pick<User, "id" | "full_name" | "email"> | null;
}

export interface SalesCustomer {
  id: string;
  customer_code: string;
  company_name: string;
  contact_person: string;
  phone: string;
  email: string | null;
  billing_address: string | null;
  shipping_address: string | null;
  city: string;
  state: string;
  gstin: string | null;
  credit_limit: number;
  status: "active" | "inactive" | "archived";
  branch_id: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  orders_count?: number;
  quotations_count?: number;
}

export interface SalesInteraction {
  id: string;
  interaction_number: string;
  customer_id: string | null;
  lead_id: string | null;
  interaction_type: "Phone Call" | "Meeting" | "Email" | "Site Visit" | "Requirement Note" | "Negotiation Note" | "Customer Feedback";
  summary: string;
  notes: string | null;
  follow_up_date: string | null;
  salesperson_id: string | null;
  created_at: string;
  customer?: Pick<SalesCustomer, "id" | "company_name" | "contact_person"> | null;
  lead?: Pick<SalesLead, "id" | "lead_number" | "company_name"> | null;
  salesperson?: Pick<User, "id" | "full_name" | "email"> | null;
}

export interface SalesOpportunity {
  id: string;
  opp_number: string;
  title: string;
  customer_id: string;
  lead_id: string | null;
  machine_model: string;
  category_id: string | null;
  quantity: number;
  expected_value: number;
  expected_closing_date: string | null;
  probability: number;
  stage: OpportunityStage;
  competitor: string | null;
  requirement_notes: string | null;
  salesperson_id: string | null;
  branch_id: string | null;
  created_at: string;
  updated_at: string;
  customer?: Pick<SalesCustomer, "id" | "company_name" | "contact_person" | "phone"> | null;
  salesperson?: Pick<User, "id" | "full_name"> | null;
}

export interface SalesQuotation {
  id: string;
  quotation_number: string;
  revision_number: number;
  parent_quotation_id: string | null;
  opportunity_id: string | null;
  customer_id: string;
  customer_name: string;
  machine_id: string | null;
  machine_model: string;
  quantity: number;
  unit_price: number;
  discount_percent: number;
  discount_amount: number;
  tax_percent: number;
  tax_amount: number;
  delivery_charges: number;
  transport_charges: number;
  subtotal: number;
  grand_total: number;
  warranty_terms: string;
  payment_terms: string;
  delivery_terms: string;
  validity_period: string | null;
  remarks: string | null;
  discount_approval_status: DiscountApprovalStatus;
  discount_approved_by: string | null;
  status: QuotationStatus;
  salesperson_id: string | null;
  branch_id: string | null;
  created_at: string;
  updated_at: string;
  customer?: Pick<SalesCustomer, "id" | "company_name" | "contact_person" | "phone" | "email"> | null;
  salesperson?: Pick<User, "id" | "full_name"> | null;
  discount_approver?: Pick<User, "id" | "full_name"> | null;
}

export interface SalesOrder {
  id: string;
  order_number: string;
  quotation_id: string | null;
  customer_id: string;
  customer_name: string;
  machine_id: string | null;
  machine_model: string;
  quantity: number;
  final_unit_price: number;
  final_discount_percent: number;
  tax_amount: number;
  total_amount: number;
  delivery_location: string;
  delivery_date: string | null;
  payment_terms: string | null;
  warranty_terms: string | null;
  approval_status: SalesOrderApprovalStatus;
  sales_manager_approved_by: string | null;
  admin_approved_by: string | null;
  finance_approved_by: string | null;
  status: SalesOrderStatus;
  machine_reserved: boolean;
  delivery_instruction: string | null;
  salesperson_id: string | null;
  branch_id: string | null;
  created_at: string;
  updated_at: string;
  customer?: Pick<SalesCustomer, "id" | "company_name" | "contact_person" | "phone"> | null;
  quotation?: Pick<SalesQuotation, "id" | "quotation_number"> | null;
  salesperson?: Pick<User, "id" | "full_name"> | null;
  machine?: Pick<Machine, "id" | "machine_code" | "machine_name" | "model"> | null;
}

export interface SalesMachineReservation {
  id: string;
  reservation_number: string;
  sales_order_id: string;
  machine_id: string;
  customer_id: string | null;
  reserved_until: string;
  status: "active" | "fulfilled" | "cancelled" | "expired";
  reserved_by: string | null;
  branch_id: string | null;
  created_at: string;
  machine?: Pick<Machine, "id" | "machine_code" | "machine_name" | "model" | "serial_number" | "city"> | null;
  sales_order?: Pick<SalesOrder, "id" | "order_number" | "customer_name"> | null;
  reserver?: Pick<User, "id" | "full_name"> | null;
}

export interface SalesDeliveryCoordination {
  id: string;
  coordination_number: string;
  sales_order_id: string;
  customer_id: string | null;
  machine_id: string | null;
  delivery_location: string;
  special_instructions: string | null;
  requested_delivery_date: string;
  store_challan_id: string | null;
  delivery_status: SalesDeliveryStatus;
  handover_signed_doc_url: string | null;
  handover_date: string | null;
  created_by: string | null;
  created_at: string;
  sales_order?: Pick<SalesOrder, "id" | "order_number" | "customer_name" | "machine_model"> | null;
  machine?: Pick<Machine, "id" | "machine_code" | "machine_name"> | null;
  creator?: Pick<User, "id" | "full_name"> | null;
}

export interface SalesSettings {
  id: string;
  discount_limit_sales: number;
  discount_limit_manager: number;
  discount_limit_admin: number;
  sales_stages: string[];
  lead_sources: string[];
  document_templates: Record<string, unknown>[];
  updated_at: string;
}

export interface SalesDashboardMetrics {
  totalLeads: number;
  newLeads: number;
  followUpsDue: number;
  activeOpportunities: number;
  quotationPending: number;
  quotationAccepted: number;
  quotationRejected: number;
  ordersWon: number;
  ordersLost: number;
  pipelineValue: number;
  monthlySales: number;
  salesTarget: number;
  customerCount: number;
  reservedMachinesCount: number;
  pendingDeliveryCount: number;
  pendingApprovalsCount: number;
}

export type InvoiceType = "sales" | "rental" | "service" | "custom";
export type InvoiceStatus = "draft" | "under_review" | "finalized" | "sent" | "paid" | "partially_paid" | "overdue" | "cancelled" | "disputed";
export type PaymentMethod = "bank_transfer" | "upi" | "cheque" | "cash" | "card" | "other";
export type PaymentStatus = "pending" | "completed" | "failed" | "refunded" | "disputed";
export type CreditDebitNoteType = "credit_note" | "debit_note";
export type ExpenseApprovalStatus = "pending" | "approved" | "rejected" | "on_hold" | "escalated_higher_approval";
export type ThreeWayMatchStatus = "matched" | "mismatch_quantity" | "mismatch_amount" | "mismatch_both" | "pending_verification" | "on_hold" | "approved_for_payment";

export interface FinanceInvoice {
  id: string;
  invoice_number: string;
  invoice_type: InvoiceType;
  customer_id: string | null;
  customer_name: string;
  customer_gstin: string | null;
  billing_address: string | null;
  reference_type: string | null;
  reference_id: string | null;
  branch_id: string | null;
  issue_date: string;
  due_date: string;
  payment_terms: string;
  subtotal: number;
  discount_amount: number;
  tax_amount: number;
  total_amount: number;
  amount_paid: number;
  amount_due: number;
  status: InvoiceStatus;
  is_finalized: boolean;
  notes: string | null;
  created_by: string | null;
  finalized_by: string | null;
  finalized_at: string | null;
  created_at: string;
  updated_at: string;
  creator?: Pick<User, "id" | "full_name"> | null;
  finalizer?: Pick<User, "id" | "full_name"> | null;
  items?: FinanceInvoiceItem[];
  payments?: FinancePayment[];
  notes_history?: FinanceCreditDebitNote[];
}

export interface FinanceInvoiceItem {
  id: string;
  invoice_id: string;
  description: string;
  item_type: string;
  quantity: number;
  unit_price: number;
  discount_percent: number;
  tax_rate: number;
  tax_amount: number;
  total_amount: number;
  created_at: string;
}

export interface FinancePayment {
  id: string;
  payment_number: string;
  invoice_id: string | null;
  customer_name: string | null;
  amount: number;
  payment_method: PaymentMethod;
  transaction_reference: string | null;
  payment_date: string;
  remarks: string | null;
  proof_document_url: string | null;
  status: PaymentStatus;
  recorded_by: string | null;
  branch_id: string | null;
  created_at: string;
  invoice?: Pick<FinanceInvoice, "id" | "invoice_number" | "customer_name"> | null;
  recorder?: Pick<User, "id" | "full_name"> | null;
}

export interface FinanceCreditDebitNote {
  id: string;
  note_number: string;
  note_type: CreditDebitNoteType;
  invoice_id: string;
  amount: number;
  tax_amount: number;
  reason: string;
  status: "draft" | "issued" | "applied" | "cancelled";
  issued_by: string | null;
  branch_id: string | null;
  created_at: string;
  invoice?: Pick<FinanceInvoice, "id" | "invoice_number" | "customer_name"> | null;
  issuer?: Pick<User, "id" | "full_name"> | null;
}

export interface FinanceExpenseCategory {
  id: string;
  name: string;
  description: string | null;
  is_active: boolean;
  created_at: string;
}

export interface FinanceExpense {
  id: string;
  expense_number: string;
  category: string;
  amount: number;
  expense_date: string;
  branch_id: string | null;
  department_id: string | null;
  vendor_name: string | null;
  vendor_id: string | null;
  payment_method: string;
  supporting_document_url: string | null;
  remarks: string | null;
  approval_status: ExpenseApprovalStatus;
  approval_limit_exceeded: boolean;
  requires_higher_approval: boolean;
  approved_by: string | null;
  recorded_by: string | null;
  created_at: string;
  department?: Pick<Department, "id" | "name"> | null;
  approver?: Pick<User, "id" | "full_name"> | null;
  recorder?: Pick<User, "id" | "full_name"> | null;
}

export interface Finance3WayMatchingReview {
  id: string;
  po_id: string | null;
  po_number: string;
  grn_id: string | null;
  grn_number: string | null;
  supplier_invoice_number: string | null;
  supplier_invoice_amount: number | null;
  po_amount: number | null;
  grn_quantity: number | null;
  po_quantity: number | null;
  invoice_quantity: number | null;
  match_status: ThreeWayMatchStatus;
  hold_reason: string | null;
  reviewed_by: string | null;
  created_at: string;
  updated_at: string;
  reviewer?: Pick<User, "id" | "full_name"> | null;
}

export interface FinanceVendorPayment {
  id: string;
  voucher_number: string;
  vendor_id: string | null;
  po_id: string | null;
  amount: number;
  payment_method: string;
  transaction_reference: string | null;
  payment_date: string;
  approval_status: "pending" | "approved" | "rejected" | "on_hold";
  approved_by: string | null;
  remarks: string | null;
  branch_id: string | null;
  created_at: string;
  approver?: Pick<User, "id" | "full_name"> | null;
}

export interface FinanceReceivableFollowup {
  id: string;
  invoice_id: string;
  followup_date: string;
  action_type: string;
  notes: string;
  performed_by: string | null;
  created_at: string;
  performer?: Pick<User, "id" | "full_name"> | null;
}

export interface FinanceDashboardMetrics {
  totalRevenue: number;
  salesRevenue: number;
  rentalRevenue: number;
  serviceRevenue: number;
  outstandingReceivables: number;
  pendingPaymentsCount: number;
  paidInvoicesCount: number;
  overdueInvoicesCount: number;
  totalExpenses: number;
  pendingVendorPayments: number;
  monthlyIncome: number;
  monthlyExpenses: number;
  netProfitLoss: number;
  cashReceived: number;
  cashPaid: number;
  netCashFlow: number;
}

export type TaskPriority = "low" | "medium" | "high" | "critical";
export type TaskStatus = "pending" | "in_progress" | "completed" | "overdue" | "cancelled" | "reopened";
export type TaskReminderOffset = "none" | "10m" | "30m" | "1h" | "1d";

export interface TaskAssignee {
  id: string;
  task_id: string;
  user_id: string;
  assigned_at: string;
  assigned_by: string;
  user?: Pick<User, "id" | "full_name" | "email" | "role"> | null;
}

export interface TaskAttachment {
  id: string;
  task_id: string;
  file_name: string;
  file_url: string;
  file_type: "attachment" | "completion_proof";
  uploaded_by: string;
  created_at: string;
  uploader?: Pick<User, "id" | "full_name"> | null;
}

export interface TaskComment {
  id: string;
  task_id: string;
  user_id: string;
  comment: string;
  parent_id: string | null;
  created_at: string;
  updated_at: string;
  user?: Pick<User, "id" | "full_name" | "role"> | null;
}

export interface TaskActivityLog {
  id: string;
  task_id: string;
  actor_id: string;
  action: string;
  details: Record<string, any>;
  created_at: string;
  actor?: Pick<User, "id" | "full_name" | "role"> | null;
}

export interface Task {
  id: string;
  task_no: string;
  title: string;
  description: string | null;
  due_date: string;
  due_time: string | null;
  priority: TaskPriority;
  status: TaskStatus;
  created_by: string;
  branch_id: string | null;
  reminder_offset: TaskReminderOffset | null;
  completion_notes: string | null;
  completed_by: string | null;
  completed_at: string | null;
  verified_by: string | null;
  verified_at: string | null;
  reopened_by: string | null;
  reopened_at: string | null;
  reopen_reason: string | null;
  cancelled_by: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  created_at: string;
  updated_at: string;
  creator?: Pick<User, "id" | "full_name" | "email" | "role"> | null;
  completer?: Pick<User, "id" | "full_name" | "role"> | null;
  verifier?: Pick<User, "id" | "full_name" | "role"> | null;
  assignees?: TaskAssignee[];
  attachments?: TaskAttachment[];
  comments?: TaskComment[];
  activity_logs?: TaskActivityLog[];
}

export interface TaskStats {
  totalTasks: number;
  pending: number;
  inProgress: number;
  completed: number;
  overdue: number;
  dueToday: number;
  highPriority: number;
  completionRate: number;
}

export interface TaskFilterParams {
  tab?: "all" | "my_tasks" | "assigned_to_me" | "completed" | "pending" | "overdue" | "in_progress";
  search?: string;
  status?: TaskStatus | "all";
  priority?: TaskPriority | "all";
  assigneeId?: string;
  branchId?: string;
  dueDate?: string;
  sortBy?: "due_date" | "priority" | "created_at" | "status" | "title";
  sortOrder?: "asc" | "desc";
}

export interface MasterState {
  id: string;
  name: string;
  type: "state" | "union_territory";
  state_code: string | null;
  lgd_code: string | null;
  census_code: string | null;
  status: "active" | "inactive";
  created_at: string;
  updated_at: string;
}

export interface MasterDistrict {
  id: string;
  state_name: string;
  district_name: string;
  district_lgd_code: string | null;
  short_name: string | null;
  census_code: string | null;
  status: "active" | "inactive";
  created_at: string;
  updated_at: string;
}

export interface MasterCity {
  id: string;
  state_name: string;
  district_name: string;
  city_name: string;
  town_type: string;
  town_code: string | null;
  status: "active" | "inactive";
  created_at: string;
  updated_at: string;
}

export interface MasterLocation {
  id: string;
  state: string;
  union_territory: string | null;
  location_type: "state" | "union_territory";
  district: string;
  city_town: string;
  town_type: string;
  town_code?: string | null;
  district_code?: string | null;
  state_code?: string | null;
  search_text?: string;
  status: "active" | "inactive";
  created_at: string;
  updated_at: string;
}

// ---------------------------------------------------------------------------
// Relational Indian Locations Hierarchy (states, districts, cities, towns, villages)
// Official Government Integer / Smallint IDs
// ---------------------------------------------------------------------------
export interface State {
  id: number; // SMALLINT
  name: string;
  created_at?: string;
  updated_at?: string;
}

export interface District {
  id: number; // SMALLINT
  state_id: number; // SMALLINT REFERENCES states(id)
  name: string;
  created_at?: string;
  updated_at?: string;
}

export interface City {
  id: number; // INTEGER PRIMARY KEY (Census Location Code)
  district_id: number; // SMALLINT REFERENCES districts(id)
  name: string;
  created_at?: string;
  updated_at?: string;
}

export interface Town {
  id: number; // INTEGER PRIMARY KEY (Census Town / Tehsil Code)
  district_id: number; // SMALLINT REFERENCES districts(id)
  name: string;
  created_at?: string;
  updated_at?: string;
}

export interface Village {
  id: number; // INTEGER PRIMARY KEY (Census Village Code)
  district_id: number; // SMALLINT REFERENCES districts(id)
  name: string;
  created_at?: string;
  updated_at?: string;
}


// ---------------------------------------------------------------------------
// Equipment Catalogue Types (Public Marketing Website & Fleet Showcase)
// ---------------------------------------------------------------------------
export interface EquipmentSegment {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  sort_order: number;
  created_at: string;
}

export interface EquipmentCategory {
  id: string;
  segment_id: string;
  name: string;
  slug: string;
  description: string | null;
  image_url: string | null;
  sort_order: number;
  is_published: boolean;
  created_at: string;
  updated_at: string;
  segment?: EquipmentSegment;
  models_count?: number;
}

export interface EquipmentBrand {
  id: string;
  name: string;
  slug: string;
  logo_url: string | null;
  dark_logo_url: string | null;
  website: string | null;
  is_partner: boolean;
  sort_order: number;
  created_at: string;
  models_count?: number;
}

export type EquipmentStatus = 'draft' | 'published' | 'archived';
export type PowerType = 'electric' | 'diesel' | 'hybrid' | 'bi_energy' | 'manual';

export interface EquipmentSpecValue {
  v: number | string | boolean | null;
  d?: string;
}

export interface EquipmentModel {
  id: string;
  brand_id: string;
  category_id: string;
  model_name: string;
  model_number: string;
  slug: string;
  subtype: string | null;
  short_description: string;
  full_description: string;
  primary_image_url: string;
  is_featured: boolean;
  is_published: boolean;
  rental_available: boolean;
  purchase_available: boolean;
  primary_working_height: string | null;
  primary_capacity: string | null;
  primary_power_source: string | null;
  applications: string[];
  features: string[];
  status: EquipmentStatus;
  power: PowerType;
  tagline?: string | null;
  summary?: string | null;
  description_md?: string | null;
  tags?: string[];
  max_platform_height_m?: number | null;
  max_working_height_m?: number | null;
  capacity_kg?: number | null;
  weight_kg?: number | null;
  indoor_use?: boolean;
  outdoor_use?: boolean;
  specs?: Record<string, EquipmentSpecValue>;
  cover_path?: string | null;
  cover_blur?: string | null;
  sort_weight?: number;
  published_at?: string | null;
  seo_title?: string | null;
  seo_description?: string | null;
  version: number;
  deleted_at?: string | null;
  created_by?: string | null;
  updated_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface EquipmentAdminSummary {
  total_models: number;
  published_models: number;
  draft_models: number;
  archived_models: number;
  total_enquiries: number;
  new_enquiries: number;
  total_brands: number;
  total_categories: number;
}

export interface EquipmentAdminFilterParams {
  status?: string;
  category_id?: string;
  brand_id?: string;
  power?: PowerType;
  search?: string;
  sort?: string;
  page?: number;
  pageSize?: number;
}

export interface EquipmentAdminListItem {
  id: string;
  slug: string;
  model_name: string;
  model_number: string;
  brand_id: string;
  brand_name: string;
  brand_logo: string | null;
  category_id: string;
  category_name: string;
  power: PowerType;
  status: EquipmentStatus;
  is_featured: boolean;
  max_platform_height_m: number | null;
  max_working_height_m: number | null;
  capacity_kg: number | null;
  weight_kg: number | null;
  primary_image_url: string;
  cover_path: string | null;
  rental_available: boolean;
  purchase_available: boolean;
  sort_weight: number;
  version: number;
  published_at: string | null;
  updated_at: string;
  media_count: number;
  docs_count: number;
  specs_count: number;
}

export interface EquipmentSpecDefinition {
  id: string;
  category_id: string | null;
  group_name: string;
  name: string;
  code: string;
  unit: string | null;
  sort_order: number;
  created_at: string;
}

export interface EquipmentSpecification {
  id: string;
  equipment_id: string;
  spec_definition_id: string;
  spec_value: string;
  is_key_spec: boolean;
  sort_order: number;
  definition?: EquipmentSpecDefinition;
}

export interface EquipmentMedia {
  id: string;
  equipment_id: string;
  media_url: string;
  media_type: 'image' | 'video';
  alt_text: string;
  sort_order: number;
  is_primary: boolean;
  created_at: string;
}

export interface EquipmentDocument {
  id: string;
  equipment_id: string;
  title: string;
  document_type: 'brochure' | 'spec_sheet' | 'manual' | 'certification';
  file_url: string;
  file_size_bytes: number;
  mime_type: string;
  is_published: boolean;
  created_at: string;
}

export interface EquipmentEnquiry {
  id: string;
  equipment_id: string | null;
  customer_name: string;
  company_name: string | null;
  phone: string;
  email: string;
  project_location: string;
  requirement_type: 'rental' | 'purchase' | 'both';
  rental_duration: string | null;
  additional_requirements: string | null;
  status: 'new' | 'contacted' | 'quoted' | 'closed' | 'rejected';
  source_url: string | null;
  ip_hash: string | null;
  created_at: string;
  updated_at: string;
}

export interface EquipmentModelWithRelations extends EquipmentModel {
  brand: EquipmentBrand;
  category: EquipmentCategory & { segment?: EquipmentSegment };
  specifications: (EquipmentSpecification & { definition?: EquipmentSpecDefinition })[];
  media: EquipmentMedia[];
  documents: EquipmentDocument[];
}

export interface EquipmentFilterParams {
  segment?: string;
  category?: string;
  brand?: string;
  subtype?: string;
  power?: string;
  rental?: boolean;
  purchase?: boolean;
  query?: string;
  sort?: 'featured' | 'name_asc' | 'name_desc' | 'height_asc' | 'height_desc';
  page?: number;
  limit?: number;
}


// ============================================================================
// REQUEST-A-QUOTE (RFQ) & QUOTATIONS SYSTEM TYPES
// ============================================================================

export type RfqStatus = 
  | "new"
  | "under_review"
  | "contacted"
  | "quotation_prepared"
  | "quotation_sent"
  | "on_hold"
  | "converted"
  | "lost"
  | "spam";

export type RfqRequirement = "rental" | "purchase";
export type DurationUnit = "day" | "week" | "month";
export type RfqSource = 
  | "website"
  | "equipment_page"
  | "phone"
  | "whatsapp"
  | "email"
  | "walk_in"
  | "referral";

export type RfqEventType = 
  | "created"
  | "status_changed"
  | "assigned"
  | "note"
  | "contacted"
  | "follow_up_set"
  | "attachment_added"
  | "quotation_created"
  | "quotation_revised"
  | "quotation_sent"
  | "email_sent"
  | "merged"
  | "reopened";

export type LostReason = 
  | "price"
  | "availability"
  | "competitor"
  | "no_response"
  | "project_cancelled"
  | "client_cancelled"
  | "not_serviceable"
  | "other";

export type RfqQuotationStatus = 
  | "draft"
  | "sent"
  | "accepted"
  | "rejected"
  | "expired"
  | "superseded";

export type QuoteLineKind = "rental" | "sale" | "transport" | "operator" | "other";
export type OutboxStatus = "pending" | "sending" | "sent" | "failed";

export interface StateLookup {
  id: number;
  code: string;
  name: string;
  gst_state_code: string;
}

export interface BusinessProfile {
  id: boolean;
  legal_name: string;
  gstin: string | null;
  address: string | null;
  state_code: string | null;
  phone: string | null;
  email: string | null;
  bank_details: string | null;
  default_terms_md: string | null;
  default_validity_days: number;
  default_gst_rate: number;
  rfq_notify_emails: string[];
  logo_path: string | null;
  updated_at: string;
}

export interface Company {
  id: string;
  name: string;
  name_key?: string;
  gstin: string | null;
  city: string | null;
  state_code: string | null;
  merged_into_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface Contact {
  id: string;
  company_id: string | null;
  full_name: string;
  email: string;
  phone: string;
  created_at: string;
  updated_at: string;
}

export interface QuoteRequest {
  id: string;
  rfq_number: string;
  company_id: string | null;
  contact_id: string;
  status: RfqStatus;
  assigned_to: string | null;
  priority: number;
  source: RfqSource;
  project_city: string;
  project_state_code: string;
  project_site_address: string | null;
  required_from: string | null;
  client_notes: string | null;
  follow_up_at: string | null;
  lost_reason: LostReason | null;
  closed_at: string | null;
  consent_at: string | null;
  attribution: Record<string, unknown> | null;
  ip_hash: string | null;
  idempotency_key: string | null;
  last_activity_at: string;
  version: number;
  deleted_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface QuoteRequestItem {
  id: string;
  request_id: string;
  requirement_type: RfqRequirement;
  equipment_id: string | null;
  category_id: string | null;
  brand_id: string | null;
  custom_description: string | null;
  quantity: number;
  min_height_m: number | null;
  min_capacity_kg: number | null;
  duration_value: number | null;
  duration_unit: DurationUnit | null;
  notes: string | null;
  sort_order: number;
}

export interface RfqAttachment {
  id: string;
  request_id: string;
  storage_path: string;
  original_name: string;
  mime_type: string;
  size_bytes: number;
  uploaded_by: string | null;
  created_at: string;
}

export interface RfqEvent {
  id: number;
  request_id: string;
  type: RfqEventType;
  actor_id: string | null;
  data: Record<string, unknown>;
  created_at: string;
}

export interface Quotation {
  id: string;
  request_id: string;
  version: number;
  status: RfqQuotationStatus;
  valid_until: string;
  place_of_supply_state: string;
  notes_to_client: string | null;
  terms_md: string;
  pdf_path: string | null;
  sent_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface QuotationItem {
  id: string;
  quotation_id: string;
  request_item_id: string | null;
  equipment_id: string | null;
  kind: QuoteLineKind;
  description: string;
  hsn_sac: string | null;
  quantity: number;
  unit_price_paise: number;
  rate_unit: DurationUnit | null;
  duration_value: number | null;
  discount_pct: number;
  gst_rate: number;
  sort_order: number;
  line_net_paise: number | null;
  tax_paise: number | null;
}

export interface QuotationTotals {
  quotation_id: string;
  subtotal_paise: number;
  tax_paise: number;
  total_paise: number;
  is_inter_state: boolean;
}

export interface RfqListItem {
  id: string;
  rfq_number: string;
  status: RfqStatus;
  priority: number;
  source: RfqSource;
  assigned_to: string | null;
  follow_up_at: string | null;
  last_activity_at: string;
  created_at: string;
  project_city: string;
  project_state_code: string;
  version: number;
  contact_name: string;
  phone: string;
  email: string;
  company_name: string | null;
  item_count: number;
  types: RfqRequirement[] | null;
  headline: string | null;
}

export interface RfqDashboardCounts {
  total: number;
  new: number;
  in_progress: number;
  converted: number;
  lost: number;
  conversion_rate: number | null;
  awaiting_first_response_24h: number;
  follow_ups_overdue: number;
}

export interface ServiceBooking {
  id: string;
  booking_code: string;
  customer_name: string;
  company_name: string | null;
  phone: string;
  email: string;
  equipment_category:
    | "boom_lift"
    | "scissor_lift"
    | "vertical_mast_lift"
    | "forklift"
    | "reach_truck"
    | "material_lift"
    | "other";
  machine_model: string;
  machine_serial_number: string | null;
  warranty_status: "under_warranty" | "out_of_warranty" | "amc_contract" | "not_sure";
  service_type:
    | "warranty_service"
    | "breakdown_repair"
    | "preventive_maintenance"
    | "amc_enquiry"
    | "commissioning_inspection";
  urgency: "standard" | "urgent_breakdown";
  site_location: string;
  site_address: string | null;
  preferred_date: string | null;
  issue_description: string;
  status: "new" | "scheduled" | "engineer_assigned" | "in_progress" | "completed" | "cancelled";
  assigned_engineer_name: string | null;
  internal_notes: string | null;
  source_url: string | null;
  ip_hash: string | null;
  created_at: string;
  updated_at: string;
}
