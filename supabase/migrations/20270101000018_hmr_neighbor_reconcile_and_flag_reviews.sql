-- =============================================================================
-- Migration: 20270101000018_hmr_neighbor_reconcile_and_flag_reviews
-- Target: Development (vlmxciuogczumumrwyot)
--
-- 1. Automatic chronological neighbor continuity flag reconciliation
--    (`_remove_machine_log_review_flags`, `_reconcile_hmr_continuity_neighbors`,
--     `trg_reconcile_hmr_continuity_on_mhl`, `trg_cleanup_empty_machine_log_review`)
--    so filling out-of-order / missing shifts (e.g. Shift C -> Shift A -> Shift B
--    20 days later) automatically clears resolved `hmr_continuity_gap` flags on
--    adjacent shifts and re-flags downstream shifts on edit/delete/reject.
-- 2. Harden `review_machine_log` caller validation and ensure empty unreviewed
--    `flagged` rows are removed instead of orphaned with `{}` reasons.
-- =============================================================================

SET LOCAL lock_timeout = '15s';

-- ---------------------------------------------------------------------------
-- 1. Clean Flag Removal & Neighbor Reconciliation Helpers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._remove_machine_log_review_flags(
  p_log_id uuid,
  p_reasons_to_remove text[]
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_status    text;
  v_rev_by    uuid;
  v_remaining text[];
BEGIN
  IF p_log_id IS NULL OR p_reasons_to_remove IS NULL OR array_length(p_reasons_to_remove, 1) IS NULL THEN
    RETURN;
  END IF;

  SELECT r.status,
         r.reviewed_by,
         COALESCE((
           SELECT ARRAY_AGG(x ORDER BY x)
           FROM unnest(COALESCE(r.flagged_reasons, '{}'::text[])) AS x
           WHERE NOT (x = ANY(p_reasons_to_remove))
         ), '{}'::text[])
  INTO v_status, v_rev_by, v_remaining
  FROM public.machine_log_reviews r
  WHERE r.log_id = p_log_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF v_status = 'flagged' AND v_rev_by IS NULL AND COALESCE(array_length(v_remaining, 1), 0) = 0 THEN
    DELETE FROM public.machine_log_reviews
    WHERE log_id = p_log_id AND status = 'flagged' AND reviewed_by IS NULL;
  ELSE
    UPDATE public.machine_log_reviews
    SET flagged_reasons = v_remaining,
        updated_at = NOW()
    WHERE log_id = p_log_id;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public._reconcile_hmr_continuity_neighbors(
  p_machine_id uuid,
  p_touched_ids uuid[] DEFAULT NULL,
  p_anchor_timestamps timestamp with time zone[] DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_rec RECORD;
BEGIN
  IF p_machine_id IS NULL THEN
    RETURN;
  END IF;

  FOR v_rec IN
    WITH active_logs AS (
      SELECT
        l.id,
        l.log_date,
        l.start_meter,
        l.end_meter,
        l.created_at,
        COALESCE(
          l.start_datetime,
          (l.log_date::text || ' ' || COALESCE(l.start_time, '00:00:00')::text)::timestamp AT TIME ZONE 'Asia/Kolkata'
        ) AS eff_start_ts,
        COALESCE(
          l.end_datetime,
          (COALESCE(l.end_date, l.log_date)::text || ' ' || COALESCE(l.end_time, '00:00:00')::text)::timestamp AT TIME ZONE 'Asia/Kolkata'
        ) AS eff_end_ts,
        r.status AS rev_status,
        COALESCE(r.flagged_reasons, '{}'::text[]) AS rev_reasons
      FROM public.machine_hour_logs l
      LEFT JOIN public.machine_log_reviews r ON r.log_id = l.id
      WHERE l.machine_id = p_machine_id
        AND COALESCE(l.is_active_slot, true) = true
        AND l.start_meter IS NOT NULL
        AND l.end_meter IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = l.id)
        AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews rej WHERE rej.log_id = l.id AND rej.status = 'rejected')
    ),
    ordered AS (
      SELECT
        a.*,
        LAG(a.id) OVER w AS prev_id,
        LAG(a.end_meter) OVER w AS prev_end_meter,
        LEAD(a.id) OVER w AS next_id,
        LEAD(a.start_meter) OVER w AS next_start_meter
      FROM active_logs a
      WINDOW w AS (
        ORDER BY a.eff_start_ts ASC, a.eff_end_ts ASC, a.log_date ASC, a.created_at ASC, a.id ASC
      )
    ),
    downstream_targets AS (
      SELECT DISTINCT nxt.id
      FROM unnest(COALESCE(p_anchor_timestamps, '{}'::timestamptz[])) AS anch(ts)
      CROSS JOIN LATERAL (
        SELECT o2.id
        FROM ordered o2
        WHERE o2.eff_start_ts >= anch.ts
          AND (p_touched_ids IS NULL OR NOT (o2.id = ANY(p_touched_ids)))
        ORDER BY o2.eff_start_ts ASC, o2.eff_end_ts ASC, o2.log_date ASC, o2.created_at ASC, o2.id ASC
        LIMIT 1
      ) nxt
      UNION
      SELECT DISTINCT o3.next_id AS id
      FROM ordered o3
      WHERE p_touched_ids IS NOT NULL
        AND o3.id = ANY(p_touched_ids)
        AND o3.next_id IS NOT NULL
        AND NOT (o3.next_id = ANY(p_touched_ids))
    ),
    evaluated AS (
      SELECT
        o.id,
        o.rev_status,
        o.rev_reasons,
        (p_touched_ids IS NOT NULL AND o.id = ANY(p_touched_ids)) AS is_touched,
        (o.id IN (SELECT dt.id FROM downstream_targets dt)) AS is_downstream_target,
        (o.prev_end_meter IS NOT NULL AND ABS(o.start_meter - o.prev_end_meter) > 0.05) AS has_left_gap,
        (
          o.next_start_meter IS NOT NULL
          AND NOT (o.prev_end_meter IS NOT NULL AND o.next_start_meter < (o.prev_end_meter - 0.05))
          AND ABS(o.next_start_meter - o.end_meter) > 0.05
        ) AS has_right_gap
      FROM ordered o
    )
    SELECT e.*
    FROM evaluated e
    WHERE (
      NOT e.is_touched
      AND e.rev_status = 'flagged'
      AND 'hmr_continuity_gap' = ANY(e.rev_reasons)
      AND NOT e.has_left_gap
      AND NOT e.has_right_gap
    )
    OR (
      e.is_downstream_target
      AND e.has_left_gap
      AND COALESCE(e.rev_status, '') NOT IN ('approved', 'rejected')
      AND NOT ('hmr_continuity_gap' = ANY(e.rev_reasons))
    )
  LOOP
    IF v_rec.rev_status = 'flagged'
       AND 'hmr_continuity_gap' = ANY(v_rec.rev_reasons)
       AND NOT v_rec.has_left_gap
       AND NOT v_rec.has_right_gap THEN
      PERFORM public._remove_machine_log_review_flags(v_rec.id, ARRAY['hmr_continuity_gap']);
    ELSIF v_rec.is_downstream_target AND v_rec.has_left_gap THEN
      PERFORM public._append_machine_log_review_flags(v_rec.id, ARRAY['hmr_continuity_gap']);
    END IF;
  END LOOP;
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. Automatic Review Cleanup & Chronological Neighbor Triggers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_fn_cleanup_empty_machine_log_review()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF NEW.status = 'flagged'
     AND NEW.reviewed_by IS NULL
     AND COALESCE(array_length(NEW.flagged_reasons, 1), 0) = 0 THEN
    DELETE FROM public.machine_log_reviews WHERE id = NEW.id;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_cleanup_empty_machine_log_review ON public.machine_log_reviews;
