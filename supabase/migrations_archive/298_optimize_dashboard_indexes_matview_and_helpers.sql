-- =============================================================================
-- Migration 298: Optimize Dashboard RPCs (Single-Pass CTEs, SARGABLE Bounds,
-- Concurrent Matview Refresh & Covering Indexes)
-- =============================================================================
-- Preserves 100% identical JSONB contracts & RBAC/security guards while
-- collapsing ~30-48 repeated timeframe table scans per dashboard RPC load
-- down to single materialized passes over SARGABLE date/timestamptz ranges.
-- =============================================================================

-- 1. Targeted Covering Indexes for Dashboard Analytics
-- -----------------------------------------------------------------------------
-- Covers all audit dashboard queries (trend, categories, severity, active_uids)
-- via Index-Only Scan without visiting audit_logs heap pages.
CREATE INDEX IF NOT EXISTS idx_audit_logs_dash_cover
  ON public.audit_logs (created_at DESC)
  INCLUDE (severity, category, user_id);

-- Covers HR & Admin document verification breakdown and pending count.
CREATE INDEX IF NOT EXISTS idx_user_documents_dash_status
  ON public.user_documents (verification_status)
  INCLUDE (verified_at, updated_at, created_at);

-- Covers profile change request timeframe aggregations cleanly.
CREATE INDEX IF NOT EXISTS idx_profile_change_requests_dash_created
  ON public.profile_change_requests (created_at DESC)
  INCLUDE (status);

-- Covers approval requests timeframe breakdown and live pending counts.
CREATE INDEX IF NOT EXISTS idx_approval_requests_dash_cover
  ON public.approval_requests (status, type_key)
  INCLUDE (decided_at, updated_at, created_at);

-- Covers job applications timeframe counts when deleted_at IS NULL.
CREATE INDEX IF NOT EXISTS idx_job_applications_dash_active
  ON public.job_applications (created_at DESC)
  INCLUDE (status)
  WHERE (deleted_at IS NULL);

-- Covers job postings active open roles check.
CREATE INDEX IF NOT EXISTS idx_job_postings_dash_published
  ON public.job_postings (published_at, apply_by)
  WHERE (status = 'published' AND deleted_at IS NULL);

-- 2. Fix UTC Date Drift in dashboard_global_metrics_live() + Enable CONCURRENTLY
--    Refresh on public.dashboard_global_metrics
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.dashboard_global_metrics_live()
 RETURNS TABLE(
   total_users integer,
   active_machines integer,
   total_machines integer,
   rented_machines integer,
   spare_machines integer,
   breakdown_machines integer,
   total_clients integer,
   active_assignments integer,
   today_logs integer,
   today_hours numeric,
   today_breakdowns integer,
   today_overtime integer,
   audit_actions_today integer,
   active_operators integer,
   pending_profile_changes integer,
   open_roles integer,
   new_applications integer
 )
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH ist AS (
    SELECT
      (NOW() AT TIME ZONE 'Asia/Kolkata')::date AS today_ist,
      (((NOW() AT TIME ZONE 'Asia/Kolkata')::date)::timestamp AT TIME ZONE 'Asia/Kolkata') AS today_start_ts
  ),
  mh AS (
    SELECT
      (count(*))::int AS c_total,
      (count(*) FILTER (WHERE (health_status = 'active' OR status = 'active')
                          AND (status IS NULL OR status <> 'inactive')))::int AS c_active,
      (count(*) FILTER (WHERE status = 'rented'))::int AS c_rented,
      (count(*) FILTER (WHERE health_status = 'spare'))::int AS c_spare,
      (count(*) FILTER (WHERE health_status = 'breakdown'))::int AS c_breakdown
    FROM public.machines
  ),
  ld AS (
    SELECT
      (count(*))::int AS c_logs,
      COALESCE(sum(running_hours), 0) AS c_hours,
      (count(*) FILTER (WHERE is_breakdown))::int AS c_break,
      (count(*) FILTER (WHERE overtime_hours > 0))::int AS c_ot
    FROM public.machine_hour_logs, ist
    WHERE log_date = ist.today_ist
  ),
  us AS (
    SELECT
      (count(*))::int AS c_active,
      (count(*) FILTER (WHERE role = 'operator'))::int AS c_operators
    FROM public.users
    WHERE status = 'active'
  )
  SELECT
    us.c_active,
    mh.c_active, mh.c_total, mh.c_rented, mh.c_spare, mh.c_breakdown,
    (SELECT (count(*))::int FROM public.clients WHERE status = 'active' AND deleted_at IS NULL),
    (SELECT (count(*))::int FROM public.operator_machine_assignments WHERE is_active = true),
    ld.c_logs, ld.c_hours, ld.c_break, ld.c_ot,
    (SELECT (count(*))::int FROM public.audit_logs, ist WHERE created_at >= ist.today_start_ts),
    us.c_operators,
    (SELECT (count(*))::int FROM public.profile_change_requests WHERE status = 'pending'),
    (SELECT (count(*))::int FROM public.job_postings, ist
      WHERE status = 'published' AND deleted_at IS NULL
        AND published_at <= now()
        AND (apply_by IS NULL OR apply_by >= ist.today_ist)),
    (SELECT (count(*))::int FROM public.job_applications WHERE status = 'new' AND deleted_at IS NULL)
  FROM mh, ld, us;
