-- =============================================================================
-- Migration 297: Public Service Engineer Bookings Schema & Zero-PII Alert
-- =============================================================================
-- Stores on-site machine service & warranty repair booking requests submitted
-- from the public /services page. Public submissions flow exclusively through
-- Next.js Server Action (Zod + honeypot + rate-limiter + IP hash) using the
-- service_role client.
-- =============================================================================

-- 1. Year-scoped counter for human-readable service booking references (SRV-YYYY-NNNNNN)
CREATE TABLE IF NOT EXISTS public.service_booking_counters (
  year INT PRIMARY KEY,
  last_value BIGINT NOT NULL DEFAULT 0
);

ALTER TABLE public.service_booking_counters ENABLE ROW LEVEL SECURITY;

-- Internal counter helper (service_role only)
CREATE OR REPLACE FUNCTION public.next_service_booking_code()
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  y INT := EXTRACT(YEAR FROM (now() AT TIME ZONE 'Asia/Kolkata'))::INT;
  n BIGINT;
BEGIN
  INSERT INTO public.service_booking_counters(year, last_value)
  VALUES (y, 1)
  ON CONFLICT (year) DO UPDATE SET last_value = public.service_booking_counters.last_value + 1
  RETURNING last_value INTO n;

  RETURN format('SRV-%s-%s', y, lpad(n::text, 6, '0'));
END;
$$;

REVOKE ALL ON FUNCTION public.next_service_booking_code() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.next_service_booking_code() TO service_role;

-- 2. Service Bookings Table
CREATE TABLE IF NOT EXISTS public.service_bookings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_code TEXT NOT NULL UNIQUE DEFAULT public.next_service_booking_code(),
  customer_name TEXT NOT NULL CHECK (char_length(customer_name) BETWEEN 2 AND 100),
  company_name TEXT CHECK (company_name IS NULL OR char_length(company_name) <= 150),
  phone TEXT NOT NULL CHECK (char_length(phone) BETWEEN 10 AND 25),
  email TEXT NOT NULL CHECK (char_length(email) <= 150),
  equipment_category TEXT NOT NULL CHECK (
    equipment_category IN (
      'boom_lift',
      'scissor_lift',
      'vertical_mast_lift',
      'forklift',
      'reach_truck',
      'material_lift',
      'other'
    )
  ),
  machine_model TEXT NOT NULL CHECK (char_length(machine_model) BETWEEN 2 AND 150),
  machine_serial_number TEXT CHECK (machine_serial_number IS NULL OR char_length(machine_serial_number) <= 100),
  warranty_status TEXT NOT NULL CHECK (
    warranty_status IN ('under_warranty', 'out_of_warranty', 'amc_contract', 'not_sure')
  ),
  service_type TEXT NOT NULL CHECK (
    service_type IN (
      'warranty_service',
      'breakdown_repair',
      'preventive_maintenance',
      'amc_enquiry',
      'commissioning_inspection'
    )
  ),
  urgency TEXT NOT NULL DEFAULT 'standard' CHECK (urgency IN ('standard', 'urgent_breakdown')),
  site_location TEXT NOT NULL CHECK (char_length(site_location) BETWEEN 2 AND 150),
  site_address TEXT CHECK (site_address IS NULL OR char_length(site_address) <= 300),
  preferred_date DATE,
  issue_description TEXT NOT NULL CHECK (char_length(issue_description) BETWEEN 10 AND 2000),
  status TEXT NOT NULL DEFAULT 'new' CHECK (
    status IN ('new', 'scheduled', 'engineer_assigned', 'in_progress', 'completed', 'cancelled')
  ),
  assigned_engineer_name TEXT,
  internal_notes TEXT CHECK (internal_notes IS NULL OR char_length(internal_notes) <= 2000),
  source_url TEXT CHECK (source_url IS NULL OR char_length(source_url) <= 500),
  ip_hash TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_service_bookings_created_at
  ON public.service_bookings (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_service_bookings_status_created
  ON public.service_bookings (status, created_at DESC);

ALTER TABLE public.service_bookings ENABLE ROW LEVEL SECURITY;

-- Only authenticated management roles can view/manage service bookings
DROP POLICY IF EXISTS service_bookings_select ON public.service_bookings;
CREATE POLICY service_bookings_select ON public.service_bookings
  FOR SELECT TO authenticated
  USING (
    (SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text])
  );

DROP POLICY IF EXISTS service_bookings_update ON public.service_bookings;
CREATE POLICY service_bookings_update ON public.service_bookings
  FOR UPDATE TO authenticated
  USING (
    (SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text])
  )
  WITH CHECK (
    (SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text])
  );

-- 3. Zero-PII Push & In-App Notification Producer on New Service Booking
CREATE OR REPLACE FUNCTION public.producer_srv1_service_booking()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_recipient_id uuid;
  v_priority text := CASE WHEN NEW.urgency = 'urgent_breakdown' THEN 'high' ELSE 'normal' END;
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'enqueue_notification'
  ) THEN
    BEGIN
      FOR v_recipient_id IN (
        SELECT id FROM public.users
        WHERE role IN ('super_admin', 'admin', 'manager') AND status = 'active'
      ) LOOP
        PERFORM public.enqueue_notification(
          p_user_id := v_recipient_id,
          p_category := 'admin',
          p_priority := v_priority,
          p_title := format('New Service Booking: %s', coalesce(NEW.booking_code, 'Service Request')),
          p_body := CASE
            WHEN NEW.warranty_status = 'under_warranty'
              THEN 'A warranty service engineer visit has been requested.'
            ELSE 'An on-site machine service engineer visit has been requested.'
          END,
          p_deep_link := '/dashboard',
          p_dedupe_key := format('service_booking:%s:%s', NEW.id, v_recipient_id),
          p_source := 'producer:srv1'
        );
      END LOOP;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'producer_srv1_service_booking error on %: %', NEW.id, SQLERRM;
    END;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.producer_srv1_service_booking() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.producer_srv1_service_booking() TO service_role;

DROP TRIGGER IF EXISTS trg_notify_srv1_service_booking ON public.service_bookings;
CREATE TRIGGER trg_notify_srv1_service_booking
  AFTER INSERT ON public.service_bookings
  FOR EACH ROW
  EXECUTE FUNCTION public.producer_srv1_service_booking();