CREATE TRIGGER trg_cleanup_empty_machine_log_review
  AFTER INSERT OR UPDATE OF status, flagged_reasons, reviewed_by
  ON public.machine_log_reviews
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_cleanup_empty_machine_log_review();

CREATE OR REPLACE FUNCTION public.trg_fn_reconcile_hmr_continuity_on_mhl()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_old_ts timestamptz;
  v_new_ts timestamptz;
BEGIN
  IF pg_trigger_depth() > 2 THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF current_setting('app.admin_batch_logsheet_stage', true) = 'on' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.machine_id IS NOT NULL AND COALESCE(NEW.is_active_slot, true) = true THEN
      PERFORM public._reconcile_hmr_continuity_neighbors(NEW.machine_id, ARRAY[NEW.id], NULL);
    END IF;
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    IF OLD.machine_id IS NOT NULL THEN
      v_old_ts := COALESCE(
        OLD.start_datetime,
        (OLD.log_date::text || ' ' || COALESCE(OLD.start_time, '00:00:00')::text)::timestamp AT TIME ZONE 'Asia/Kolkata'
      );
      PERFORM public._reconcile_hmr_continuity_neighbors(OLD.machine_id, NULL, ARRAY[v_old_ts]);
    END IF;
    RETURN OLD;
  ELSE
    v_old_ts := COALESCE(
      OLD.start_datetime,
      (OLD.log_date::text || ' ' || COALESCE(OLD.start_time, '00:00:00')::text)::timestamp AT TIME ZONE 'Asia/Kolkata'
    );
    v_new_ts := COALESCE(
      NEW.start_datetime,
      (NEW.log_date::text || ' ' || COALESCE(NEW.start_time, '00:00:00')::text)::timestamp AT TIME ZONE 'Asia/Kolkata'
    );

    IF OLD.machine_id IS DISTINCT FROM NEW.machine_id THEN
      IF OLD.machine_id IS NOT NULL THEN
        PERFORM public._reconcile_hmr_continuity_neighbors(OLD.machine_id, NULL, ARRAY[v_old_ts]);
      END IF;
      IF NEW.machine_id IS NOT NULL AND COALESCE(NEW.is_active_slot, true) = true THEN
        PERFORM public._reconcile_hmr_continuity_neighbors(NEW.machine_id, ARRAY[NEW.id], NULL);
      END IF;
    ELSIF NEW.machine_id IS NOT NULL THEN
      IF COALESCE(OLD.is_active_slot, true) = true AND COALESCE(NEW.is_active_slot, true) = false THEN
        PERFORM public._reconcile_hmr_continuity_neighbors(NEW.machine_id, ARRAY[NEW.id], ARRAY[v_old_ts]);
      ELSIF COALESCE(NEW.is_active_slot, true) = true THEN
        PERFORM public._reconcile_hmr_continuity_neighbors(
          NEW.machine_id,
          ARRAY[NEW.id],
          CASE WHEN v_old_ts IS DISTINCT FROM v_new_ts THEN ARRAY[v_old_ts] ELSE NULL END
        );
      END IF;
    END IF;
    RETURN NEW;
  END IF;