$function$;

REVOKE ALL ON FUNCTION public.dashboard_global_metrics_live() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dashboard_global_metrics_live() TO service_role;

DROP MATERIALIZED VIEW IF EXISTS public.dashboard_global_metrics;

CREATE MATERIALIZED VIEW public.dashboard_global_metrics AS
  SELECT 1 AS singleton_id, g.*, now() AS refreshed_at
  FROM public.dashboard_global_metrics_live() AS g
  WITH DATA;

CREATE UNIQUE INDEX IF NOT EXISTS uq_dashboard_global_metrics_singleton
  ON public.dashboard_global_metrics (singleton_id);

REVOKE ALL ON public.dashboard_global_metrics FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.dashboard_global_metrics TO service_role;

COMMENT ON MATERIALIZED VIEW public.dashboard_global_metrics IS
  'Read model for global role dashboards. Refreshed concurrently every minute by pg_cron job dashboard_global_metrics_refresh.';

DO $cron$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'dashboard_global_metrics_refresh') THEN
      PERFORM cron.unschedule('dashboard_global_metrics_refresh');
    END IF;
    PERFORM cron.schedule(
      'dashboard_global_metrics_refresh',
      '* * * * *',
      'REFRESH MATERIALIZED VIEW CONCURRENTLY public.dashboard_global_metrics'
    );
  END IF;
END
$cron$;

