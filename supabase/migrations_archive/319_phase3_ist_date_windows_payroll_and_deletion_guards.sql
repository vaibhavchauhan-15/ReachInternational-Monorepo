-- =============================================================================
-- Migration 319: Phase 3 — Strict IST (Asia/Kolkata) Date Windows,
-- Payroll & Attendance Rejected/Replaced Log Exclusions, and Deletion Guards
-- =============================================================================
-- Fixes verified in Phase 3 audit:
--   1. IST date enforcement: replace UTC CURRENT_DATE checks in active triggers,
--      payroll default month, attendance daily detail, and active RPC parameter
--      defaults with (NOW() AT TIME ZONE 'Asia/Kolkata')::date.
--   2. Payroll & Attendance correctness: exclude rejected logs
--      (machine_log_reviews.status = 'rejected'), superseded logs
--      (replaces_log_id IS NOT NULL targets), and inactive slots
--      (is_active_slot = false) from get_hr_payroll_summary,
--      get_attendance_daily_detail, and get_attendance_monthly_summary.
--   3. Account deletion state-machine hardening: enforce FOR UPDATE row locks and
--      AND status = 'pending' transition guards inside
--      approve_account_deletion_request_atomic and
--      reject_account_deletion_request_atomic before any user/audit side effects.
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Enforce IST date boundaries inside operator 7-day shift log trigger
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_machine_hour_log_operator_date_window()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_user_role TEXT;
  v_today_ist DATE := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  IF current_setting('app.admin_shift_edit', true) = 'on' THEN
    RETURN NEW;
  END IF;

  v_user_role := public.current_user_role();
  IF v_user_role IN ('super_admin', 'admin', 'manager') THEN
    RETURN NEW;
  END IF;

  IF v_user_role = 'operator'
     OR NEW.entry_source = 'operator'
     OR (
       auth.uid() IS NOT NULL
       AND auth.uid() = NEW.operator_id
       AND (v_user_role IS NULL OR v_user_role NOT IN ('super_admin', 'admin', 'manager', 'supervisor'))
     )
     OR (
       NEW.entered_by IS NOT NULL
       AND (SELECT role FROM public.users WHERE id = NEW.entered_by) = 'operator'
     )
  THEN
    IF NEW.log_date < (v_today_ist - 7) OR NEW.log_date > v_today_ist THEN
      RAISE EXCEPTION 'Operators can only record or update logs within the previous 7 days (date %, allowed: % to %)',
        NEW.log_date, (v_today_ist - 7), v_today_ist
        USING ERRCODE = '23514';
    END IF;

    IF TG_OP = 'UPDATE' AND (OLD.log_date < (v_today_ist - 7) OR OLD.log_date > v_today_ist) THEN
      RAISE EXCEPTION 'This log entry is locked. Logs older than 7 days cannot be edited by operators.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 2. Derive fallback shift timestamps in IST (Asia/Kolkata), not session TZ
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.auto_calculate_machine_hour_log_overtime()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_duration_hours NUMERIC;
  v_today_ist DATE := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_effective_log_date DATE;