END;
$$;

DROP TRIGGER IF EXISTS trg_reconcile_hmr_continuity_on_mhl ON public.machine_hour_logs;
CREATE TRIGGER trg_reconcile_hmr_continuity_on_mhl
  AFTER INSERT OR DELETE OR UPDATE OF start_meter, end_meter, log_date, shift_code, start_datetime, end_datetime, is_active_slot, machine_id
  ON public.machine_hour_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_reconcile_hmr_continuity_on_mhl();

-- ---------------------------------------------------------------------------
-- 3. Harden `review_machine_log`
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.review_machine_log(
  p_log_id uuid,
  p_status text,
  p_notes text DEFAULT NULL::text,
  p_reviewer_id uuid DEFAULT NULL::uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid         uuid := auth.uid();
  v_caller_id   uuid;
  v_caller_role text;
  v_log         record;
  v_clean_notes text := NULLIF(BTRIM(COALESCE(p_notes, '')), '');
BEGIN
  IF v_uid IS NOT NULL AND p_reviewer_id IS NOT NULL AND p_reviewer_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'FORBIDDEN: reviewer claim does not match authenticated user.'
      USING ERRCODE = '42501', DETAIL = 'FORBIDDEN_ACTOR_CLAIM';
  END IF;

  v_caller_id := COALESCE(v_uid, p_reviewer_id);
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT lower(trim(regexp_replace(COALESCE(role, ''), '[\s-]+', '_', 'g')))
  INTO v_caller_role
  FROM public.users
  WHERE id = v_caller_id;

  IF v_caller_role NOT IN ('super_admin', 'admin', 'manager', 'supervisor') THEN
    RAISE EXCEPTION 'Not authorized to review shift logs' USING ERRCODE = '42501';
  END IF;

  IF p_status NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'Invalid review status. Must be approved or rejected.' USING ERRCODE = '23514';
  END IF;

  SELECT id, machine_id, operator_id, log_date INTO v_log
  FROM public.machine_hour_logs WHERE id = p_log_id FOR UPDATE;

  IF v_log.id IS NULL THEN
    RAISE EXCEPTION 'Shift log not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_log.machine_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('machine_log_' || v_log.machine_id::text));
  END IF;

  IF v_caller_role = 'supervisor' THEN
    IF NOT (
      public.is_operator_under_supervisor(v_caller_id, v_log.operator_id)
      OR EXISTS (
        SELECT 1 FROM public.machines m
        WHERE m.id = v_log.machine_id
          AND (
            m.current_supervisor_id = v_caller_id
            OR (m.supervisor_ids IS NOT NULL AND m.supervisor_ids @> ARRAY[v_caller_id])
            OR (
              m.client_id IS NOT NULL AND EXISTS (
                SELECT 1 FROM public.client_supervisors cs
                WHERE cs.client_id = m.client_id AND cs.supervisor_id = v_caller_id
              )
            )
          )
      )
    ) THEN
      RAISE EXCEPTION 'Not authorized: Supervisor can only review logs for supervised operators or machinery'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  INSERT INTO public.machine_log_reviews (
    log_id, status, reviewed_by, reviewed_at, review_notes
  ) VALUES (
    p_log_id, p_status, v_caller_id, now(), v_clean_notes
  )
  ON CONFLICT (log_id) DO UPDATE SET
    status = EXCLUDED.status,
    reviewed_by = EXCLUDED.reviewed_by,
    reviewed_at = EXCLUDED.reviewed_at,
    review_notes = EXCLUDED.review_notes,
    updated_at = now();

  INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, metadata, created_at)
  VALUES (
    v_caller_id, 'machine_log.reviewed', 'machine_hour_log', p_log_id::text,
    jsonb_build_object('status', p_status, 'notes', v_clean_notes, 'machine_id', v_log.machine_id), now()
  );

  RETURN jsonb_build_object(
    'success', true,
    'log_id', p_log_id,
    'machine_id', v_log.machine_id,
    'status', p_status,
    'reviewed_by', v_caller_id,
    'reviewed_at', now()
  );
END;
$$;

REVOKE ALL ON FUNCTION public._remove_machine_log_review_flags(uuid, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._remove_machine_log_review_flags(uuid, text[]) TO service_role;

REVOKE ALL ON FUNCTION public._reconcile_hmr_continuity_neighbors(uuid, uuid[], timestamp with time zone[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._reconcile_hmr_continuity_neighbors(uuid, uuid[], timestamp with time zone[]) TO service_role;

REVOKE ALL ON FUNCTION public.trg_fn_cleanup_empty_machine_log_review() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.trg_fn_cleanup_empty_machine_log_review() TO service_role;

REVOKE ALL ON FUNCTION public.trg_fn_reconcile_hmr_continuity_on_mhl() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.trg_fn_reconcile_hmr_continuity_on_mhl() TO service_role;