-- 3. Make Helper Functions SARGABLE Where Called Directly
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._dash_audit_trend_by_timeframe(p_tf text DEFAULT 'month'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_tf text := lower(COALESCE(p_tf, 'month'));
  v_today date := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_today_start timestamptz := (v_today::timestamp AT TIME ZONE 'Asia/Kolkata');
  v_res jsonb;
BEGIN
  IF v_tf = '1d' THEN
    WITH slots(slot_idx, label) AS (
      VALUES
        (0, '12a'), (1, '3a'), (2, '6a'), (3, '9a'),
        (4, '12p'), (5, '3p'), (6, '6p'), (7, '9p')
    ),
    agg AS (
      SELECT
        LEAST(GREATEST(FLOOR(EXTRACT(HOUR FROM (al.created_at AT TIME ZONE 'Asia/Kolkata')) / 3)::int, 0), 7) AS slot_idx,
        COUNT(*)::int AS events
      FROM public.audit_logs al
      WHERE al.created_at >= v_today_start
        AND al.created_at < (v_today_start + interval '1 day')
      GROUP BY 1
    )
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'date', to_char(v_today, 'YYYY-MM-DD') || 'T' || lpad((s.slot_idx * 3)::text, 2, '0'),
          'label', s.label,
          'events', COALESCE(a.events, 0)
        )
        ORDER BY s.slot_idx ASC
      ),
      '[]'::jsonb
    ) INTO v_res
    FROM slots s
    LEFT JOIN agg a ON a.slot_idx = s.slot_idx;
    RETURN v_res;
  ELSIF v_tf = 'year' THEN
    WITH start_m AS (
      SELECT (date_trunc('month', v_today)::date - interval '11 months')::date AS m_start
    ),
    months AS (
      SELECT generate_series(sm.m_start, date_trunc('month', v_today)::date, interval '1 month')::date AS m
      FROM start_m sm
    ),
    agg AS (
      SELECT
        date_trunc('month', (al.created_at AT TIME ZONE 'Asia/Kolkata'))::date AS m,
        COUNT(*)::int AS events
      FROM public.audit_logs al, start_m sm
      WHERE al.created_at >= (sm.m_start::timestamp AT TIME ZONE 'Asia/Kolkata')
      GROUP BY 1
    )
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'date', to_char(m.m, 'YYYY-MM'),
          'label', to_char(m.m, 'Mon ''YY'),
          'events', COALESCE(a.events, 0)
        )
        ORDER BY m.m ASC
      ),
      '[]'::jsonb
    ) INTO v_res
    FROM months m
    LEFT JOIN agg a ON a.m = m.m;
    RETURN v_res;
  ELSE
    RETURN public._dash_audit_trend(CASE WHEN v_tf = 'week' THEN 7 ELSE 30 END);
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public._dash_audit_trend_by_timeframe(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._dash_audit_trend_by_timeframe(text) TO service_role;

CREATE OR REPLACE FUNCTION public._dash_profile_requests_by_timeframe(p_tf text DEFAULT 'month'::text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH bounds AS (
    SELECT (((NOW() AT TIME ZONE 'Asia/Kolkata')::date - GREATEST(public._dash_tf_days(p_tf) - 1, 0))::timestamp AT TIME ZONE 'Asia/Kolkata') AS start_ts
  ),
  counts AS (
    SELECT COALESCE(p.status, 'pending') AS status_key, COUNT(*)::int AS cnt
    FROM public.profile_change_requests p, bounds b
    WHERE p.created_at >= b.start_ts
    GROUP BY 1
  ),
  meta(status_key, label, tone, sort_ord) AS (
    VALUES
      ('pending',  'Pending',  'warning', 1),
      ('approved', 'Approved', 'success', 2),
      ('rejected', 'Rejected', 'error',   3)
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'key', m.status_key,
        'label', m.label,
        'value', COALESCE(c.cnt, 0),
        'tone', m.tone
      )
      ORDER BY m.sort_ord
    ),
    '[]'::jsonb
  )
  FROM meta m
  LEFT JOIN counts c ON c.status_key = m.status_key;
$function$;

REVOKE ALL ON FUNCTION public._dash_profile_requests_by_timeframe(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._dash_profile_requests_by_timeframe(text) TO service_role;

CREATE OR REPLACE FUNCTION public._dash_hr_hiring_pipeline_by_timeframe(p_tf text DEFAULT 'month'::text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH bounds AS (
    SELECT (((NOW() AT TIME ZONE 'Asia/Kolkata')::date - GREATEST(public._dash_tf_days(p_tf) - 1, 0))::timestamp AT TIME ZONE 'Asia/Kolkata') AS start_ts
  ),
  counts AS (
    SELECT COALESCE(ja.status, 'new') AS stage_key, COUNT(*)::int AS cnt
    FROM public.job_applications ja, bounds b
    WHERE ja.deleted_at IS NULL
      AND ja.created_at >= b.start_ts
    GROUP BY 1
  ),
  meta(stage_key, label, tone, sort_ord) AS (
    VALUES
      ('new',         'New',         'info',    1),
      ('screening',   'Screening',   'primary', 2),
      ('shortlisted', 'Shortlisted', 'violet',  3),
      ('interview',   'Interview',   'warning', 4),
      ('offered',     'Offered',     'primary', 5),
      ('hired',       'Hired',       'success', 6),
      ('rejected',    'Rejected',    'error',   7)
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'key', m.stage_key,
        'label', m.label,
        'value', COALESCE(c.cnt, 0),
        'tone', m.tone
      )
      ORDER BY m.sort_ord
    ) FILTER (WHERE COALESCE(c.cnt, 0) > 0),
    '[]'::jsonb
  )
  FROM meta m
  LEFT JOIN counts c ON c.stage_key = m.stage_key;
$function$;

REVOKE ALL ON FUNCTION public._dash_hr_hiring_pipeline_by_timeframe(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._dash_hr_hiring_pipeline_by_timeframe(text) TO service_role;

