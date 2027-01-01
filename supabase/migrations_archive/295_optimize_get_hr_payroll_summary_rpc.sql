-- Migration 295: Optimize public.get_hr_payroll_summary for single-pass aggregation
-- and zero no-op row locks on repeated/concurrent /payroll reads.
-- Applies cleanly to Development DB (vlmxciuogczumumrwyot).

CREATE INDEX IF NOT EXISTS idx_mhl_log_date_operator_payroll
  ON public.machine_hour_logs (log_date, operator_id)
  INCLUDE (normal_working_hours, overtime_hours);

CREATE OR REPLACE FUNCTION public.get_hr_payroll_summary(
  p_payroll_month date DEFAULT (date_trunc('month'::text, (CURRENT_DATE)::timestamp with time zone))::date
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

  v_month_start := date_trunc('month', p_payroll_month)::date;
  v_month_end   := (v_month_start + interval '1 month' - interval '1 day')::date;
  v_prev_start  := (v_month_start - interval '1 month')::date;
  v_prev_end    := (v_month_start - interval '1 day')::date;
  v_ot_start    := (v_month_start - interval '2 months')::date;
  v_ot_end      := (v_prev_start - interval '1 day')::date;

  -- Single-pass aggregation across [v_ot_start, v_month_end] + no-op write skipping
  -- so concurrent /payroll page loads do not contend on unchanged operator_payrolls rows.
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