BEGIN
  IF TG_OP = 'UPDATE' AND current_setting('app.admin_shift_edit', true) = 'on' THEN
    RETURN NEW;
  END IF;

  v_effective_log_date := COALESCE(NEW.log_date, v_today_ist);

  IF (NEW.start_datetime IS NULL OR NEW.end_datetime IS NULL) AND NEW.start_time IS NOT NULL AND NEW.end_time IS NOT NULL THEN
    NEW.start_datetime := COALESCE(
      NEW.start_datetime,
      ((v_effective_log_date::text || ' ' || NEW.start_time::text)::timestamp AT TIME ZONE 'Asia/Kolkata')
    );
    IF NEW.end_time < NEW.start_time THEN
      NEW.end_datetime := COALESCE(
        NEW.end_datetime,
        (((v_effective_log_date + 1)::text || ' ' || NEW.end_time::text)::timestamp AT TIME ZONE 'Asia/Kolkata')
      );
    ELSE
      NEW.end_datetime := COALESCE(
        NEW.end_datetime,
        ((v_effective_log_date::text || ' ' || NEW.end_time::text)::timestamp AT TIME ZONE 'Asia/Kolkata')
      );
    END IF;
  END IF;

  IF NEW.start_datetime IS NOT NULL AND NEW.end_datetime IS NOT NULL THEN
    v_duration_hours := ROUND(EXTRACT(EPOCH FROM (NEW.end_datetime - NEW.start_datetime)) / 3600.0, 2);

    IF NOT (TG_OP = 'INSERT' AND current_setting('app.explicit_overtime', true) = 'on') THEN
      IF NEW.overtime_hours IS NULL OR NEW.overtime_hours = 0 THEN
        IF v_duration_hours > 8.0 THEN
          NEW.overtime_hours := ROUND(v_duration_hours - 8.0, 2);
        ELSE
          NEW.overtime_hours := 0.0;
        END IF;
      END IF;
    ELSE
      NEW.overtime_hours := ROUND(GREATEST(0.0, COALESCE(NEW.overtime_hours, 0.0)), 2);
    END IF;

    IF NEW.ot_basis = 'daily' AND COALESCE(NEW.is_standby, false) = false THEN
      IF v_duration_hours > 0 THEN
        NEW.normal_working_hours := GREATEST(0.0, ROUND((v_duration_hours - COALESCE(NEW.overtime_hours, 0.0)), 2));
      ELSE
        NEW.normal_working_hours := 0.0;
      END IF;
    ELSIF v_duration_hours >= 7.95 THEN
      NEW.normal_working_hours := 8.0;
    ELSIF v_duration_hours > 0 THEN
      NEW.normal_working_hours := GREATEST(0.0, ROUND((v_duration_hours - COALESCE(NEW.overtime_hours, 0.0)), 2));
    ELSE
      NEW.normal_working_hours := COALESCE(NULLIF(NEW.normal_working_hours, 0), 8.0);
    END IF;
  ELSE
    NEW.normal_working_hours := COALESCE(NULLIF(NEW.normal_working_hours, 0), 8.0);
  END IF;

  RETURN NEW;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 3. Payroll Summary: IST default month & exclude rejected / replaced logs
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_hr_payroll_summary(
  p_payroll_month date DEFAULT date_trunc('month', (NOW() AT TIME ZONE 'Asia/Kolkata')::date)::date
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_caller_role text;
  v_month_start date;
  v_month_end   date;
  v_prev_start  date;
  v_prev_end    date;
  v_ot_start    date;
  v_ot_end      date;
  v_result      jsonb;
BEGIN
  -- Caller role validation: restricted to super_admin, admin, manager, hr
  IF auth.role() = 'authenticated' THEN
    SELECT role INTO v_caller_role
    FROM public.users
    WHERE id = auth.uid()
      AND status = 'active';

    IF v_caller_role IS NULL OR v_caller_role NOT IN ('super_admin', 'admin', 'manager', 'hr') THEN
      RAISE EXCEPTION 'Access denied: HR Payroll is restricted to super_admin, admin, manager, and hr.';
    END IF;
  END IF;

  v_month_start := date_trunc('month', COALESCE(p_payroll_month, (NOW() AT TIME ZONE 'Asia/Kolkata')::date))::date;
  v_month_end   := (v_month_start + interval '1 month' - interval '1 day')::date;
  v_prev_start  := (v_month_start - interval '1 month')::date;
  v_prev_end    := (v_month_start - interval '1 day')::date;
  v_ot_start    := (v_month_start - interval '2 months')::date;
  v_ot_end      := (v_prev_start - interval '1 day')::date;

  -- Single-pass aggregation across [v_ot_start, v_month_end] excluding rejected & replaced logs
  -- plus no-op write skipping so concurrent /payroll reads do not contend on unchanged rows.
  WITH log_agg AS (
    SELECT
      mhl.operator_id,
      COUNT(DISTINCT mhl.log_date) FILTER (WHERE mhl.log_date >= v_month_start AND mhl.log_date <= v_month_end)::numeric AS cur_work_days,
      COALESCE(SUM(COALESCE(NULLIF(mhl.normal_working_hours, 0), 8.0)) FILTER (WHERE mhl.log_date >= v_month_start AND mhl.log_date <= v_month_end), 0)::numeric AS cur_normal_hours,
      COALESCE(SUM(mhl.overtime_hours) FILTER (WHERE mhl.log_date >= v_month_start AND mhl.log_date <= v_month_end), 0)::numeric AS cur_ot_hours,
      COUNT(DISTINCT mhl.log_date) FILTER (WHERE mhl.log_date >= v_prev_start AND mhl.log_date <= v_prev_end)::numeric AS prev_work_days,
      COALESCE(SUM(COALESCE(NULLIF(mhl.normal_working_hours, 0), 8.0)) FILTER (WHERE mhl.log_date >= v_prev_start AND mhl.log_date <= v_prev_end), 0)::numeric AS prev_normal_hours,
      COALESCE(SUM(mhl.overtime_hours) FILTER (WHERE mhl.log_date >= v_ot_start AND mhl.log_date <= v_ot_end), 0)::numeric AS ot_window_hours
    FROM public.machine_hour_logs mhl
    WHERE mhl.operator_id IS NOT NULL
      AND mhl.log_date >= v_ot_start
      AND mhl.log_date <= v_month_end
      AND COALESCE(mhl.is_active_slot, true) = true
      AND NOT EXISTS (
        SELECT 1 FROM public.machine_log_reviews mlr
        WHERE mlr.log_id = mhl.id AND mlr.status = 'rejected'
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.machine_hour_logs rep
        WHERE rep.replaces_log_id = mhl.id
      )
    GROUP BY mhl.operator_id
  ),
  computed AS (
    SELECT
      u.id AS operator_id,
      v_month_start AS payroll_month,
      op_existing.id AS existing_id,
      calc.basic_salary,
      calc.earned_basic,
      calc.working_days,
      calc.attended_days,
      calc.ot_days,
      calc.pl_adjusted,
      calc.total_days,
      calc.attended_amount,
      calc.pl_amount,
      calc.night_travel_days,
      calc.night_travel_amount,
      calc.total_earned,
      calc.loan_deduction,
      calc.additional_balance_salary,
      calc.advance_deduction,
      calc.advance_balance,
      calc.other_deductions,
      calc.pl_used_as_on_date,
      calc.ot_amount,
      calc.gross_pay,
      calc.net_pay,
      calc.paid_reach,
      calc.paid_ss,
      calc.paid_quess,
      calc.balance_pay,
      calc.total_pl_quota,
      calc.pl_balance,
      calc.bank_account_number,
      calc.bank_ifsc_code,
      calc.daily_rate,
      calc.ot_hourly_rate,
      calc.work_days,
      calc.normal_hours,
      calc.ot_hours,
      calc.regular_pay,
      calc.ot_pay,
      calc.total_pay,
      COALESCE(op_existing.status, 'draft') AS status
    FROM public.users u
    LEFT JOIN public.operator_payrolls op_existing
      ON op_existing.operator_id = u.id AND op_existing.payroll_month = v_month_start
    LEFT JOIN log_agg la
      ON la.operator_id = u.id
    CROSS JOIN LATERAL (
      SELECT
        COALESCE(NULLIF(op_existing.basic_salary, 0), NULLIF(u.monthly_salary, 0), NULLIF(u.daily_rate * 30, 0), 28000)::numeric AS basic_salary,
        COALESCE(NULLIF(op_existing.basic_salary, 0), NULLIF(u.monthly_salary, 0), NULLIF(u.daily_rate * 30, 0), 28000)::numeric AS earned_basic,
        COALESCE(NULLIF(op_existing.working_days, 0), 30)::integer AS working_days,
        CASE
          WHEN COALESCE(op_existing.status, 'draft') != 'draft' AND COALESCE(op_existing.attended_days, 0) > 0 THEN op_existing.attended_days
          WHEN COALESCE(la.cur_work_days, 0) > 0 OR COALESCE(la.cur_normal_hours, 0) > 0 THEN GREATEST(COALESCE(la.cur_work_days, 0), ROUND(COALESCE(la.cur_normal_hours, 0) / 8.0, 1))
          WHEN COALESCE(op_existing.attended_days, 0) > 0 THEN op_existing.attended_days
          WHEN COALESCE(la.prev_work_days, 0) > 0 THEN GREATEST(COALESCE(la.prev_work_days, 0), ROUND(COALESCE(la.prev_normal_hours, 0) / 8.0, 1))
          ELSE 0
        END::numeric AS attended_days,
        CASE
          WHEN COALESCE(op_existing.status, 'draft') != 'draft' AND COALESCE(op_existing.ot_days, 0) > 0 THEN op_existing.ot_days
          WHEN COALESCE(la.cur_work_days, 0) > 0 OR COALESCE(la.cur_ot_hours, 0) > 0 THEN ROUND(COALESCE(la.cur_ot_hours, 0) / 8.0, 1)
          WHEN COALESCE(op_existing.ot_days, 0) > 0 THEN op_existing.ot_days
          WHEN COALESCE(la.ot_window_hours, 0) > 0 THEN ROUND(COALESCE(la.ot_window_hours, 0) / 8.0, 1)
          ELSE 0
        END::numeric AS ot_days,
        COALESCE(op_existing.pl_adjusted, 0)::numeric AS pl_adjusted,
        COALESCE(op_existing.night_travel_days, 0)::numeric AS night_travel_days,
        COALESCE(op_existing.night_travel_amount, 0)::numeric AS night_travel_amount,
        COALESCE(op_existing.loan_deduction, 0)::numeric AS loan_deduction,
        COALESCE(op_existing.additional_balance_salary, 0)::numeric AS additional_balance_salary,
        COALESCE(op_existing.advance_deduction, 0)::numeric AS advance_deduction,
        COALESCE(op_existing.advance_balance, 0)::numeric AS advance_balance,
        COALESCE(op_existing.other_deductions, 0)::numeric AS other_deductions,
        COALESCE(op_existing.pl_used_as_on_date, u.pl_used_as_on_date, 0)::numeric AS pl_used_as_on_date,
        COALESCE(op_existing.paid_reach, 0)::numeric AS paid_reach,
        COALESCE(op_existing.paid_ss, 0)::numeric AS paid_ss,
        COALESCE(op_existing.paid_quess, 0)::numeric AS paid_quess,
        COALESCE(NULLIF(op_existing.total_pl_quota, 0), NULLIF(u.total_pl_quota, 0), 12)::numeric AS total_pl_quota,
        COALESCE(op_existing.bank_account_number, u.bank_account_number, 'XXXXXXXX1234') AS bank_account_number,
        COALESCE(op_existing.bank_ifsc_code, u.bank_ifsc_code, 'BANK0001234') AS bank_ifsc_code
    ) raw_vals
    CROSS JOIN LATERAL (
      SELECT
        raw_vals.basic_salary,
        raw_vals.earned_basic,
        raw_vals.working_days,
        raw_vals.attended_days,
        raw_vals.ot_days,
        raw_vals.pl_adjusted,
        (raw_vals.attended_days + raw_vals.pl_adjusted + raw_vals.ot_days)::numeric AS total_days,
        ROUND((raw_vals.basic_salary / raw_vals.working_days) * raw_vals.attended_days, 2)::numeric AS attended_amount,
        ROUND((raw_vals.basic_salary / raw_vals.working_days) * raw_vals.pl_adjusted, 2)::numeric AS pl_amount,
        raw_vals.night_travel_days,
        raw_vals.night_travel_amount,
        (ROUND((raw_vals.basic_salary / raw_vals.working_days) * raw_vals.attended_days, 2)
         + ROUND((raw_vals.basic_salary / raw_vals.working_days) * raw_vals.pl_adjusted, 2)
         + raw_vals.night_travel_amount)::numeric AS total_earned,
        raw_vals.loan_deduction,
        raw_vals.additional_balance_salary,
        raw_vals.advance_deduction,
        raw_vals.advance_balance,
        raw_vals.other_deductions,
        raw_vals.pl_used_as_on_date,
        ROUND((raw_vals.basic_salary / raw_vals.working_days) * raw_vals.ot_days, 2)::numeric AS ot_amount,
        (ROUND((raw_vals.basic_salary / raw_vals.working_days) * raw_vals.attended_days, 2)
         + ROUND((raw_vals.basic_salary / raw_vals.working_days) * raw_vals.pl_adjusted, 2)
         + raw_vals.night_travel_amount
         + ROUND((raw_vals.basic_salary / raw_vals.working_days) * raw_vals.ot_days, 2)
         + raw_vals.additional_balance_salary)::numeric AS gross_pay,
        ((ROUND((raw_vals.basic_salary / raw_vals.working_days) * raw_vals.attended_days, 2)
         + ROUND((raw_vals.basic_salary / raw_vals.working_days) * raw_vals.pl_adjusted, 2)
         + raw_vals.night_travel_amount
         + ROUND((raw_vals.basic_salary / raw_vals.working_days) * raw_vals.ot_days, 2)
         + raw_vals.additional_balance_salary)
         - (raw_vals.loan_deduction + raw_vals.advance_deduction + raw_vals.other_deductions))::numeric AS net_pay,
        raw_vals.paid_reach,
        raw_vals.paid_ss,
        raw_vals.paid_quess,
        (((ROUND((raw_vals.basic_salary / raw_vals.working_days) * raw_vals.attended_days, 2)
         + ROUND((raw_vals.basic_salary / raw_vals.working_days) * raw_vals.pl_adjusted, 2)
         + raw_vals.night_travel_amount
         + ROUND((raw_vals.basic_salary / raw_vals.working_days) * raw_vals.ot_days, 2)
         + raw_vals.additional_balance_salary)
         - (raw_vals.loan_deduction + raw_vals.advance_deduction + raw_vals.other_deductions))
         - (raw_vals.paid_reach + raw_vals.paid_ss + raw_vals.paid_quess))::numeric AS balance_pay,
        raw_vals.total_pl_quota,
        GREATEST(0, raw_vals.total_pl_quota - (raw_vals.pl_used_as_on_date + raw_vals.pl_adjusted))::numeric AS pl_balance,
        raw_vals.bank_account_number,
        raw_vals.bank_ifsc_code,
        ROUND(raw_vals.basic_salary / raw_vals.working_days, 2)::numeric AS daily_rate,
        ROUND((raw_vals.basic_salary / raw_vals.working_days) / 8.0, 2)::numeric AS ot_hourly_rate,
        raw_vals.attended_days::integer AS work_days,
        ROUND(raw_vals.attended_days * 8.0, 1)::numeric AS normal_hours,
        ROUND(raw_vals.ot_days * 8.0, 1)::numeric AS ot_hours,
        ROUND((raw_vals.basic_salary / raw_vals.working_days) * raw_vals.attended_days, 2)::numeric AS regular_pay,
        ROUND((raw_vals.basic_salary / raw_vals.working_days) * raw_vals.ot_days, 2)::numeric AS ot_pay,
        ((ROUND((raw_vals.basic_salary / raw_vals.working_days) * raw_vals.attended_days, 2)
         + ROUND((raw_vals.basic_salary / raw_vals.working_days) * raw_vals.pl_adjusted, 2)
         + raw_vals.night_travel_amount
         + ROUND((raw_vals.basic_salary / raw_vals.working_days) * raw_vals.ot_days, 2)
         + raw_vals.additional_balance_salary)
         - (raw_vals.loan_deduction + raw_vals.advance_deduction + raw_vals.other_deductions))::numeric AS total_pay
    ) calc
    WHERE u.role = 'operator' AND u.status = 'active'
      AND (
        op_existing.id IS NULL
        OR op_existing.basic_salary IS DISTINCT FROM calc.basic_salary
        OR op_existing.earned_basic IS DISTINCT FROM calc.earned_basic
        OR op_existing.working_days IS DISTINCT FROM calc.working_days
        OR op_existing.attended_days IS DISTINCT FROM calc.attended_days
        OR op_existing.ot_days IS DISTINCT FROM calc.ot_days
        OR op_existing.pl_adjusted IS DISTINCT FROM calc.pl_adjusted
        OR op_existing.total_days IS DISTINCT FROM calc.total_days
        OR op_existing.attended_amount IS DISTINCT FROM calc.attended_amount
        OR op_existing.pl_amount IS DISTINCT FROM calc.pl_amount
        OR op_existing.night_travel_days IS DISTINCT FROM calc.night_travel_days
        OR op_existing.night_travel_amount IS DISTINCT FROM calc.night_travel_amount
        OR op_existing.total_earned IS DISTINCT FROM calc.total_earned
        OR op_existing.loan_deduction IS DISTINCT FROM calc.loan_deduction
        OR op_existing.additional_balance_salary IS DISTINCT FROM calc.additional_balance_salary
        OR op_existing.advance_deduction IS DISTINCT FROM calc.advance_deduction
        OR op_existing.advance_balance IS DISTINCT FROM calc.advance_balance
        OR op_existing.other_deductions IS DISTINCT FROM calc.other_deductions
        OR op_existing.pl_used_as_on_date IS DISTINCT FROM calc.pl_used_as_on_date
        OR op_existing.ot_amount IS DISTINCT FROM calc.ot_amount
        OR op_existing.gross_pay IS DISTINCT FROM calc.gross_pay
        OR op_existing.net_pay IS DISTINCT FROM calc.net_pay
        OR op_existing.paid_reach IS DISTINCT FROM calc.paid_reach
        OR op_existing.paid_ss IS DISTINCT FROM calc.paid_ss
        OR op_existing.paid_quess IS DISTINCT FROM calc.paid_quess
        OR op_existing.balance_pay IS DISTINCT FROM calc.balance_pay
        OR op_existing.total_pl_quota IS DISTINCT FROM calc.total_pl_quota
        OR op_existing.pl_balance IS DISTINCT FROM calc.pl_balance
        OR op_existing.bank_account_number IS DISTINCT FROM calc.bank_account_number
        OR op_existing.bank_ifsc_code IS DISTINCT FROM calc.bank_ifsc_code
        OR op_existing.daily_rate IS DISTINCT FROM calc.daily_rate
        OR op_existing.ot_hourly_rate IS DISTINCT FROM calc.ot_hourly_rate
        OR op_existing.work_days IS DISTINCT FROM calc.work_days
        OR op_existing.normal_hours IS DISTINCT FROM calc.normal_hours
        OR op_existing.ot_hours IS DISTINCT FROM calc.ot_hours
        OR op_existing.regular_pay IS DISTINCT FROM calc.regular_pay
        OR op_existing.ot_pay IS DISTINCT FROM calc.ot_pay
        OR op_existing.total_pay IS DISTINCT FROM calc.total_pay
      )
    ORDER BY u.id
  )
  INSERT INTO public.operator_payrolls (
    operator_id,
    payroll_month,
    basic_salary,
    earned_basic,
    working_days,
    attended_days,
    ot_days,
    pl_adjusted,
    total_days,
    attended_amount,
    pl_amount,
    night_travel_days,
    night_travel_amount,
    total_earned,
    loan_deduction,
    additional_balance_salary,
    advance_deduction,
    advance_balance,
    other_deductions,
    pl_used_as_on_date,
    ot_amount,
    gross_pay,
    net_pay,
    paid_reach,
    paid_ss,
    paid_quess,
    balance_pay,
    total_pl_quota,
    pl_balance,
    bank_account_number,
    bank_ifsc_code,
    daily_rate,
    ot_hourly_rate,
    work_days,
    normal_hours,
    ot_hours,
    regular_pay,
    ot_pay,
    total_pay,
    status,
    updated_at
  )
  SELECT
    operator_id,
    payroll_month,
    basic_salary,
    earned_basic,
    working_days,
    attended_days,
    ot_days,
    pl_adjusted,
    total_days,
    attended_amount,
    pl_amount,
    night_travel_days,
    night_travel_amount,
    total_earned,
    loan_deduction,
    additional_balance_salary,
    advance_deduction,
    advance_balance,
    other_deductions,
    pl_used_as_on_date,
    ot_amount,
    gross_pay,
    net_pay,
    paid_reach,
    paid_ss,
    paid_quess,
    balance_pay,
    total_pl_quota,
    pl_balance,
    bank_account_number,
    bank_ifsc_code,
    daily_rate,
    ot_hourly_rate,
    work_days,
    normal_hours,
    ot_hours,
    regular_pay,
    ot_pay,
    total_pay,
    status,
    clock_timestamp()
  FROM computed
  ON CONFLICT (operator_id, payroll_month)
  DO UPDATE SET
    basic_salary = EXCLUDED.basic_salary,
    earned_basic = EXCLUDED.earned_basic,
    working_days = EXCLUDED.working_days,
    attended_days = EXCLUDED.attended_days,
    ot_days = EXCLUDED.ot_days,
    pl_adjusted = EXCLUDED.pl_adjusted,
    total_days = EXCLUDED.total_days,
    attended_amount = EXCLUDED.attended_amount,
    pl_amount = EXCLUDED.pl_amount,
    night_travel_days = EXCLUDED.night_travel_days,
    night_travel_amount = EXCLUDED.night_travel_amount,
    total_earned = EXCLUDED.total_earned,
    loan_deduction = EXCLUDED.loan_deduction,
    additional_balance_salary = EXCLUDED.additional_balance_salary,
    advance_deduction = EXCLUDED.advance_deduction,
    advance_balance = EXCLUDED.advance_balance,
    other_deductions = EXCLUDED.other_deductions,
    pl_used_as_on_date = EXCLUDED.pl_used_as_on_date,
    ot_amount = EXCLUDED.ot_amount,
    gross_pay = EXCLUDED.gross_pay,
    net_pay = EXCLUDED.net_pay,
    paid_reach = EXCLUDED.paid_reach,
    paid_ss = EXCLUDED.paid_ss,
    paid_quess = EXCLUDED.paid_quess,
    balance_pay = EXCLUDED.balance_pay,
    total_pl_quota = EXCLUDED.total_pl_quota,
    pl_balance = EXCLUDED.pl_balance,
    bank_account_number = EXCLUDED.bank_account_number,
    bank_ifsc_code = EXCLUDED.bank_ifsc_code,
    daily_rate = EXCLUDED.daily_rate,
    ot_hourly_rate = EXCLUDED.ot_hourly_rate,
    work_days = EXCLUDED.work_days,
    normal_hours = EXCLUDED.normal_hours,
    ot_hours = EXCLUDED.ot_hours,
    regular_pay = EXCLUDED.regular_pay,
    ot_pay = EXCLUDED.ot_pay,
    total_pay = EXCLUDED.total_pay,
    updated_at = clock_timestamp();

  WITH ordered_ops AS (
    SELECT
      p.id,
      row_number() OVER (ORDER BY u.full_name)::integer AS sl_no,
      u.id AS operator_id,
      u.full_name,
      u.phone,
      u.city,
      u.state,
      to_char(COALESCE(u.doj, u.created_at::date), 'DD-MM-YYYY') AS doj,
      p.basic_salary,
      p.earned_basic,
      p.working_days,
      p.attended_days,
      p.ot_days,
      p.pl_adjusted,
      p.total_days,
      p.attended_amount,
      p.pl_amount,
      p.night_travel_days,
      p.night_travel_amount,
      p.total_earned,
      p.loan_deduction,
      p.additional_balance_salary,
      p.advance_deduction,
      p.advance_balance,
      p.other_deductions,
      p.pl_used_as_on_date,
      p.ot_amount,
      p.gross_pay,
      p.net_pay,
      p.paid_reach,
      p.paid_ss,
      p.paid_quess,
      p.balance_pay,
      p.total_pl_quota,
      p.pl_balance,
      p.bank_account_number,
      p.bank_ifsc_code,
      p.daily_rate,
      p.ot_hourly_rate,
      p.work_days,
      p.normal_hours,
      p.ot_hours,
      p.regular_pay,
      p.ot_pay,
      p.total_pay,
      p.status,
      p.paid_at,
      p.notes
    FROM public.operator_payrolls p
    JOIN public.users u ON u.id = p.operator_id
    WHERE p.payroll_month = v_month_start
      AND u.status = 'active'
    ORDER BY u.full_name
  )
  SELECT jsonb_agg(
    jsonb_build_object(
      'id',                         id,
      'sl_no',                      sl_no,
      'operator_id',                operator_id,
      'full_name',                  full_name,
      'phone',                      phone,
      'city',                       city,
      'state',                      state,
      'doj',                        doj,
      'basic_salary',               basic_salary,
      'earned_basic',               earned_basic,
      'working_days',               working_days,
      'attended_days',              attended_days,
      'ot_days',                    ot_days,
      'pl_adjusted',                pl_adjusted,
      'total_days',                 total_days,
      'attended_amount',            attended_amount,
      'pl_amount',                  pl_amount,
      'night_travel_days',          night_travel_days,
      'night_travel_amount',        night_travel_amount,
      'total_earned',               total_earned,
      'loan_deduction',             loan_deduction,
      'additional_balance_salary',  additional_balance_salary,
      'advance_deduction',          advance_deduction,
      'advance_balance',            advance_balance,
      'other_deductions',           other_deductions,
      'pl_used_as_on_date',         pl_used_as_on_date,
      'ot_amount',                  ot_amount,
      'gross_pay',                  gross_pay,
      'net_pay',                    net_pay,
      'paid_reach',                 paid_reach,
      'paid_ss',                    paid_ss,
      'paid_quess',                 paid_quess,
      'balance_pay',                balance_pay,
      'total_pl_quota',             total_pl_quota,
      'pl_balance',                 pl_balance,
      'bank_account_number',        bank_account_number,
      'bank_ifsc_code',             bank_ifsc_code,
      'daily_rate',                 daily_rate,
      'ot_hourly_rate',             ot_hourly_rate,
      'work_days',                  work_days,
      'normal_hours',               normal_hours,
      'ot_hours',                   ot_hours,
      'regular_pay',                regular_pay,
      'ot_pay',                     ot_pay,
      'total_pay',                  total_pay,
      'status',                     status,
      'paid_at',                    paid_at,
      'notes',                      notes
    )
  )
  INTO v_result
  FROM ordered_ops;

  RETURN COALESCE(v_result, '[]'::jsonb);
END;
$function$;

REVOKE ALL ON FUNCTION public.get_hr_payroll_summary(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_hr_payroll_summary(date) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Attendance Daily Detail & Monthly Summary: IST today + exclude rejected/replaced logs
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_attendance_daily_detail(
  p_employee_id uuid,
  p_year int,
  p_month int,
  p_page int,
  p_page_size int
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
STABLE
AS $$
DECLARE
  v_today date := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_month_start date;
  v_month_end date;
  v_result jsonb;
  v_employee jsonb;
  v_days jsonb;
  v_weekday_rollup jsonb;
  v_summary jsonb;
  v_caller_role text;
  v_safe_page int;
  v_safe_page_size int;
  v_offset int;
  v_total_days int;
BEGIN
  IF auth.role() = 'authenticated' THEN
    SELECT role INTO v_caller_role FROM public.users WHERE id = auth.uid();
    IF v_caller_role = 'operator' AND auth.uid() <> p_employee_id THEN
      RAISE EXCEPTION 'Unauthorized: operators can only view their own attendance' USING ERRCODE = '42501';
    ELSIF v_caller_role IS NOT NULL AND v_caller_role NOT IN ('super_admin', 'admin', 'manager', 'hr', 'supervisor', 'operator') THEN
      RAISE EXCEPTION 'Unauthorized: attendance access denied' USING ERRCODE = '42501';
    END IF;
  END IF;

  v_safe_page := GREATEST(1, COALESCE(p_page, 1));
  v_safe_page_size := GREATEST(1, LEAST(60, COALESCE(p_page_size, 31)));
  v_offset := (v_safe_page - 1) * v_safe_page_size;

  v_month_start := make_date(p_year, p_month, 1);
  v_month_end := (v_month_start + interval '1 month' - interval '1 day')::date;
  v_total_days := EXTRACT(DAY FROM v_month_end)::int;

  SELECT jsonb_build_object(
    'id', u.id,
    'employee_id', COALESCE(u.employee_id, 'EMP-' || SUBSTRING(u.id::text, 1, 8)),
    'full_name', COALESCE(u.full_name, 'Operator'),
    'email', u.email,
    'phone', u.phone,
    'role', COALESCE(u.role, 'operator'),
    'city', u.city,
    'district', u.district,
    'state', u.state,
    'shift_start_time', COALESCE(u.shift_start_time, '06:00:00'::time),
    'shift_end_time', COALESCE(u.shift_end_time, '14:00:00'::time)
  )
  INTO v_employee
  FROM public.users u
  WHERE u.id = p_employee_id;

  IF v_employee IS NULL THEN
    SELECT jsonb_build_object(
      'id', au.id,
      'employee_id', COALESCE(au.raw_user_meta_data->>'employee_id', 'EMP-' || SUBSTRING(au.id::text, 1, 8)),
      'full_name', COALESCE(au.raw_user_meta_data->>'full_name', au.email, 'Operator'),
      'email', au.email,
      'phone', COALESCE(au.raw_user_meta_data->>'phone', au.phone),
      'role', COALESCE(au.raw_user_meta_data->>'role', 'operator'),
      'city', au.raw_user_meta_data->>'city',
      'district', au.raw_user_meta_data->>'district',
      'state', au.raw_user_meta_data->>'state',
      'shift_start_time', '06:00:00'::time,
      'shift_end_time', '14:00:00'::time
    )
    INTO v_employee
    FROM auth.users au
    WHERE au.id = p_employee_id;
  END IF;

  IF v_employee IS NULL THEN
    v_employee := jsonb_build_object(
      'id', p_employee_id,
      'employee_id', 'EMP-' || SUBSTRING(p_employee_id::text, 1, 8),
      'full_name', 'Operator',
      'email', NULL,
      'phone', NULL,
      'role', 'operator',
      'city', NULL,
      'district', NULL,
      'state', NULL,
      'shift_start_time', '06:00:00'::time,
      'shift_end_time', '14:00:00'::time
    );
  END IF;

  WITH calendar AS (
    SELECT d::date AS cal_date,
           EXTRACT(DOW FROM d)::int AS dow
    FROM generate_series(v_month_start, v_month_end, interval '1 day') AS d
  ),
  daily_logs AS (
    SELECT
      mhl.log_date,
      MIN(mhl.start_time) AS punch_in,
      MAX(mhl.end_time) AS punch_out,
      COALESCE(SUM(COALESCE(NULLIF(mhl.normal_working_hours, 0), 8.0)), 0) AS worked_hours,
      COALESCE(SUM(COALESCE(NULLIF(mhl.normal_working_hours, 0), 8.0)), 0) AS normal_hours,
      COALESCE(SUM(mhl.overtime_hours), 0) AS overtime_hours,
      COALESCE(SUM(COALESCE(mhl.breakdown_hours, 0)), 0) AS breakdown_hours,
      COUNT(mhl.id) AS log_count,
      bool_or(mhl.is_breakdown) AS has_breakdown,
      jsonb_agg(
        jsonb_build_object(
          'id', mhl.id,
          'machine_id', mhl.machine_id,
          'machine_code', COALESCE(m.machine_id, ''),
          'machine_name', COALESCE(m.machine_name, m.model, ''),
          'model', COALESCE(m.model, ''),
          'serial_number', COALESCE(m.serial_number, ''),
          'manufacturer', COALESCE(m.manufacturer, ''),
          'shift_code', mhl.shift_code,
          'start_time', mhl.start_time,
          'end_time', mhl.end_time,
          'running_hours', mhl.running_hours,
          'normal_working_hours', COALESCE(NULLIF(mhl.normal_working_hours, 0), 8.0),
          'overtime_hours', mhl.overtime_hours,
          'start_meter', mhl.start_meter,
          'end_meter', mhl.end_meter,
          'is_breakdown', mhl.is_breakdown,
          'location', mhl.location,
          'remarks', mhl.remarks
        ) ORDER BY mhl.start_time ASC
      ) AS entries
    FROM public.machine_hour_logs mhl
    LEFT JOIN public.machines m ON m.id = mhl.machine_id
    WHERE mhl.operator_id = p_employee_id
      AND mhl.log_date BETWEEN v_month_start AND v_month_end
      AND COALESCE(mhl.is_active_slot, true) = true
      AND NOT EXISTS (
        SELECT 1 FROM public.machine_log_reviews mlr
        WHERE mlr.log_id = mhl.id AND mlr.status = 'rejected'
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.machine_hour_logs rep
        WHERE rep.replaces_log_id = mhl.id
      )
    GROUP BY mhl.log_date
  ),
  day_details AS (
    SELECT
      c.cal_date,
      c.dow,
      dl.punch_in,
      dl.punch_out,
      COALESCE(dl.worked_hours, 0) AS worked_hours,
      COALESCE(dl.normal_hours, 0) AS normal_hours,
      COALESCE(dl.overtime_hours, 0) AS overtime_hours,
      COALESCE(dl.breakdown_hours, 0) AS breakdown_hours,
      COALESCE(dl.log_count, 0) AS log_count,
      COALESCE(dl.has_breakdown, false) AS has_breakdown,
      COALESCE(dl.entries, '[]'::jsonb) AS entries,
      CASE
        WHEN dl.normal_hours >= 4 THEN 'PRESENT'
        WHEN dl.normal_hours > 0 THEN 'HALF_DAY'
        WHEN c.dow = 0 THEN 'WEEK_OFF'
        WHEN dl.log_date IS NULL AND c.cal_date >= v_today THEN 'DISABLED'
        ELSE 'ABSENT'
      END AS status
    FROM calendar c
    LEFT JOIN daily_logs dl ON dl.log_date = c.cal_date
  ),
  paged_day_details AS (
    SELECT dd.*
    FROM day_details dd
    ORDER BY dd.cal_date ASC
    LIMIT v_safe_page_size
    OFFSET v_offset
  ),
  aggregated_days AS (
    SELECT jsonb_agg(
      jsonb_build_object(
        'date', to_char(pdd.cal_date, 'YYYY-MM-DD'),
        'dow', pdd.dow,
        'status', pdd.status,
        'punch_in', pdd.punch_in,
        'punch_out', pdd.punch_out,
        'worked_minutes', ROUND(pdd.worked_hours * 60)::int,
        'normal_minutes', ROUND(pdd.normal_hours * 60)::int,
        'overtime_minutes', ROUND(pdd.overtime_hours * 60)::int,
        'breakdown_minutes', ROUND(pdd.breakdown_hours * 60)::int,
        'log_count', pdd.log_count,
        'has_breakdown', pdd.has_breakdown,
        'entries', pdd.entries
      ) ORDER BY pdd.cal_date ASC
    ) AS days_json
    FROM paged_day_details pdd
  ),
  aggregated_rollup AS (
    SELECT jsonb_agg(
      jsonb_build_object(
        'dow', roll.dow,
        'total_days', roll.total_days,
        'present_days', roll.present_days,
        'absent_days', roll.absent_days,
        'half_days', roll.half_days,
        'week_offs', roll.week_offs,
        'disabled_days', roll.disabled_days,
        'avg_worked_minutes', roll.avg_worked_minutes
      ) ORDER BY roll.dow ASC
    ) AS rollup_json
    FROM (
      SELECT
        dd.dow,
        COUNT(*)::int AS total_days,
        COUNT(*) FILTER (WHERE dd.status = 'PRESENT')::int AS present_days,
        COUNT(*) FILTER (WHERE dd.status = 'ABSENT' AND dd.cal_date < v_today)::int AS absent_days,
        COUNT(*) FILTER (WHERE dd.status = 'HALF_DAY')::int AS half_days,
        COUNT(*) FILTER (WHERE dd.status = 'WEEK_OFF')::int AS week_offs,
        COUNT(*) FILTER (WHERE dd.status = 'DISABLED')::int AS disabled_days,
        COALESCE(ROUND(AVG(dd.worked_hours * 60) FILTER (WHERE dd.status NOT IN ('WEEK_OFF', 'DISABLED')))::int, 0) AS avg_worked_minutes
      FROM day_details dd
      GROUP BY dd.dow
    ) roll
  ),
  aggregated_summary AS (
    SELECT jsonb_build_object(
      'payableDays', COALESCE(SUM(CASE WHEN dd.status = 'PRESENT' THEN 1 WHEN dd.status = 'HALF_DAY' THEN 0.5 WHEN dd.status = 'WEEK_OFF' THEN 1 ELSE 0 END), 0),
      'presentDays', COUNT(*) FILTER (WHERE dd.status = 'PRESENT')::int,
      'absentDays', COUNT(*) FILTER (WHERE dd.status = 'ABSENT' AND dd.cal_date < v_today)::int,
      'halfDays', COUNT(*) FILTER (WHERE dd.status = 'HALF_DAY')::int,
      'weekOffs', COUNT(*) FILTER (WHERE dd.status = 'WEEK_OFF')::int,
      'disabledDays', COUNT(*) FILTER (WHERE dd.status = 'DISABLED')::int,
      'totalWorkedMinutes', COALESCE(ROUND(SUM(dd.worked_hours * 60))::int, 0),
      'totalOtMinutes', COALESCE(ROUND(SUM(dd.overtime_hours * 60))::int, 0),
      'totalBreakdownMinutes', COALESCE(ROUND(SUM(dd.breakdown_hours * 60))::int, 0)
    ) AS summary_json
    FROM day_details dd
  )
  SELECT
    ad.days_json,
    ar.rollup_json,
    asu.summary_json
  INTO v_days, v_weekday_rollup, v_summary
  FROM aggregated_days ad
  CROSS JOIN aggregated_rollup ar
  CROSS JOIN aggregated_summary asu;

  v_result := jsonb_build_object(
    'employee', v_employee,
    'year', p_year,
    'month', p_month,
    'page', v_safe_page,
    'pageSize', v_safe_page_size,
    'totalDays', v_total_days,
    'hasMore', (v_safe_page * v_safe_page_size < v_total_days),
    'days', COALESCE(v_days, '[]'::jsonb),
    'weekdayRollup', COALESCE(v_weekday_rollup, '[]'::jsonb),
    'summary', v_summary
  );

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.get_attendance_daily_detail(uuid, int, int, int, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_attendance_daily_detail(uuid, int, int, int, int) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_attendance_monthly_summary(
  p_year integer,
  p_month integer,
  p_role text DEFAULT NULL::text,
  p_search text DEFAULT NULL::text,
  p_status text DEFAULT NULL::text,
  p_page integer DEFAULT 1,
  p_page_size integer DEFAULT 50,
  p_overtime text DEFAULT NULL::text,
  p_state text DEFAULT NULL::text,
  p_sort_by text DEFAULT NULL::text
)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_month_start date;
  v_month_end date;
  v_today date := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_scheduled_days int;
  v_past_scheduled_days int;
  v_d date;
  v_offset int;
  v_clean_search text;
  v_search_tokens text[];
  v_result jsonb;
  v_caller_role text;
BEGIN
  IF auth.role() = 'authenticated' THEN
    SELECT role INTO v_caller_role FROM public.users WHERE id = auth.uid();
    IF v_caller_role = 'operator' THEN
      RAISE EXCEPTION 'Unauthorized: operators cannot access attendance summary roster' USING ERRCODE = '42501';
    ELSIF v_caller_role IS NULL OR v_caller_role NOT IN ('super_admin', 'admin', 'hr', 'manager', 'supervisor') THEN
      RAISE EXCEPTION 'Unauthorized: attendance access denied' USING ERRCODE = '42501';
    END IF;
  END IF;

  v_month_start := make_date(p_year, p_month, 1);
  v_month_end := (v_month_start + interval '1 month' - interval '1 day')::date;
  v_offset := (GREATEST(p_page, 1) - 1) * GREATEST(p_page_size, 1);
  v_clean_search := NULLIF(
    BTRIM(REGEXP_REPLACE(LOWER(COALESCE(p_search, '')), '\s+', ' ', 'g')),
    ''
  );
  IF v_clean_search IS NOT NULL THEN
    v_search_tokens := string_to_array(v_clean_search, ' ');
  END IF;

  v_scheduled_days := 0;
  v_d := v_month_start;
  WHILE v_d <= v_month_end LOOP
    IF EXTRACT(DOW FROM v_d) <> 0 THEN
      v_scheduled_days := v_scheduled_days + 1;
    END IF;
    v_d := v_d + 1;
  END LOOP;

  v_past_scheduled_days := 0;
  IF v_today > v_month_start THEN
    v_d := v_month_start;
    WHILE v_d <= LEAST(v_month_end, (v_today - 1)::date) LOOP
      IF EXTRACT(DOW FROM v_d) <> 0 THEN
        v_past_scheduled_days := v_past_scheduled_days + 1;
      END IF;
      v_d := v_d + 1;
    END LOOP;
  END IF;

  WITH monthly_day_hours AS (
    SELECT
      mhl.operator_id,
      mhl.log_date,
      SUM(COALESCE(NULLIF(mhl.normal_working_hours, 0), 8.0)) AS day_normal_hours,
      SUM(COALESCE(mhl.overtime_hours, 0)) AS day_ot_hours,
      SUM(COALESCE(mhl.breakdown_hours, 0)) AS day_breakdown_hours
    FROM public.machine_hour_logs mhl
    WHERE mhl.operator_id IS NOT NULL
      AND mhl.log_date BETWEEN v_month_start AND v_month_end
      AND COALESCE(mhl.is_active_slot, true) = true
      AND NOT EXISTS (
        SELECT 1 FROM public.machine_log_reviews mlr
        WHERE mlr.log_id = mhl.id AND mlr.status = 'rejected'
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.machine_hour_logs rep
        WHERE rep.replaces_log_id = mhl.id
      )
    GROUP BY mhl.operator_id, mhl.log_date
  ),
  monthly_operator_stats AS (
    SELECT
      mdh.operator_id,
      COUNT(*) FILTER (WHERE mdh.day_normal_hours >= 4)::int AS present_days,
      COUNT(*) FILTER (WHERE mdh.log_date < v_today AND mdh.day_normal_hours >= 4)::int AS past_present_days,
      COUNT(*) FILTER (WHERE mdh.day_normal_hours > 0 AND mdh.day_normal_hours < 4)::int AS half_day_count,
      COALESCE(SUM(mdh.day_normal_hours) * 60, 0)::int AS total_worked_minutes,
      COALESCE(SUM(mdh.day_ot_hours) * 60, 0)::int AS total_ot_minutes,
      COALESCE(SUM(mdh.day_breakdown_hours) * 60, 0)::int AS total_breakdown_minutes
    FROM monthly_day_hours mdh
    GROUP BY mdh.operator_id
  ),
  employee_attendance AS (
    SELECT
      u.id AS employee_id,
      COALESCE(u.employee_id, 'EMP-' || SUBSTRING(u.id::text, 1, 8)) AS emp_code,
      u.full_name,
      u.phone,
      u.role,
      u.city,
      u.state,
      u.shift_start_time,
      u.shift_end_time,
      u.status AS user_status,
      LEAST(COALESCE(logs.present_days, 0), v_scheduled_days)::int AS present_days,
      COALESCE(logs.half_day_count, 0)::int AS half_days,
      GREATEST(v_past_scheduled_days - COALESCE(logs.past_present_days, 0), 0)::int AS absent_days,
      COALESCE(logs.total_worked_minutes, 0)::int AS worked_minutes,
      COALESCE(logs.total_ot_minutes, 0)::int AS overtime_minutes,
      COALESCE(logs.total_breakdown_minutes, 0)::int AS breakdown_minutes,
      CASE
        WHEN COALESCE(logs.present_days, 0) = 0 AND (v_today > v_month_start OR v_past_scheduled_days > 0) THEN 'ABSENT'
        WHEN COALESCE(logs.half_day_count, 0) > 0 THEN 'HALF_DAY'
        ELSE 'PRESENT'
      END AS attendance_status
    FROM public.users u
    LEFT JOIN monthly_operator_stats logs ON logs.operator_id = u.id
    WHERE u.status = 'active'
      AND (
        (p_role IS NULL AND u.role = 'operator') OR
        (p_role = 'all' AND u.role = 'operator') OR
        (p_role IS NOT NULL AND p_role <> 'all' AND u.role = p_role)
      )
      AND (
        v_search_tokens IS NULL
        OR NOT EXISTS (
          SELECT 1
          FROM unnest(v_search_tokens) AS tok
          WHERE POSITION(
            tok IN LOWER(
              CONCAT_WS(
                ' ',
                u.full_name,
                u.employee_id,
                u.phone,
                u.phone_normalized,
                NULLIF(REGEXP_REPLACE(COALESCE(u.phone, ''), '\D', '', 'g'), ''),
                u.city,
                u.state,
                u.role
              )
            )
          ) = 0
        )
      )
      AND (p_state IS NULL OR p_state = '' OR p_state = 'all' OR u.state = p_state)
  ),
  filtered_attendance AS MATERIALIZED (
    SELECT *
    FROM employee_attendance ea
    WHERE (
      p_status IS NULL OR p_status = '' OR p_status = 'all' OR
      (p_status IN ('present', 'PRESENT') AND ea.present_days > 0 AND ea.half_days = 0) OR
      (p_status IN ('absent', 'ABSENT') AND ea.present_days = 0) OR
      (p_status IN ('half_day', 'HALF_DAY') AND ea.half_days > 0) OR
      (p_status = 'has_absences' AND ea.absent_days > 0) OR
      (p_status = 'perfect' AND ea.absent_days = 0 AND ea.present_days > 0) OR
      ea.attendance_status = p_status
    )
    AND (
      p_overtime IS NULL OR p_overtime = '' OR p_overtime = 'all' OR
      (p_overtime = 'with_ot' AND ea.overtime_minutes > 0) OR
      (p_overtime IN ('without_ot', 'no_ot') AND ea.overtime_minutes = 0)
    )
  ),
  kpi_totals AS (
    SELECT
      COUNT(*)::int AS total_employees,
      COUNT(*) FILTER (WHERE present_days > 0 AND half_days = 0)::int AS present_count,
      COUNT(*) FILTER (WHERE absent_days > 0 AND present_days = 0)::int AS absent_count,
      COUNT(*) FILTER (WHERE half_days > 0)::int AS half_day_count,
      COALESCE(SUM(worked_minutes), 0)::int AS total_worked_minutes,
      COALESCE(SUM(overtime_minutes), 0)::int AS total_ot_minutes
    FROM filtered_attendance
  ),
  page_rows AS (
    SELECT
      fa.employee_id,
      fa.full_name,
      fa.phone,
      fa.role,
      fa.city,
      fa.state,
      fa.shift_start_time,
      fa.shift_end_time,
      v_scheduled_days AS scheduled_days,
      fa.present_days,
      fa.half_days,
      fa.absent_days,
      fa.worked_minutes,
      fa.overtime_minutes,
      fa.breakdown_minutes,
      fa.attendance_status AS status,
      ROW_NUMBER() OVER (
        ORDER BY
          CASE WHEN p_sort_by = 'name_asc' THEN fa.full_name END ASC,
          CASE WHEN p_sort_by = 'name_desc' THEN fa.full_name END DESC,
          CASE WHEN p_sort_by = 'present_desc' THEN fa.present_days END DESC,
          CASE WHEN p_sort_by = 'absent_desc' THEN fa.absent_days END DESC,
          CASE WHEN p_sort_by = 'worked_desc' THEN fa.worked_minutes END DESC,
          CASE WHEN p_sort_by = 'ot_desc' THEN fa.overtime_minutes END DESC,
          fa.full_name ASC
      ) AS rn
    FROM filtered_attendance fa
    ORDER BY rn
    LIMIT GREATEST(p_page_size, 1)
    OFFSET v_offset
  )
  SELECT jsonb_build_object(
    'rows', COALESCE((SELECT jsonb_agg(row_to_json(pr)::jsonb - 'rn' ORDER BY pr.rn) FROM page_rows pr), '[]'::jsonb),
    'total', kt.total_employees,
    'page', p_page,
    'pageSize', p_page_size,
    'scheduledDays', v_scheduled_days,
    'kpis', jsonb_build_object(
      'totalEmployees', kt.total_employees,
      'presentCount', kt.present_count,
      'absentCount', kt.absent_count,
      'halfDayCount', kt.half_day_count,
      'totalWorkedMinutes', kt.total_worked_minutes,
      'totalOtMinutes', kt.total_ot_minutes
    )
  )
  INTO v_result
  FROM kpi_totals kt;

  RETURN v_result;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_attendance_monthly_summary(integer, integer, text, text, text, integer, integer, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_attendance_monthly_summary(integer, integer, text, text, text, integer, integer, text, text, text) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Active RPC DEFAULT parameter expressions calibrated to IST
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_operator_entry_context(
  p_operator_id uuid,
  p_target_date date DEFAULT ((NOW() AT TIME ZONE 'Asia/Kolkata')::date),
  p_machine_id uuid DEFAULT NULL::uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  PERFORM public.assert_operations_entry_actor(p_operator_id);
  RETURN public._get_operator_entry_context_impl(p_operator_id, p_target_date, p_machine_id);
END;
$$;

REVOKE ALL ON FUNCTION public.get_operator_entry_context(uuid, date, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_operator_entry_context(uuid, date, uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public._get_today_shift_log_monitor_impl(
  p_actor_id uuid,
  p_log_date date DEFAULT ((NOW() AT TIME ZONE 'Asia/Kolkata')::date),
  p_search text DEFAULT NULL::text,
  p_client_id uuid DEFAULT NULL::uuid,
  p_shift_code text DEFAULT NULL::text,
  p_sort text DEFAULT 'default'::text,
  p_end_date date DEFAULT NULL::date
)
RETURNS TABLE(
  operator_id uuid,
  operator_name text,
  operator_phone text,
  operator_employee_id text,
  machine_id uuid,
  machine_code text,
  machine_serial_number text,
  machine_model text,
  client_id uuid,
  client_code text,
  client_name text,
  client_city text,
  client_shift_type text,
  site_name text,
  current_meter numeric,
  shift_code text,
  shift_name text,
  shift_start time without time zone,
  shift_end time without time zone,
  status text,
  log_id uuid,
  entered_by uuid,
  entered_by_name text,
  entry_source text,
  log_date date,
  start_meter numeric,
  end_meter numeric,
  running_hours numeric,
  remarks text,
  machine_status text,
  machine_health_status text
)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH params AS MATERIALIZED (
    SELECT
      (NOW() AT TIME ZONE 'Asia/Kolkata')::date AS today_ist,
      COALESCE(p_log_date, (NOW() AT TIME ZONE 'Asia/Kolkata')::date) AS start_date,
      LEAST(
        GREATEST(
          COALESCE(p_end_date, COALESCE(p_log_date, (NOW() AT TIME ZONE 'Asia/Kolkata')::date)),
          COALESCE(p_log_date, (NOW() AT TIME ZONE 'Asia/Kolkata')::date)
        ),
        COALESCE(p_log_date, (NOW() AT TIME ZONE 'Asia/Kolkata')::date) + 30
      ) AS end_date,
      COALESCE(
        (SELECT u.role::text FROM public.users u WHERE u.id = p_actor_id)
          IN ('super_admin', 'admin', 'manager'),
        false
      ) AS privileged,
      CASE
        WHEN NULLIF(BTRIM(REGEXP_REPLACE(LOWER(COALESCE(p_search, '')), '\s+', ' ', 'g')), '') IS NULL THEN NULL::text[]
        ELSE string_to_array(
          BTRIM(REGEXP_REPLACE(LOWER(COALESCE(p_search, '')), '\s+', ' ', 'g')),
          ' '
        )
      END AS search_tokens,
      CASE
        WHEN NULLIF(BTRIM(COALESCE(p_shift_code, '')), '') IS NULL THEN NULL
        WHEN LOWER(BTRIM(p_shift_code)) = 'all' THEN NULL
        ELSE UPPER(TRIM(REGEXP_REPLACE(BTRIM(p_shift_code), '^shift\s*', '', 'i')))
      END AS shift_term
  ),
  days AS MATERIALIZED (
    SELECT gs::date AS target_date
    FROM params p,
      generate_series(p.start_date::timestamp, p.end_date::timestamp, interval '1 day') AS gs
  ),
  scope_machines AS MATERIALIZED (
    SELECT m.id
    FROM public.machines m
    CROSS JOIN params p
    WHERE p.privileged
      OR m.current_supervisor_id = p_actor_id
      OR (m.supervisor_ids IS NOT NULL AND m.supervisor_ids @> ARRAY[p_actor_id])
      OR EXISTS (
        SELECT 1 FROM public.client_supervisors cs
        WHERE cs.client_id = m.client_id AND cs.supervisor_id = p_actor_id
      )
  ),
  scope_operators AS MATERIALIZED (
    SELECT u.id AS operator_id
    FROM public.users u
    CROSS JOIN params p
    WHERE p.privileged
      OR EXISTS (SELECT 1 FROM public.user_supervisors us WHERE us.supervisor_id = p_actor_id AND us.user_id = u.id)
      OR u.supervisor_id = p_actor_id
      OR EXISTS (
        SELECT 1
        FROM public.client_operator_assignments coa
        JOIN public.client_supervisors cs ON cs.client_id = coa.client_id
        WHERE coa.operator_id = u.id AND coa.is_active AND cs.supervisor_id = p_actor_id
      )
      OR EXISTS (
        SELECT 1
        FROM public.operator_machine_assignments oma
        JOIN public.machines m ON m.id = oma.machine_id
        WHERE oma.operator_id = u.id
          AND oma.is_active
          AND (m.current_supervisor_id = p_actor_id OR m.supervisor_ids @> ARRAY[p_actor_id])
      )
  ),
  valid_day_logs AS MATERIALIZED (
    SELECT
      l.id,
      l.assignment_id,
      l.machine_id,
      l.operator_id,
      l.shift_code,
      UPPER(TRIM(REGEXP_REPLACE(COALESCE(l.shift_code, ''), '^shift\s*', '', 'i'))) AS shift_code_norm,
      l.entered_by,
      l.entry_source,
      l.log_date,
      l.start_meter,
      l.end_meter,
      l.running_hours,
      l.remarks,
      l.site_id,
      l.client_id,
      l.created_at,
      l.start_time,
      l.end_time
    FROM public.machine_hour_logs l
    CROSS JOIN params p
    WHERE l.log_date BETWEEN p.start_date AND p.end_date
      AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = l.id)
      AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = l.id AND r.status = 'rejected')
  ),
  assignments_on_date AS MATERIALIZED (
    SELECT
      d.target_date,
      oma.id AS assignment_id,
      oma.operator_id,
      oma.machine_id,
      oma.shift_code AS oma_shift_code,
      CASE
        WHEN NULLIF(TRIM(COALESCE(oma.shift_code, '')), '') IS NULL THEN NULL
        ELSE UPPER(TRIM(REGEXP_REPLACE(oma.shift_code, '^shift\s*', '', 'i')))
      END AS oma_shift_norm,
      oma.shift_start_time,
      oma.shift_end_time
    FROM days d
    JOIN public.operator_machine_assignments oma
      ON oma.valid_from <= d.target_date
     AND (oma.valid_to IS NULL OR oma.valid_to >= d.target_date)
     AND (oma.valid_to IS NULL OR oma.valid_from <= oma.valid_to)
    CROSS JOIN params p
    WHERE (
        oma.is_active = true
        OR d.target_date < p.today_ist
        OR EXISTS (
          SELECT 1 FROM valid_day_logs lg
          WHERE lg.assignment_id = oma.id AND lg.log_date = d.target_date
        )
      )
      AND NOT (
        d.target_date >= p.today_ist
        AND oma.valid_from = oma.valid_to
        AND oma.is_active = false
        AND NOT EXISTS (
          SELECT 1 FROM valid_day_logs lg
          WHERE lg.assignment_id = oma.id AND lg.log_date = d.target_date
        )
      )
  ),
  scoped_assignments AS MATERIALIZED (
    SELECT DISTINCT a.assignment_id AS id
    FROM assignments_on_date a
    CROSS JOIN params p
    WHERE p.privileged
      OR a.operator_id IN (SELECT operator_id FROM scope_operators)
      OR a.machine_id IN (SELECT id FROM scope_machines)
  ),
  machines_slim AS MATERIALIZED (
    SELECT
      m.id,
      m.machine_id,
      m.serial_number,
      m.model,
      m.client_id,
      COALESCE(cl.shift_type, 'fixed') AS client_shift_type,
      m.site_id,
      m.city,
      m.hour_meter,
      m.status,
      m.health_status,
      m.current_supervisor_id,
      m.supervisor_ids
    FROM public.machines m
    LEFT JOIN public.clients cl ON cl.id = m.client_id
    WHERE (p_client_id IS NULL OR m.client_id = p_client_id)
  ),
  day_logs AS MATERIALIZED (
    SELECT
      l.id,
      l.assignment_id,
      l.machine_id,
      l.operator_id,
      l.shift_code,
      l.shift_code_norm,
      l.entered_by,
      l.entry_source,
      l.log_date,
      l.start_meter,
      l.end_meter,
      l.running_hours,
      l.remarks,
      l.site_id,
      l.client_id,
      l.created_at,
      l.start_time,
      l.end_time,
      lu.full_name AS log_operator_name,
      lu.phone AS log_operator_phone,
      lu.employee_id AS log_operator_employee_id,
      eu.full_name AS entered_by_name
    FROM valid_day_logs l
    CROSS JOIN params p
    LEFT JOIN public.users lu ON lu.id = l.operator_id
    LEFT JOIN public.users eu ON eu.id = l.entered_by
    WHERE p.privileged
       OR l.operator_id IN (SELECT operator_id FROM scope_operators)
       OR l.machine_id IN (SELECT id FROM scope_machines)
       OR (l.assignment_id IS NOT NULL AND l.assignment_id IN (SELECT id FROM scoped_assignments))
  ),
  roster AS MATERIALIZED (
    SELECT
      a.target_date,
      a.assignment_id,
      a.operator_id,
      a.machine_id,
      CASE WHEN m.client_shift_type = 'variable' THEN NULL::time ELSE a.shift_start_time END AS shift_start_time,
      CASE WHEN m.client_shift_type = 'variable' THEN NULL::time ELSE a.shift_end_time END AS shift_end_time,
      CASE WHEN m.client_shift_type = 'variable' THEN NULL::text ELSE a.oma_shift_code END AS oma_shift_code,
      CASE WHEN m.client_shift_type = 'variable' THEN NULL::text ELSE a.oma_shift_norm END AS oma_shift_norm,
      m.machine_id AS machine_code,
      m.serial_number,
      m.model,
      m.client_id,
      m.client_shift_type,
      m.site_id,
      m.city AS machine_city,
      m.hour_meter AS current_meter,
      m.status AS machine_status,
      m.health_status AS machine_health_status
    FROM assignments_on_date a
    JOIN machines_slim m ON m.id = a.machine_id
    CROSS JOIN params p
    WHERE (
      p.privileged
      OR a.operator_id IN (SELECT operator_id FROM scope_operators)
      OR m.current_supervisor_id = p_actor_id
      OR (m.supervisor_ids IS NOT NULL AND m.supervisor_ids @> ARRAY[p_actor_id])
      OR EXISTS (
        SELECT 1 FROM public.client_supervisors cs
        WHERE cs.client_id = m.client_id AND cs.supervisor_id = p_actor_id
      )
    )
    UNION ALL
    SELECT
      d.target_date,
      NULL::uuid,
      NULL::uuid,
      m.id,
      NULL::time,
      NULL::time,
      CASE WHEN m.client_shift_type = 'variable' THEN NULL::text ELSE 'S1'::text END,
      CASE WHEN m.client_shift_type = 'variable' THEN NULL::text ELSE 'S1'::text END,
      m.machine_id,
      m.serial_number,
      m.model,
      m.client_id,
      m.client_shift_type,
      m.site_id,
      m.city,
      m.hour_meter,
      m.status,
      m.health_status
    FROM days d
    CROSS JOIN machines_slim m
    CROSS JOIN params p
    WHERE (
        m.status IN ('active', 'rented', 'available', 'under_maintenance')
        OR m.health_status IN ('under_maintenance', 'breakdown')
      )
      AND NOT EXISTS (
        SELECT 1 FROM assignments_on_date a
        WHERE a.machine_id = m.id AND a.target_date = d.target_date
      )
      AND (
        p.privileged
        OR m.current_supervisor_id = p_actor_id
        OR (m.supervisor_ids IS NOT NULL AND m.supervisor_ids @> ARRAY[p_actor_id])
        OR EXISTS (
          SELECT 1 FROM public.client_supervisors cs
          WHERE cs.client_id = m.client_id AND cs.supervisor_id = p_actor_id
        )
      )
  ),
  base AS MATERIALIZED (
    SELECT
      COALESCE(ml.operator_id, ml.log_operator_id) AS operator_id,
      COALESCE(u.full_name, ml.log_operator_name, 'Unassigned') AS operator_name,
      COALESCE(u.phone, ml.log_operator_phone) AS operator_phone,
      COALESCE(u.employee_id, ml.log_operator_employee_id) AS operator_employee_id,
      ml.machine_id,
      ml.machine_code,
      ml.serial_number AS machine_serial_number,
      ml.model AS machine_model,
      ml.client_id,
      COALESCE(cl.client_id, cl.code) AS client_code,
      COALESCE(cl.company_name, 'Direct Client') AS client_name,
      COALESCE(cs.city, cl.city, ml.machine_city) AS client_city,
      COALESCE(cl.shift_type, ml.client_shift_type, 'fixed')::text AS client_shift_type,
      COALESCE(cs.site_name, cs.city, cl.city, ml.machine_city) AS site_name,
      COALESCE(ml.end_meter, ml.current_meter) AS current_meter,
      CASE
        WHEN COALESCE(cl.shift_type, ml.client_shift_type, 'fixed') = 'variable' THEN NULL::text
        ELSE COALESCE(ml.log_shift_code, ml.oma_shift_code, 'S1')
      END AS shift_code,
      CASE
        WHEN COALESCE(cl.shift_type, ml.client_shift_type, 'fixed') = 'variable' THEN NULL::text
        ELSE COALESCE('Shift ' || ml.log_shift_code, 'Shift ' || ml.oma_shift_code, 'Shift S1')
      END AS shift_name,
      CASE
        WHEN COALESCE(cl.shift_type, ml.client_shift_type, 'fixed') = 'variable' THEN
          CASE WHEN ml.log_id IS NOT NULL THEN ml.log_start_time ELSE NULL::time END
        ELSE COALESCE(ml.shift_start_time, ml.log_start_time, '06:00:00'::time)
      END AS shift_start,
      CASE
        WHEN COALESCE(cl.shift_type, ml.client_shift_type, 'fixed') = 'variable' THEN
          CASE WHEN ml.log_id IS NOT NULL THEN ml.log_end_time ELSE NULL::time END
        ELSE COALESCE(ml.shift_end_time, ml.log_end_time, '14:00:00'::time)
      END AS shift_end,
      CASE
        WHEN ml.log_id IS NOT NULL THEN 'entered'
        WHEN COALESCE(ml.operator_id, ml.log_operator_id) IS NULL THEN 'unassigned'
        ELSE 'pending'
      END AS status,
      ml.log_id,
      ml.entered_by,
      ml.entered_by_name,
      ml.log_entry_source AS entry_source,
      COALESCE(ml.log_date, ml.target_date) AS log_date,
      ml.start_meter,
      ml.end_meter,
      ml.running_hours,
      ml.remarks,
      ml.machine_status,
      ml.machine_health_status
    FROM (
      SELECT
        r.target_date,
        r.operator_id, r.machine_id, r.oma_shift_code, r.assignment_id,
        r.shift_start_time, r.shift_end_time, r.machine_code, r.serial_number,
        r.model, r.client_id, r.client_shift_type, r.site_id, r.machine_city,
        r.current_meter, r.machine_status, r.machine_health_status,
        l.id AS log_id, l.entered_by, l.entry_source AS log_entry_source, l.log_date,
        l.start_meter, l.end_meter, l.running_hours, l.remarks,
        l.operator_id AS log_operator_id, l.site_id AS log_site_id,
        l.shift_code AS log_shift_code, l.start_time AS log_start_time,
        l.end_time AS log_end_time, l.log_operator_name, l.log_operator_phone,
        l.log_operator_employee_id, l.entered_by_name
      FROM roster r
      LEFT JOIN LATERAL (
        SELECT
          dl.id, dl.entered_by, dl.entry_source, dl.log_date, dl.start_meter, dl.end_meter,
          dl.running_hours, dl.remarks, dl.operator_id, dl.site_id, dl.shift_code,
          dl.start_time, dl.end_time, dl.assignment_id, dl.created_at,
          dl.log_operator_name, dl.log_operator_phone,
          dl.log_operator_employee_id, dl.entered_by_name
        FROM day_logs dl
        WHERE dl.machine_id = r.machine_id
          AND dl.log_date = r.target_date
          AND (
            (r.assignment_id IS NOT NULL AND dl.assignment_id = r.assignment_id)
            OR r.operator_id IS NULL
            OR (
              dl.assignment_id IS NULL
              AND dl.operator_id = r.operator_id
              AND (r.oma_shift_norm IS NULL OR dl.shift_code_norm = r.oma_shift_norm)
            )
          )
        ORDER BY
          CASE
            WHEN r.assignment_id IS NOT NULL AND dl.assignment_id = r.assignment_id THEN 0
            WHEN r.oma_shift_norm IS NOT NULL AND dl.shift_code_norm = r.oma_shift_norm THEN 1
            ELSE 2
          END,
          dl.created_at DESC,
          dl.id DESC
        LIMIT 1
      ) l ON true
      WHERE (p_client_id IS NULL OR r.client_id = p_client_id)
    ) ml
    LEFT JOIN public.users u ON u.id = COALESCE(ml.operator_id, ml.log_operator_id)
    LEFT JOIN public.clients cl ON cl.id = ml.client_id
    LEFT JOIN public.client_sites cs ON cs.id = COALESCE(ml.log_site_id, ml.site_id)
  ),
  extra AS (
    SELECT DISTINCT ON (
      l.log_date,
      l.machine_id,
      CASE
        WHEN COALESCE(cl.shift_type, m.client_shift_type, 'fixed') = 'variable' THEN l.id::text
        ELSE COALESCE(l.shift_code, 'S1')
      END
    )
      l.operator_id,
      COALESCE(l.log_operator_name, 'Unassigned') AS operator_name,
      l.log_operator_phone AS operator_phone,
      l.log_operator_employee_id AS operator_employee_id,
      l.machine_id,
      COALESCE(m.machine_id, 'M/C') AS machine_code,
      m.serial_number AS machine_serial_number,
      m.model AS machine_model,
      COALESCE(l.client_id, m.client_id) AS client_id,
      COALESCE(cl.client_id, cl.code) AS client_code,
      COALESCE(cl.company_name, 'Direct Client') AS client_name,
      COALESCE(cs.city, cl.city, m.city) AS client_city,
      COALESCE(cl.shift_type, m.client_shift_type, 'fixed')::text AS client_shift_type,
      COALESCE(cs.site_name, cs.city, cl.city, m.city) AS site_name,
      m.hour_meter AS current_meter,
      CASE
        WHEN COALESCE(cl.shift_type, m.client_shift_type, 'fixed') = 'variable' THEN NULL::text
        ELSE COALESCE(l.shift_code, 'S1')
      END AS shift_code,
      CASE
        WHEN COALESCE(cl.shift_type, m.client_shift_type, 'fixed') = 'variable' THEN NULL::text
        ELSE COALESCE('Shift ' || l.shift_code, 'Shift S1')
      END AS shift_name,
      CASE
        WHEN COALESCE(cl.shift_type, m.client_shift_type, 'fixed') = 'variable' THEN l.start_time
        ELSE COALESCE(l.start_time, '06:00:00'::time)
      END AS shift_start,
      CASE
        WHEN COALESCE(cl.shift_type, m.client_shift_type, 'fixed') = 'variable' THEN l.end_time
        ELSE COALESCE(l.end_time, '14:00:00'::time)
      END AS shift_end,
      'entered'::text AS status,
      l.id AS log_id,
      l.entered_by,
      l.entered_by_name,
      l.entry_source,
      l.log_date,
      l.start_meter,
      l.end_meter,
      l.running_hours,
      l.remarks,
      m.status AS machine_status,
      m.health_status AS machine_health_status
    FROM day_logs l
    JOIN machines_slim m ON m.id = l.machine_id
    CROSS JOIN params p
    LEFT JOIN public.clients cl ON cl.id = COALESCE(l.client_id, m.client_id)
    LEFT JOIN public.client_sites cs ON cs.id = COALESCE(l.site_id, m.site_id)
    WHERE (p_client_id IS NULL OR l.client_id = p_client_id OR m.client_id = p_client_id)
      AND NOT EXISTS (
        SELECT 1 FROM base b WHERE b.log_id = l.id
      )
      AND (
        COALESCE(cl.shift_type, m.client_shift_type, 'fixed') = 'variable'
        OR NOT EXISTS (
          SELECT 1 FROM base b
          WHERE b.log_date = l.log_date
            AND b.machine_id = l.machine_id
            AND b.shift_code = l.shift_code
            AND b.log_id IS NOT NULL
        )
      )
      AND (
        p.privileged
        OR l.operator_id IN (SELECT operator_id FROM scope_operators)
        OR m.current_supervisor_id = p_actor_id
        OR (m.supervisor_ids IS NOT NULL AND m.supervisor_ids @> ARRAY[p_actor_id])
        OR EXISTS (
          SELECT 1 FROM public.client_supervisors cs
          WHERE cs.client_id = COALESCE(l.client_id, m.client_id) AND cs.supervisor_id = p_actor_id
        )
      )
    ORDER BY
      l.log_date,
      l.machine_id,
      CASE
        WHEN COALESCE(cl.shift_type, m.client_shift_type, 'fixed') = 'variable' THEN l.id::text
        ELSE COALESCE(l.shift_code, 'S1')
      END,
      l.created_at DESC
  ),
  roster_union AS (
    SELECT * FROM base
    UNION ALL
    SELECT * FROM extra
  )
  SELECT
    ru.operator_id,
    ru.operator_name::text,
    ru.operator_phone::text,
    ru.operator_employee_id::text,
    ru.machine_id,
    ru.machine_code::text,
    ru.machine_serial_number::text,
    ru.machine_model::text,
    ru.client_id,
    ru.client_code::text,
    ru.client_name::text,
    ru.client_city::text,
    ru.client_shift_type::text,
    ru.site_name::text,
    ru.current_meter,
    ru.shift_code::text,
    ru.shift_name::text,
    ru.shift_start,
    ru.shift_end,
    ru.status::text,
    ru.log_id,
    ru.entered_by,
    ru.entered_by_name::text,
    ru.entry_source::text,
    ru.log_date,
    ru.start_meter,
    ru.end_meter,
    ru.running_hours,
    ru.remarks::text,
    ru.machine_status::text,
    ru.machine_health_status::text
  FROM roster_union ru
  CROSS JOIN params p
  WHERE (
      p.search_tokens IS NULL
      OR NOT EXISTS (
        SELECT 1
        FROM unnest(p.search_tokens) AS tok
        WHERE POSITION(
          tok IN LOWER(
            CONCAT_WS(
              ' ',
              ru.operator_name,
              ru.operator_phone,
              NULLIF(REGEXP_REPLACE(COALESCE(ru.operator_phone, ''), '\D', '', 'g'), ''),
              ru.operator_employee_id,
              ru.machine_code,
              ru.machine_serial_number,
              ru.machine_model,
              ru.client_name,
              ru.client_code,
              ru.client_city,
              ru.site_name
            )
          )
        ) = 0
      )
    )
    AND (p_client_id IS NULL OR ru.client_id = p_client_id)
    AND (
      p.shift_term IS NULL
      OR (p.shift_term = 'VARIABLE' AND ru.client_shift_type = 'variable' AND ru.shift_code IS NULL)
      OR UPPER(TRIM(REGEXP_REPLACE(COALESCE(ru.shift_code::text, ''), '^shift\s*', '', 'i'))) = p.shift_term
    )
  ORDER BY
    CASE WHEN p.end_date > p.start_date THEN ru.log_date ELSE NULL END DESC NULLS LAST,
    CASE WHEN p_sort = 'time_desc' THEN NULL ELSE ru.shift_start END ASC NULLS LAST,
    CASE WHEN p_sort = 'time_desc' THEN ru.shift_start ELSE NULL END DESC NULLS LAST,
    ru.machine_code ASC,
    ru.shift_code ASC NULLS LAST;
$function$;

CREATE OR REPLACE FUNCTION public._get_today_shift_monitor_summary_impl(
  p_actor_id uuid,
  p_log_date date DEFAULT ((NOW() AT TIME ZONE 'Asia/Kolkata')::date),
  p_client_id uuid DEFAULT NULL::uuid,
  p_end_date date DEFAULT NULL::date
)
RETURNS jsonb
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH params AS MATERIALIZED (
    SELECT
      (NOW() AT TIME ZONE 'Asia/Kolkata')::date AS today_ist,
      COALESCE(p_log_date, (NOW() AT TIME ZONE 'Asia/Kolkata')::date) AS start_date,
      LEAST(
        GREATEST(
          COALESCE(p_end_date, COALESCE(p_log_date, (NOW() AT TIME ZONE 'Asia/Kolkata')::date)),
          COALESCE(p_log_date, (NOW() AT TIME ZONE 'Asia/Kolkata')::date)
        ),
        COALESCE(p_log_date, (NOW() AT TIME ZONE 'Asia/Kolkata')::date) + 30
      ) AS end_date,
      COALESCE(
        (SELECT u.role::text FROM public.users u WHERE u.id = p_actor_id)
          IN ('super_admin', 'admin', 'manager'),
        false
      ) AS privileged
  ),
  days AS MATERIALIZED (
    SELECT gs::date AS target_date
    FROM params p,
      generate_series(p.start_date::timestamp, p.end_date::timestamp, interval '1 day') AS gs
  ),
  scope_machines AS MATERIALIZED (
    SELECT m.id
    FROM public.machines m
    CROSS JOIN params p
    WHERE p.privileged
      OR m.current_supervisor_id = p_actor_id
      OR (m.supervisor_ids IS NOT NULL AND m.supervisor_ids @> ARRAY[p_actor_id])
      OR EXISTS (
        SELECT 1 FROM public.client_supervisors cs
        WHERE cs.client_id = m.client_id AND cs.supervisor_id = p_actor_id
      )
  ),
  scope_operators AS MATERIALIZED (
    SELECT u.id AS operator_id
    FROM public.users u
    CROSS JOIN params p
    WHERE p.privileged
      OR EXISTS (SELECT 1 FROM public.user_supervisors us WHERE us.supervisor_id = p_actor_id AND us.user_id = u.id)
      OR u.supervisor_id = p_actor_id
      OR EXISTS (
        SELECT 1
        FROM public.client_operator_assignments coa
        JOIN public.client_supervisors cs ON cs.client_id = coa.client_id
        WHERE coa.operator_id = u.id AND coa.is_active AND cs.supervisor_id = p_actor_id
      )
      OR EXISTS (
        SELECT 1
        FROM public.operator_machine_assignments oma
        JOIN public.machines m ON m.id = oma.machine_id
        WHERE oma.operator_id = u.id
          AND oma.is_active
          AND (m.current_supervisor_id = p_actor_id OR m.supervisor_ids @> ARRAY[p_actor_id])
      )
  ),
  assignments_on_date AS MATERIALIZED (
    SELECT
      d.target_date,
      oma.id AS assignment_id,
      oma.operator_id,
      oma.machine_id,
      oma.shift_code AS oma_shift_code,
      oma.shift_start_time,
      oma.shift_end_time
    FROM days d
    JOIN public.operator_machine_assignments oma
      ON oma.valid_from <= d.target_date
     AND (oma.valid_to IS NULL OR oma.valid_to >= d.target_date)
     AND (oma.valid_to IS NULL OR oma.valid_from <= oma.valid_to)
    CROSS JOIN params p
    WHERE (
        oma.is_active = true
        OR d.target_date < p.today_ist
        OR EXISTS (
          SELECT 1 FROM public.machine_hour_logs lg
          WHERE lg.assignment_id = oma.id
            AND lg.log_date = d.target_date
            AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = lg.id)
            AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = lg.id AND r.status = 'rejected')
        )
      )
      AND NOT (
        d.target_date >= p.today_ist
        AND oma.valid_from = oma.valid_to
        AND oma.is_active = false
        AND NOT EXISTS (
          SELECT 1 FROM public.machine_hour_logs lg
          WHERE lg.assignment_id = oma.id
            AND lg.log_date = d.target_date
            AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = lg.id)
            AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = lg.id AND r.status = 'rejected')
        )
      )
  ),
  machines_slim AS MATERIALIZED (
    SELECT
      m.id,
      m.client_id,
      COALESCE(cl.shift_type, 'fixed') AS client_shift_type,
      m.status,
      m.health_status,
      m.current_supervisor_id,
      m.supervisor_ids
    FROM public.machines m
    LEFT JOIN public.clients cl ON cl.id = m.client_id
    WHERE (p_client_id IS NULL OR m.client_id = p_client_id)
  ),
  roster AS MATERIALIZED (
    SELECT a.target_date, a.operator_id, a.machine_id, m.status AS machine_status, m.health_status AS machine_health_status
    FROM assignments_on_date a
    JOIN machines_slim m ON m.id = a.machine_id
    CROSS JOIN params p
    WHERE (
      p.privileged
      OR a.operator_id IN (SELECT operator_id FROM scope_operators)
      OR m.current_supervisor_id = p_actor_id
      OR (m.supervisor_ids IS NOT NULL AND m.supervisor_ids @> ARRAY[p_actor_id])
      OR EXISTS (
        SELECT 1 FROM public.client_supervisors cs
        WHERE cs.client_id = m.client_id AND cs.supervisor_id = p_actor_id
      )
    )
    UNION ALL
    SELECT d.target_date, NULL::uuid, m.id, m.status, m.health_status
    FROM days d
    CROSS JOIN machines_slim m
    CROSS JOIN params p
    WHERE (
        m.status IN ('active', 'rented', 'available', 'under_maintenance')
        OR m.health_status IN ('under_maintenance', 'breakdown')
      )
      AND NOT EXISTS (
        SELECT 1 FROM assignments_on_date a
        WHERE a.machine_id = m.id AND a.target_date = d.target_date
      )
      AND (
        p.privileged
        OR m.current_supervisor_id = p_actor_id
        OR (m.supervisor_ids IS NOT NULL AND m.supervisor_ids @> ARRAY[p_actor_id])
        OR EXISTS (
          SELECT 1 FROM public.client_supervisors cs
          WHERE cs.client_id = m.client_id AND cs.supervisor_id = p_actor_id
        )
      )
  ),
  day_keys AS MATERIALIZED (
    SELECT r.log_date, r.machine_id, r.operator_id
    FROM public.machine_day_rollups r
    CROSS JOIN params p
    WHERE r.log_date BETWEEN p.start_date AND p.end_date
      AND r.active_log_count > 0
    GROUP BY r.log_date, r.machine_id, r.operator_id
  ),
  day_machine_keys AS MATERIALIZED (
    SELECT r.log_date, r.machine_id
    FROM public.machine_day_rollups r
    CROSS JOIN params p
    WHERE r.log_date BETWEEN p.start_date AND p.end_date
      AND r.active_log_count > 0
    GROUP BY r.log_date, r.machine_id
  ),
  scored AS MATERIALIZED (
    SELECT
      r.operator_id,
      r.machine_status,
      r.machine_health_status,
      (dk.machine_id IS NOT NULL OR dm.machine_id IS NOT NULL) AS has_log
    FROM roster r
    LEFT JOIN day_keys dk
      ON r.operator_id IS NOT NULL
     AND dk.log_date = r.target_date
     AND dk.machine_id = r.machine_id
     AND dk.operator_id = r.operator_id
    LEFT JOIN day_machine_keys dm
      ON r.operator_id IS NULL
     AND dm.log_date = r.target_date
     AND dm.machine_id = r.machine_id
  )
  SELECT COALESCE(
    jsonb_build_object(
      'total', COUNT(*),
      'entered', COUNT(*) FILTER (WHERE has_log),
      'pending', COUNT(*) FILTER (
        WHERE NOT has_log
          AND operator_id IS NOT NULL
          AND COALESCE(machine_health_status, '') NOT IN ('breakdown', 'under_maintenance')
          AND COALESCE(machine_status, '') <> 'under_maintenance'
      ),
      'unassigned', COUNT(*) FILTER (
        WHERE NOT has_log
          AND operator_id IS NULL
          AND COALESCE(machine_health_status, '') NOT IN ('breakdown', 'under_maintenance')
          AND COALESCE(machine_status, '') <> 'under_maintenance'
      ),
      'breakdown', COUNT(*) FILTER (WHERE machine_health_status = 'breakdown'),
      'maintenance', COUNT(*) FILTER (
        WHERE COALESCE(machine_health_status, '') <> 'breakdown'
          AND (
            machine_health_status = 'under_maintenance'
            OR machine_status = 'under_maintenance'
          )
      )
    ),
    '{"total": 0, "entered": 0, "pending": 0, "unassigned": 0, "breakdown": 0, "maintenance": 0}'::jsonb
  )
  FROM scored;
$function$;

CREATE OR REPLACE FUNCTION public.get_today_shift_monitor_summary(
  p_actor_id uuid,
  p_log_date date DEFAULT ((NOW() AT TIME ZONE 'Asia/Kolkata')::date),
  p_client_id uuid DEFAULT NULL::uuid,
  p_end_date date DEFAULT NULL::date
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_today_ist date := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_start_date date;
  v_end_date date;
BEGIN
  PERFORM public.assert_operations_actor(p_actor_id);

  v_start_date := COALESCE(p_log_date, v_today_ist);
  v_end_date := COALESCE(p_end_date, v_start_date);

  IF v_end_date < v_start_date THEN
    RAISE EXCEPTION 'INVALID_DATE_RANGE: End date (%) cannot precede start date (%).', v_end_date, v_start_date
      USING ERRCODE = '22023';
  END IF;
  IF (v_end_date - v_start_date) > 30 THEN
    RAISE EXCEPTION 'DATE_RANGE_LIMIT_EXCEEDED: Date range cannot exceed 31 days in Shift Monitor.'
      USING ERRCODE = '22023';
  END IF;

  RETURN public._get_today_shift_monitor_summary_impl(p_actor_id, v_start_date, p_client_id, v_end_date);
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_today_shift_log_monitor(
  p_actor_id uuid,
  p_log_date date DEFAULT ((NOW() AT TIME ZONE 'Asia/Kolkata')::date),
  p_search text DEFAULT NULL::text,
  p_client_id uuid DEFAULT NULL::uuid,
  p_shift_code text DEFAULT NULL::text,
  p_sort text DEFAULT 'default'::text,
  p_end_date date DEFAULT NULL::date
)
RETURNS TABLE(
  operator_id uuid, operator_name text, operator_phone text, operator_employee_id text,
  machine_id uuid, machine_code text, machine_serial_number text, machine_model text,
  client_id uuid, client_code text, client_name text, client_city text,
  client_shift_type text, site_name text, current_meter numeric, shift_code text,
  shift_name text, shift_start time without time zone, shift_end time without time zone,
  status text, log_id uuid, entered_by uuid, entered_by_name text, entry_source text,
  log_date date, start_meter numeric, end_meter numeric, running_hours numeric,
  remarks text, machine_status text, machine_health_status text
)
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_today_ist date := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_start_date date;
  v_end_date date;
BEGIN
  PERFORM public.assert_operations_actor(p_actor_id);

  v_start_date := COALESCE(p_log_date, v_today_ist);
  v_end_date := COALESCE(p_end_date, v_start_date);

  IF v_end_date < v_start_date THEN
    RAISE EXCEPTION 'INVALID_DATE_RANGE: End date (%) cannot precede start date (%).', v_end_date, v_start_date
      USING ERRCODE = '22023';
  END IF;
  IF (v_end_date - v_start_date) > 30 THEN
    RAISE EXCEPTION 'DATE_RANGE_LIMIT_EXCEEDED: Date range cannot exceed 31 days in Shift Monitor.'
      USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT *
  FROM public._get_today_shift_log_monitor_impl(
    p_actor_id, v_start_date, p_search, p_client_id, p_shift_code, p_sort, v_end_date
  )
  LIMIT 5000;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_today_shift_log_monitor_export(
  p_actor_id uuid,
  p_log_date date DEFAULT ((NOW() AT TIME ZONE 'Asia/Kolkata')::date),
  p_search text DEFAULT NULL::text,
  p_client_id uuid DEFAULT NULL::uuid,
  p_shift_code text DEFAULT NULL::text,
  p_sort text DEFAULT 'default'::text,
  p_end_date date DEFAULT NULL::date
)
RETURNS TABLE(
  operator_id uuid, operator_name text, operator_phone text, operator_employee_id text,
  machine_id uuid, machine_code text, machine_serial_number text, machine_model text,
  client_id uuid, client_code text, client_name text, client_city text,
  client_shift_type text, site_name text, current_meter numeric, shift_code text,
  shift_name text, shift_start time without time zone, shift_end time without time zone,
  status text, log_id uuid, entered_by uuid, entered_by_name text, entry_source text,
  log_date date, start_meter numeric, end_meter numeric, running_hours numeric,
  remarks text, machine_status text, machine_health_status text
)
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_today_ist date := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_start_date date;
  v_end_date date;
BEGIN
  PERFORM public.assert_operations_actor(p_actor_id);

  v_start_date := COALESCE(p_log_date, v_today_ist);
  v_end_date := COALESCE(p_end_date, v_start_date);

  IF v_end_date < v_start_date THEN
    RAISE EXCEPTION 'INVALID_DATE_RANGE: End date (%) cannot precede start date (%).', v_end_date, v_start_date
      USING ERRCODE = '22023';
  END IF;
  IF (v_end_date - v_start_date) > 30 THEN
    RAISE EXCEPTION 'DATE_RANGE_LIMIT_EXCEEDED: Date range cannot exceed 31 days in Shift Monitor.'
      USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT *
  FROM public._get_today_shift_log_monitor_impl(
    p_actor_id, v_start_date, p_search, p_client_id, p_shift_code, p_sort, v_end_date
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_today_shift_monitor_page(
  p_actor_id uuid,
  p_log_date date DEFAULT ((NOW() AT TIME ZONE 'Asia/Kolkata')::date),
  p_search text DEFAULT NULL::text,
  p_status text DEFAULT 'all'::text,
  p_client_id uuid DEFAULT NULL::uuid,
  p_shift_code text DEFAULT NULL::text,
  p_sort text DEFAULT 'default'::text,
  p_page integer DEFAULT 1,
  p_page_size integer DEFAULT 12,
  p_end_date date DEFAULT NULL::date
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
DECLARE
  v_today_ist date := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_start_date date;
  v_end_date date;
  v_page int;
  v_page_size int;
  v_offset int;
  v_status text;
  v_search text;
  v_search_tokens text[];
  v_shift text;
BEGIN
  PERFORM public.assert_operations_actor(p_actor_id);

  v_start_date := COALESCE(p_log_date, v_today_ist);
  v_end_date := COALESCE(p_end_date, v_start_date);

  IF v_end_date < v_start_date THEN
    RAISE EXCEPTION 'INVALID_DATE_RANGE: End date (%) cannot precede start date (%).', v_end_date, v_start_date
      USING ERRCODE = '22023';
  END IF;
  IF (v_end_date - v_start_date) > 30 THEN
    RAISE EXCEPTION 'DATE_RANGE_LIMIT_EXCEEDED: Date range cannot exceed 31 days in Shift Monitor.'
      USING ERRCODE = '22023';
  END IF;

  v_page := GREATEST(1, COALESCE(p_page, 1));
  v_page_size := GREATEST(1, LEAST(100, COALESCE(p_page_size, 12)));
  v_offset := (v_page - 1) * v_page_size;
  v_status := LOWER(COALESCE(NULLIF(BTRIM(COALESCE(p_status, '')), ''), 'all'));
  v_search := NULLIF(
    BTRIM(REGEXP_REPLACE(LOWER(COALESCE(p_search, '')), '\s+', ' ', 'g')),
    ''
  );
  IF v_search IS NOT NULL THEN
    v_search_tokens := string_to_array(v_search, ' ');
  END IF;
  v_shift := NULLIF(UPPER(TRIM(REGEXP_REPLACE(COALESCE(p_shift_code, ''), '^shift\s*', '', 'i'))), '');

  RETURN (
    WITH day AS MATERIALIZED (
      SELECT *
      FROM public._get_today_shift_log_monitor_impl(
        p_actor_id, v_start_date, NULL, p_client_id, NULL, 'default', v_end_date
      )
    ),
    summary AS (
      SELECT jsonb_build_object(
        'total', COUNT(*),
        'entered', COUNT(*) FILTER (WHERE d.status = 'entered'),
        'pending', COUNT(*) FILTER (
          WHERE d.status = 'pending'
            AND COALESCE(d.machine_health_status, '') NOT IN ('breakdown', 'under_maintenance')
            AND COALESCE(d.machine_status, '') <> 'under_maintenance'
        ),
        'unassigned', COUNT(*) FILTER (
          WHERE d.status = 'unassigned'
            AND COALESCE(d.machine_health_status, '') NOT IN ('breakdown', 'under_maintenance')
            AND COALESCE(d.machine_status, '') <> 'under_maintenance'
        ),
        'breakdown', COUNT(*) FILTER (WHERE d.machine_health_status = 'breakdown'),
        'maintenance', COUNT(*) FILTER (
          WHERE COALESCE(d.machine_health_status, '') <> 'breakdown'
            AND (
              d.machine_health_status = 'under_maintenance'
              OR d.machine_status = 'under_maintenance'
            )
        )
      ) AS s
      FROM day d
    ),
    filtered AS MATERIALIZED (
      SELECT d.*, (COUNT(*) OVER ())::int AS total_count
      FROM day d
      WHERE (
        v_search_tokens IS NULL
        OR NOT EXISTS (
          SELECT 1
          FROM unnest(v_search_tokens) AS tok
          WHERE POSITION(
            tok IN LOWER(
              CONCAT_WS(
                ' ',
                d.operator_name,
                d.operator_phone,
                NULLIF(REGEXP_REPLACE(COALESCE(d.operator_phone, ''), '\D', '', 'g'), ''),
                d.operator_employee_id,
                d.machine_code,
                d.machine_serial_number,
                d.machine_model,
                d.client_name,
                d.client_code,
                d.client_city,
                d.site_name
              )
            )
          ) = 0
        )
      )
      AND (
        v_shift IS NULL
        OR (v_shift = 'VARIABLE' AND d.client_shift_type = 'variable' AND d.shift_code IS NULL)
        OR UPPER(TRIM(REGEXP_REPLACE(COALESCE(d.shift_code, ''), '^shift\s*', '', 'i'))) = v_shift
      )
      AND (
        v_status = 'all'
        OR (v_status = 'entered' AND d.status = 'entered')
        OR (v_status = 'breakdown' AND d.machine_health_status = 'breakdown')
        OR (
          v_status = 'maintenance'
          AND COALESCE(d.machine_health_status, '') <> 'breakdown'
          AND (
            d.machine_health_status = 'under_maintenance'
            OR d.machine_status = 'under_maintenance'
          )
        )
        OR (
          v_status = 'pending'
          AND d.status = 'pending'
          AND COALESCE(d.machine_health_status, '') NOT IN ('breakdown', 'under_maintenance')
          AND COALESCE(d.machine_status, '') <> 'under_maintenance'
        )
        OR (
          v_status = 'unassigned'
          AND d.status = 'unassigned'
          AND COALESCE(d.machine_health_status, '') NOT IN ('breakdown', 'under_maintenance')
          AND COALESCE(d.machine_status, '') <> 'under_maintenance'
        )
      )
    ),
    paged AS (
      SELECT
        f.*,
        ROW_NUMBER() OVER (
          ORDER BY
            CASE WHEN v_end_date > v_start_date THEN f.log_date ELSE NULL END DESC NULLS LAST,
            CASE WHEN p_sort = 'time_desc' THEN f.shift_start ELSE NULL END DESC NULLS LAST,
            CASE WHEN p_sort = 'time_asc' THEN f.shift_start ELSE NULL END ASC NULLS LAST,
            CASE WHEN p_sort = 'machine_asc' THEN f.machine_code ELSE NULL END ASC,
            CASE WHEN p_sort = 'machine_desc' THEN f.machine_code ELSE NULL END DESC,
            CASE
              WHEN p_sort = 'default' AND f.log_id IS NOT NULL THEN 3
              WHEN p_sort = 'default' AND f.machine_health_status IN ('breakdown', 'under_maintenance') THEN 0
              WHEN p_sort = 'default' AND f.operator_id IS NULL THEN 1
              WHEN p_sort = 'default' THEN 2
              ELSE 0
            END,
            f.shift_start ASC NULLS LAST,
            f.machine_code,
            f.shift_code NULLS LAST
        ) AS rn
      FROM filtered f
      ORDER BY rn
      OFFSET v_offset
      LIMIT v_page_size
    )
    SELECT jsonb_build_object(
      'summary', COALESCE(
        (SELECT s FROM summary),
        '{"total": 0, "entered": 0, "pending": 0, "unassigned": 0, "breakdown": 0, "maintenance": 0}'::jsonb
      ),
      'rows', COALESCE(
        (
          SELECT jsonb_agg(
            (to_jsonb(p) - 'total_count' - 'rn')
            || jsonb_build_object('client_machine_type', COALESCE(c.machine_type, 'fixed'))
            ORDER BY p.rn
          )
          FROM paged p
          LEFT JOIN public.clients c ON c.id = p.client_id
        ),
        '[]'::jsonb
      ),
      'total_count', COALESCE((SELECT total_count FROM filtered LIMIT 1), 0),
      'has_more', (v_offset + v_page_size) < COALESCE((SELECT total_count FROM filtered LIMIT 1), 0),
      'page', v_page,
      'page_size', v_page_size
    )
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_today_shift_log_monitor_paginated(
  p_actor_id uuid,
  p_log_date date DEFAULT ((NOW() AT TIME ZONE 'Asia/Kolkata')::date),
  p_search text DEFAULT NULL::text,
  p_status text DEFAULT 'all'::text,
  p_client_id uuid DEFAULT NULL::uuid,
  p_shift_code text DEFAULT NULL::text,
  p_sort text DEFAULT 'default'::text,
  p_page integer DEFAULT 1,
  p_page_size integer DEFAULT 12,
  p_end_date date DEFAULT NULL::date
)
RETURNS jsonb
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT public.get_today_shift_monitor_page(
    p_actor_id, p_log_date, p_search, p_status, p_client_id, p_shift_code, p_sort, p_page, p_page_size, p_end_date
  );
$function$;

REVOKE ALL ON FUNCTION public._get_today_shift_log_monitor_impl(uuid, date, text, uuid, text, text, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._get_today_shift_log_monitor_impl(uuid, date, text, uuid, text, text, date) TO service_role;

REVOKE ALL ON FUNCTION public._get_today_shift_monitor_summary_impl(uuid, date, uuid, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._get_today_shift_monitor_summary_impl(uuid, date, uuid, date) TO service_role;

REVOKE ALL ON FUNCTION public.get_today_shift_log_monitor_export(uuid, date, text, uuid, text, text, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_today_shift_log_monitor_export(uuid, date, text, uuid, text, text, date) TO service_role;

REVOKE ALL ON FUNCTION public.get_today_shift_monitor_summary(uuid, date, uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_today_shift_monitor_summary(uuid, date, uuid, date) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_today_shift_log_monitor(uuid, date, text, uuid, text, text, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_today_shift_log_monitor(uuid, date, text, uuid, text, text, date) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_today_shift_monitor_page(uuid, date, text, text, uuid, text, text, integer, integer, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_today_shift_monitor_page(uuid, date, text, text, uuid, text, text, integer, integer, date) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_today_shift_log_monitor_paginated(uuid, date, text, text, uuid, text, text, integer, integer, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_today_shift_log_monitor_paginated(uuid, date, text, text, uuid, text, text, integer, integer, date) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. Hardened atomic account deletion approval & rejection (FOR UPDATE + pending guard)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.approve_account_deletion_request_atomic(
  p_request_id UUID,
  p_admin_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  v_caller_id UUID;
  v_caller_role TEXT;
  v_caller_name TEXT;
  v_caller_email TEXT;
  v_del_req RECORD;
  v_target_user_id UUID;
  v_target_user RECORD;
  v_final_notes TEXT;
  v_direct_updated INTEGER := 0;
  v_fallback_updated INTEGER := 0;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentication required. Please sign in.');
  END IF;

  v_caller_role := public.current_user_role();
  IF v_caller_role NOT IN ('super_admin', 'admin', 'manager', 'hr') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Permission denied. Only Super Admin, Admin, Manager, and HR can authorize account deletions.');
  END IF;

  SELECT full_name, email INTO v_caller_name, v_caller_email
  FROM public.users WHERE id = v_caller_id;

  SELECT * INTO v_del_req
  FROM public.account_deletion_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    SELECT id, user_id, requester_role as role, status,
           (requested_data->>'email') as email,
           (requested_data->>'full_name') as full_name,
           (requested_data->>'phone') as phone,
           (requested_data->>'reason') as reason
    INTO v_del_req
    FROM public.profile_change_requests
    WHERE id = p_request_id
    FOR UPDATE;
  END IF;

  IF v_del_req.id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Account deletion request not found.');
  END IF;

  IF v_del_req.status <> 'pending' THEN
    RETURN jsonb_build_object('success', false, 'error', format('Request is already %s.', v_del_req.status));
  END IF;

  v_target_user_id := v_del_req.user_id;
  IF v_target_user_id IS NULL AND v_del_req.email IS NOT NULL THEN
    SELECT id INTO v_target_user_id FROM public.users WHERE LOWER(email) = LOWER(v_del_req.email) LIMIT 1;
  END IF;

  IF v_target_user_id IS NOT NULL THEN
    SELECT * INTO v_target_user FROM public.users WHERE id = v_target_user_id;

    IF v_target_user.role = 'super_admin' THEN
      RETURN jsonb_build_object('success', false, 'error', 'Super Administrator accounts cannot be deleted.');
    END IF;

    IF v_target_user_id = v_caller_id THEN
      RETURN jsonb_build_object('success', false, 'error', 'You cannot approve your own account deletion request.');
    END IF;

    IF v_caller_role IN ('manager', 'hr') AND v_target_user.role IN ('super_admin', 'admin') THEN
      RETURN jsonb_build_object('success', false, 'error', 'Permission denied. Only Super Admins and Admins can authorize deletions for management accounts.');
    END IF;
  END IF;

  v_final_notes := COALESCE(NULLIF(TRIM(p_admin_notes), ''), 'Approved by administrator. Account de-provisioned.');

  UPDATE public.account_deletion_requests
  SET status = 'approved',
      admin_notes = v_final_notes,
      reviewed_by = v_caller_id,
      reviewed_at = NOW(),
      updated_at = NOW()
  WHERE id = p_request_id
    AND status = 'pending';
  GET DIAGNOSTICS v_direct_updated = ROW_COUNT;

  UPDATE public.profile_change_requests
  SET status = 'approved',
      reviewed_by = v_caller_id,
      reviewed_at = NOW(),
      updated_at = NOW()
  WHERE id = p_request_id
    AND status = 'pending';
  GET DIAGNOSTICS v_fallback_updated = ROW_COUNT;

  IF (v_direct_updated + v_fallback_updated) = 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Request is no longer pending.');
  END IF;

  IF v_target_user_id IS NOT NULL THEN
    UPDATE public.users
    SET status = 'inactive',
        aadhaar_number = NULL,
        license_number = NULL,
        supervisor_id = NULL,
        updated_at = NOW()
    WHERE id = v_target_user_id;

    UPDATE public.operator_machine_assignments
    SET is_active = false,
        ended_at = NOW(),
        ended_by = v_caller_id,
        end_reason = 'account_deleted',
        updated_at = NOW()
    WHERE operator_id = v_target_user_id
      AND is_active = true;

    UPDATE public.machines
    SET current_operator_id = NULL
    WHERE current_operator_id = v_target_user_id;

    UPDATE public.machines
    SET operator_ids = array_remove(operator_ids, v_target_user_id)
    WHERE v_target_user_id = ANY(operator_ids);

    UPDATE public.machines
    SET current_supervisor_id = NULL
    WHERE current_supervisor_id = v_target_user_id;

    UPDATE public.machines
    SET supervisor_ids = array_remove(supervisor_ids, v_target_user_id)
    WHERE v_target_user_id = ANY(supervisor_ids);
  END IF;

  INSERT INTO public.audit_logs (
    user_id,
    action,
    entity_type,
    entity_id,
    details,
    metadata,
    created_at
  ) VALUES (
    v_caller_id,
    'user.account_deleted',
    'account_deletion_request',
    p_request_id::text,
    to_jsonb(format('Account deletion for %s (%s) approved by %s', COALESCE(v_del_req.full_name, v_del_req.email), COALESCE(v_del_req.role, 'user'), v_caller_name)),
    jsonb_build_object(
      'request_id', p_request_id,
      'target_user_id', v_target_user_id,
      'target_email', v_del_req.email,
      'target_name', v_del_req.full_name,
      'admin_notes', v_final_notes,
      'approved_by_id', v_caller_id,
      'approved_by_name', v_caller_name,
      'approved_by_email', v_caller_email,
      'approved_by_role', v_caller_role
    ),
    NOW()
  );

  RETURN jsonb_build_object(
    'success', true,
    'message', format('Account deletion for %s has been approved.', COALESCE(v_del_req.full_name, v_del_req.email)),
    'user_id', v_target_user_id
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.reject_account_deletion_request_atomic(
  p_request_id UUID,
  p_admin_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  v_caller_id UUID;
  v_caller_role TEXT;
  v_caller_name TEXT;
  v_caller_email TEXT;
  v_del_req RECORD;
  v_final_notes TEXT;
  v_direct_updated INTEGER := 0;
  v_fallback_updated INTEGER := 0;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentication required. Please sign in.');
  END IF;

  v_caller_role := public.current_user_role();
  IF v_caller_role NOT IN ('super_admin', 'admin', 'manager', 'hr') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Permission denied. Only Super Admin, Admin, Manager, and HR can decline deletion requests.');
  END IF;

  SELECT full_name, email INTO v_caller_name, v_caller_email
  FROM public.users WHERE id = v_caller_id;

  SELECT * INTO v_del_req
  FROM public.account_deletion_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    SELECT id, user_id, requester_role as role, status,
           (requested_data->>'email') as email,
           (requested_data->>'full_name') as full_name,
           (requested_data->>'phone') as phone,
           (requested_data->>'reason') as reason
    INTO v_del_req
    FROM public.profile_change_requests
    WHERE id = p_request_id
    FOR UPDATE;
  END IF;

  IF v_del_req.id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Account deletion request not found.');
  END IF;

  IF v_del_req.status <> 'pending' THEN
    RETURN jsonb_build_object('success', false, 'error', format('Request is already %s.', v_del_req.status));
  END IF;

  v_final_notes := COALESCE(NULLIF(TRIM(p_admin_notes), ''), 'Request declined by administrator.');

  UPDATE public.account_deletion_requests
  SET status = 'rejected',
      admin_notes = v_final_notes,
      reviewed_by = v_caller_id,
      reviewed_at = NOW(),
      updated_at = NOW()
  WHERE id = p_request_id
    AND status = 'pending';
  GET DIAGNOSTICS v_direct_updated = ROW_COUNT;

  UPDATE public.profile_change_requests
  SET status = 'rejected',
      rejection_reason = v_final_notes,
      reviewed_by = v_caller_id,
      reviewed_at = NOW(),
      updated_at = NOW()
  WHERE id = p_request_id
    AND status = 'pending';
  GET DIAGNOSTICS v_fallback_updated = ROW_COUNT;

  IF (v_direct_updated + v_fallback_updated) = 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Request is no longer pending.');
  END IF;

  INSERT INTO public.audit_logs (
    user_id,
    action,
    entity_type,
    entity_id,
    details,
    metadata,
    created_at
  ) VALUES (
    v_caller_id,
    'user.account_deletion_rejected',
    'account_deletion_request',
    p_request_id::text,
    to_jsonb(format('Account deletion for %s declined by %s', COALESCE(v_del_req.full_name, v_del_req.email), v_caller_name)),
    jsonb_build_object(
      'request_id', p_request_id,
      'target_email', v_del_req.email,
      'target_name', v_del_req.full_name,
      'admin_notes', v_final_notes,
      'rejected_by_id', v_caller_id,
      'rejected_by_name', v_caller_name,
      'rejected_by_email', v_caller_email,
      'rejected_by_role', v_caller_role
    ),
    NOW()
  );

  RETURN jsonb_build_object(
    'success', true,
    'message', format('Account deletion request for %s has been declined.', COALESCE(v_del_req.full_name, v_del_req.email))
  );
END;
$$;

REVOKE ALL ON FUNCTION public.approve_account_deletion_request_atomic(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_account_deletion_request_atomic(UUID, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.reject_account_deletion_request_atomic(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reject_account_deletion_request_atomic(UUID, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
