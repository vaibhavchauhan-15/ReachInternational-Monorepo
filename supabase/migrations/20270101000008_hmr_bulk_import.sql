-- =============================================================================
-- Harden import_machine_hour_logs_bulk with Chronological Continuity & Zero-HMR
-- =============================================================================

CREATE OR REPLACE FUNCTION public.import_machine_hour_logs_bulk(p_import jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $$
DECLARE
  v_actor_id        uuid;
  v_actor_role      text;
  v_machine_id      uuid;
  v_machine_row     RECORD;
  v_import_token    text;
  v_filename        text;
  v_checksum        text;
  v_template_ver    text;
  v_rows            jsonb;
  v_row_count       integer;
  v_total_file_rows integer;
  v_skipped_dupes   integer;
  v_rejected_rows   integer;
  v_import_id       uuid;
  v_inserted_ids    uuid[] := '{}';
  v_log_id          uuid;
  v_total_hours     numeric := 0;
  v_started_ms      bigint;
  v_existing        RECORD;
  r                 RECORD;
  v_log_date        date;
  v_end_date        date;
  v_start_time      time;
  v_end_time        time;
  v_start_dt        timestamptz;
  v_end_dt          timestamptz;
  v_start_meter     numeric;
  v_end_meter       numeric;
  v_shift_code      text;
  v_operator_id     uuid;
  v_client_id       uuid;
  v_site_id         uuid;
  v_location        text;
  v_assignment_id   uuid;
  v_overtime        numeric;
  v_normal_hours    numeric;
  v_is_breakdown    boolean;
  v_bkd_start       time;
  v_bkd_end         time;
  v_bkd_duration    text;
  v_bkd_hours       numeric;
  v_condition       text;
  v_remarks         text;
  v_running_hours   numeric;
  c_row             RECORD;
BEGIN
  v_started_ms := (EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::bigint;

  v_actor_id := auth.uid();
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'Not authorized to import machine logs.' USING ERRCODE = '42501';
  END IF;
  SELECT role INTO v_actor_role FROM public.users WHERE id = v_actor_id AND status = 'active';
  IF v_actor_role IS NULL OR v_actor_role NOT IN ('super_admin', 'admin') THEN
    RAISE EXCEPTION 'Not authorized: only administrators can bulk import machine logs.' USING ERRCODE = '42501';
  END IF;

  v_import_token := TRIM(COALESCE(p_import->>'import_token', ''));
  v_machine_id   := NULLIF(TRIM(COALESCE(p_import->>'machine_id', '')), '')::uuid;
  v_filename     := LEFT(COALESCE(p_import->>'filename', ''), 255);
  v_checksum     := LEFT(COALESCE(p_import->>'file_checksum', ''), 128);
  v_template_ver := LEFT(COALESCE(p_import->>'template_version', ''), 20);
  v_rows         := COALESCE(p_import->'rows', '[]'::jsonb);

  IF v_import_token = '' OR length(v_import_token) > 120 THEN
    RAISE EXCEPTION 'Import token is required.' USING ERRCODE = '22023';
  END IF;
  IF v_machine_id IS NULL THEN
    RAISE EXCEPTION 'A valid machine must be selected for the import.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_existing FROM public.machine_log_imports WHERE import_token = v_import_token;
  IF FOUND THEN
    RETURN jsonb_build_object(
      'success', true,
      'already_imported', true,
      'import_id', v_existing.id,
      'machine_id', v_existing.machine_id,
      'imported_rows', v_existing.imported_rows,
      'inserted_log_ids', to_jsonb(v_existing.inserted_log_ids),
      'total_running_hours', v_existing.total_running_hours
    );
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('machine_log_' || v_machine_id::text));

  SELECT id, client_id, site_id, hour_meter INTO v_machine_row FROM public.machines WHERE id = v_machine_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Selected machine no longer exists.' USING ERRCODE = '23503';
  END IF;
  v_client_id := v_machine_row.client_id;

  v_row_count := jsonb_array_length(v_rows);
  IF v_row_count < 1 OR v_row_count > 1000 THEN
    RAISE EXCEPTION 'Import must contain between 1 and 1000 rows (received %).', v_row_count
      USING ERRCODE = '22023';
  END IF;

  v_total_file_rows := COALESCE((p_import->>'total_file_rows')::integer, v_row_count);
  v_skipped_dupes   := COALESCE((p_import->>'skipped_duplicates')::integer, 0);
  v_rejected_rows   := COALESCE((p_import->>'rejected_rows')::integer, 0);

  FOR r IN SELECT elem FROM jsonb_array_elements(v_rows) AS t(elem) LOOP
    BEGIN
      v_operator_id  := NULLIF(TRIM(COALESCE(r.elem->>'operator_id', '')), '')::uuid;
      v_log_date     := (r.elem->>'log_date')::date;
      v_start_time   := (r.elem->>'start_time')::time;
      v_end_time     := (r.elem->>'end_time')::time;
      v_start_meter  := ROUND((r.elem->>'start_meter')::numeric, 2);
      v_end_meter    := ROUND((r.elem->>'end_meter')::numeric, 2);
      v_is_breakdown := COALESCE((r.elem->>'is_breakdown')::boolean, false);
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'Row %: contains an invalid date, time or meter value.', COALESCE(r.elem->>'row_number', '?')
        USING ERRCODE = '22023';
    END;

    v_remarks := NULLIF(LEFT(BTRIM(COALESCE(r.elem->>'remarks', '')), 500), '');

    IF v_operator_id IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.users u WHERE u.id = v_operator_id AND u.status = 'active'
    ) THEN
      RAISE EXCEPTION 'Row %: operator could not be resolved to an active user.', COALESCE(r.elem->>'row_number', '?')
        USING ERRCODE = '23503';
    END IF;

    IF v_log_date IS NULL OR v_log_date > (NOW() AT TIME ZONE 'Asia/Kolkata')::date THEN
      RAISE EXCEPTION 'Row %: log date is missing or in the future.', COALESCE(r.elem->>'row_number', '?')
        USING ERRCODE = '22023';
    END IF;

    IF v_start_meter < 0 OR v_end_meter < 0 OR v_end_meter < v_start_meter
       OR (v_end_meter - v_start_meter) > 24 THEN
      RAISE EXCEPTION 'Row %: hour meter readings are invalid (negative, regressing, or over 24 running hours).',
        COALESCE(r.elem->>'row_number', '?') USING ERRCODE = '22003';
    END IF;

    IF NOT v_is_breakdown AND v_end_meter = v_start_meter THEN
      IF v_remarks IS NULL THEN
        RAISE EXCEPTION 'Row %: Same Start & End HMR (0.0 running hours) without Breakdown requires an explanatory remark.',
          COALESCE(r.elem->>'row_number', '?')
          USING ERRCODE = '23514', DETAIL = 'ZERO_HMR_REMARKS_REQUIRED';
      END IF;
      IF LENGTH(v_remarks) < 5 THEN
        RAISE EXCEPTION 'Row %: Please provide a brief remark (minimum 5 characters) explaining why Start & End HMR are identical without Breakdown.',
          COALESCE(r.elem->>'row_number', '?')
          USING ERRCODE = '23514', DETAIL = 'ZERO_HMR_REMARKS_TOO_SHORT';
      END IF;
    END IF;

    v_shift_code := COALESCE(NULLIF(TRIM(COALESCE(r.elem->>'shift_code', '')), ''), 'S1');
    IF EXISTS (
      SELECT 1 FROM public.machine_hour_logs l
      WHERE l.machine_id = v_machine_id
        AND l.log_date = v_log_date
        AND COALESCE(l.is_active_slot, true) = true
        AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = l.id)
        AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews rev WHERE rev.log_id = l.id AND rev.status = 'rejected')
        AND public.logsheet_shift_key(COALESCE(l.shift_code, ''))
            = public.logsheet_shift_key(v_shift_code)
    ) THEN
      RAISE EXCEPTION 'Row %: a log for shift % on % already exists for this machine.',
        COALESCE(r.elem->>'row_number', '?'), v_shift_code, v_log_date USING ERRCODE = '23505';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.machine_hour_logs l
      WHERE l.operator_id = v_operator_id
        AND l.log_date = v_log_date
        AND COALESCE(l.is_active_slot, true) = true
        AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = l.id)
        AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews rev WHERE rev.log_id = l.id AND rev.status = 'rejected')
        AND public.logsheet_shift_key(COALESCE(l.shift_code, ''))
            = public.logsheet_shift_key(v_shift_code)
    ) THEN
      RAISE EXCEPTION 'Row %: the operator already has a log for shift % on %.',
        COALESCE(r.elem->>'row_number', '?'), v_shift_code, v_log_date USING ERRCODE = '23505';
    END IF;
  END LOOP;

  PERFORM set_config('reach.suppress_log_notifications', '1', true);

  FOR r IN SELECT elem FROM jsonb_array_elements(v_rows) AS t(elem) LOOP
    v_operator_id   := NULLIF(TRIM(COALESCE(r.elem->>'operator_id', '')), '')::uuid;
    v_log_date      := (r.elem->>'log_date')::date;
    v_start_time    := (r.elem->>'start_time')::time;
    v_end_time      := (r.elem->>'end_time')::time;
    v_start_meter   := ROUND((r.elem->>'start_meter')::numeric, 2);
    v_end_meter     := ROUND((r.elem->>'end_meter')::numeric, 2);
    v_shift_code    := COALESCE(NULLIF(TRIM(COALESCE(r.elem->>'shift_code', '')), ''), 'S1');
    v_overtime      := COALESCE((r.elem->>'overtime_hours')::numeric, 0);
    v_normal_hours  := COALESCE((r.elem->>'normal_working_hours')::numeric, 8);
    v_is_breakdown  := COALESCE((r.elem->>'is_breakdown')::boolean, false);
    v_bkd_start     := NULLIF(TRIM(COALESCE(r.elem->>'breakdown_start_time', '')), '')::time;
    v_bkd_end       := NULLIF(TRIM(COALESCE(r.elem->>'breakdown_end_time', '')), '')::time;
    v_bkd_duration  := NULLIF(LEFT(COALESCE(r.elem->>'breakdown_duration', ''), 100), '');
    v_bkd_hours     := COALESCE((r.elem->>'breakdown_hours')::numeric, 0);
    v_condition     := COALESCE(NULLIF(TRIM(COALESCE(r.elem->>'machine_condition', '')), ''), 'good');
    v_remarks       := NULLIF(LEFT(BTRIM(COALESCE(r.elem->>'remarks', '')), 500), '');
    v_location      := NULLIF(LEFT(COALESCE(r.elem->>'location', ''), 255), '');
    v_running_hours := v_end_meter - v_start_meter;

    IF v_end_time <= v_start_time THEN
      v_end_date := v_log_date + 1;
    ELSE
      v_end_date := v_log_date;
    END IF;

    v_start_dt := ((v_log_date::text || ' ' || v_start_time::text)::timestamp AT TIME ZONE 'Asia/Kolkata');
    v_end_dt   := ((v_end_date::text || ' ' || v_end_time::text)::timestamp AT TIME ZONE 'Asia/Kolkata');

    IF v_location IS NULL AND v_client_id IS NOT NULL THEN
      SELECT NULLIF(BTRIM(CONCAT_WS(', ', c.city, c.district, c.state)), '')
      INTO v_location
      FROM public.clients c WHERE c.id = v_client_id;
    END IF;

    v_site_id := NULL;
    IF v_machine_row.site_id IS NOT NULL AND v_client_id IS NOT NULL THEN
      IF EXISTS (
        SELECT 1 FROM public.client_sites cs
        WHERE cs.id = v_machine_row.site_id AND cs.client_id = v_client_id
      ) THEN
        v_site_id := v_machine_row.site_id;
      END IF;
    END IF;
    IF v_site_id IS NULL AND v_client_id IS NOT NULL THEN
      SELECT cs.id INTO v_site_id
      FROM public.client_sites cs
      WHERE cs.client_id = v_client_id
      ORDER BY cs.created_at ASC
      LIMIT 1;
    END IF;

    SELECT oma.id INTO v_assignment_id
    FROM public.operator_machine_assignments oma
    WHERE oma.machine_id = v_machine_id
      AND oma.operator_id = v_operator_id
      AND oma.valid_from <= v_log_date
      AND (oma.valid_to IS NULL OR oma.valid_to >= v_log_date)
      AND public.logsheet_shift_key(COALESCE(oma.shift_code, ''))
          = public.logsheet_shift_key(v_shift_code)
    ORDER BY oma.valid_from DESC
    LIMIT 1;

    INSERT INTO public.machine_hour_logs (
      machine_id, operator_id, client_id, site_id, assignment_id,
      log_date, end_date, start_time, end_time, start_datetime, end_datetime,
      start_meter, end_meter,
      shift, shift_code, normal_working_hours, overtime_hours,
      is_breakdown, breakdown_start_time, breakdown_end_time,
      breakdown_duration, breakdown_hours, breakdown_minutes,
      machine_condition, location, remarks,
      entered_by, entry_source, idempotency_key
    ) VALUES (
      v_machine_id, v_operator_id, v_client_id, v_site_id, v_assignment_id,
      v_log_date, v_end_date, v_start_time, v_end_time, v_start_dt, v_end_dt,
      v_start_meter, v_end_meter,
      'Shift ' || v_shift_code, v_shift_code, v_normal_hours, v_overtime,
      v_is_breakdown, v_bkd_start, v_bkd_end,
      v_bkd_duration, v_bkd_hours,
      CASE WHEN v_is_breakdown THEN ROUND(v_bkd_hours * 60)::integer ELSE 0 END,
      v_condition, v_location, v_remarks,
      v_actor_id,
      CASE WHEN v_actor_role = 'super_admin' THEN 'super_admin' ELSE 'admin' END,
      format('imp_%s_%s', v_import_token, COALESCE(r.elem->>'row_number', '0'))
    ) RETURNING id INTO v_log_id;

    v_inserted_ids := v_inserted_ids || v_log_id;
    v_total_hours  := v_total_hours + v_running_hours;
  END LOOP;

  -- Chronological continuity verification across imported rows + adjacent existing logs
  FOR c_row IN
    WITH ordered AS (
      SELECT
        l.id,
        l.log_date,
        l.shift_code,
        l.start_meter,
        l.end_meter,
        NULLIF(BTRIM(COALESCE(l.remarks, '')), '') AS clean_remarks,
        (l.id = ANY(v_inserted_ids)) AS is_imported,
        LAG(l.log_date) OVER w AS prev_log_date,
        LAG(l.end_meter) OVER w AS prev_end_meter,
        LEAD(l.log_date) OVER w AS next_log_date,
        LEAD(l.start_meter) OVER w AS next_start_meter,
        LEAD(l.id = ANY(v_inserted_ids)) OVER w AS next_is_imported
      FROM public.machine_hour_logs l
      WHERE l.machine_id = v_machine_id
        AND COALESCE(l.is_active_slot, true) = true
        AND l.start_meter IS NOT NULL
        AND l.end_meter IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = l.id)
        AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews rev WHERE rev.log_id = l.id AND rev.status = 'rejected')
      WINDOW w AS (
        ORDER BY
          COALESCE(l.start_datetime, (l.log_date::text || ' ' || COALESCE(l.start_time, '00:00:00')::text)::timestamp AT TIME ZONE 'Asia/Kolkata') ASC,
          COALESCE(l.end_datetime, (l.log_date::text || ' ' || COALESCE(l.end_time, '00:00:00')::text)::timestamp AT TIME ZONE 'Asia/Kolkata') ASC,
          l.log_date ASC,
          l.created_at ASC,
          l.id ASC
      )
    )
    SELECT *
    FROM ordered
    WHERE is_imported
    ORDER BY log_date ASC
  LOOP
    IF c_row.prev_end_meter IS NOT NULL THEN
      IF c_row.start_meter < (c_row.prev_end_meter - 0.001) THEN
        RAISE EXCEPTION 'Imported shift % (%): Opening HMR (%) cannot be less than previous closing HMR (% on %).',
          COALESCE(c_row.shift_code, 'S1'),
          c_row.log_date,
          c_row.start_meter,
          c_row.prev_end_meter,
          c_row.prev_log_date
          USING ERRCODE = '23514', DETAIL = 'HMR_CONTINUITY_REGRESSION';
      END IF;

      IF (c_row.start_meter - c_row.prev_end_meter) > 0.05 THEN
        IF c_row.clean_remarks IS NULL THEN
          RAISE EXCEPTION 'Imported shift % (%): Opening HMR (%) is +% hrs above previous closing HMR (% on %). Add a remark explaining the meter jump.',
            COALESCE(c_row.shift_code, 'S1'),
            c_row.log_date,
            c_row.start_meter,
            ROUND(c_row.start_meter - c_row.prev_end_meter, 2),
            c_row.prev_end_meter,
            c_row.prev_log_date
            USING ERRCODE = '23514', DETAIL = 'HMR_GAP_REMARKS_REQUIRED';
        END IF;
        PERFORM public._append_machine_log_review_flags(c_row.id, ARRAY['hmr_continuity_gap']);
      END IF;
    END IF;

    IF c_row.next_start_meter IS NOT NULL AND NOT COALESCE(c_row.next_is_imported, false) THEN
      IF NOT (c_row.prev_end_meter IS NOT NULL AND c_row.next_start_meter < c_row.prev_end_meter) THEN
        IF c_row.end_meter > (c_row.next_start_meter + 0.001) THEN
          RAISE EXCEPTION 'Imported shift % (%): Closing HMR (%) exceeds subsequent shift opening HMR (% on %).',
            COALESCE(c_row.shift_code, 'S1'),
            c_row.log_date,
            c_row.end_meter,
            c_row.next_start_meter,
            c_row.next_log_date
            USING ERRCODE = '23514', DETAIL = 'HMR_NEXT_SHIFT_OVERLAP';
        END IF;
        IF (c_row.next_start_meter - c_row.end_meter) > 0.05 THEN
          PERFORM public._append_machine_log_review_flags(c_row.id, ARRAY['hmr_continuity_gap']);
        END IF;
      END IF;
    END IF;
  END LOOP;

  PERFORM public._sync_machine_latest_hour_meter(v_machine_id);

  IF (SELECT COUNT(*) FROM public.machine_hour_logs l WHERE l.id = ANY(v_inserted_ids)) <> v_row_count THEN
    RAISE EXCEPTION 'Import verification failed: not all records were committed.' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.machine_log_imports (
    import_token, admin_user_id, machine_id, filename, file_checksum, template_version,
    total_rows, imported_rows, skipped_duplicates, rejected_rows, total_running_hours,
    status, inserted_log_ids, processing_duration_ms
  ) VALUES (
    v_import_token, v_actor_id, v_machine_id, v_filename, v_checksum, v_template_ver,
    v_total_file_rows, v_row_count, v_skipped_dupes, v_rejected_rows, v_total_hours,
    'completed', v_inserted_ids,
    ((EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::bigint - v_started_ms)::integer
  ) RETURNING id INTO v_import_id;

  RETURN jsonb_build_object(
    'success', true,
    'already_imported', false,
    'import_id', v_import_id,
    'machine_id', v_machine_id,
    'imported_rows', v_row_count,
    'inserted_log_ids', to_jsonb(v_inserted_ids),
    'total_running_hours', v_total_hours
  );
END;
$$;
