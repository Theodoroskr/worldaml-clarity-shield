
-- ───────── Lookups scoped to the caller ─────────
CREATE OR REPLACE FUNCTION public.get_screening_org_quota(_org_id uuid)
 RETURNS TABLE(plan text, status text, search_quota_annual integer, monitor_quota integer, seat_quota integer, current_period_end timestamp with time zone)
 LANGUAGE sql STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT
    pa.plan::text,
    pa.status::text,
    COALESCE((pa.metadata->>'search_quota_annual')::integer, s.search_quota_annual),
    COALESCE((pa.metadata->>'monitor_quota')::integer, s.monitor_quota),
    COALESCE(pa.seats, s.seat_quota),
    pa.current_period_end
  FROM public.product_access pa
  LEFT JOIN public.screening_subscriptions s
    ON s.organisation_id = pa.organisation_id
  WHERE pa.organisation_id = _org_id
    AND pa.product = 'screening'::public.product_key
    AND pa.status IN ('active', 'trial')
    AND (
      COALESCE(auth.role(), '') NOT IN ('authenticated', 'anon')
      OR (auth.uid() IS NOT NULL AND (
        public.has_role(auth.uid(), 'admin'::app_role)
        OR EXISTS (SELECT 1 FROM public.suite_org_members m
                    WHERE m.organization_id = _org_id AND m.user_id = auth.uid())
        OR EXISTS (SELECT 1 FROM public.product_members pm
                    WHERE pm.organisation_id = _org_id AND pm.user_id = auth.uid()
                      AND pm.product = 'screening'::public.product_key)))
    )
  ORDER BY pa.created_at DESC
  LIMIT 1;
$function$;
REVOKE ALL ON FUNCTION public.get_screening_org_quota(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_screening_org_quota(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_user_org_ids(_user_id uuid)
 RETURNS SETOF uuid
 LANGUAGE sql STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT organization_id FROM public.suite_org_members
   WHERE user_id = _user_id
     AND (
       _user_id = auth.uid()
       OR COALESCE(auth.role(), '') NOT IN ('authenticated', 'anon')
       OR (auth.uid() IS NOT NULL AND public.has_role(auth.uid(), 'admin'::app_role))
     );
$function$;

CREATE OR REPLACE FUNCTION public.business_account_ids(_user_id uuid)
 RETURNS SETOF uuid
 LANGUAGE sql STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT x.id FROM (
    SELECT id FROM public.business_accounts WHERE user_id = _user_id
    UNION
    SELECT business_account_id FROM public.business_members
     WHERE user_id = _user_id AND status = 'active'
  ) x
  WHERE _user_id = auth.uid()
     OR COALESCE(auth.role(), '') NOT IN ('authenticated', 'anon')
     OR (auth.uid() IS NOT NULL AND public.has_role(auth.uid(), 'admin'::app_role));
$function$;
REVOKE ALL ON FUNCTION public.business_account_ids(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.business_account_ids(uuid) TO authenticated, service_role;

-- ───────── DSAR identity verification ─────────
CREATE OR REPLACE FUNCTION public.guard_dsar_identity_verification()
 RETURNS trigger LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    -- Verification is recorded later, by a reviewer, never when the request is logged.
    NEW.identity_verified := false;
    NEW.identity_verified_at := NULL;
    NEW.identity_verified_by := NULL;
  ELSIF NEW.identity_verified IS DISTINCT FROM OLD.identity_verified THEN
    IF NEW.identity_verified THEN
      NEW.identity_verified_at := now();
      NEW.identity_verified_by := auth.uid();
    ELSE
      NEW.identity_verified_at := NULL;
      NEW.identity_verified_by := NULL;
    END IF;
  ELSE
    NEW.identity_verified_at := OLD.identity_verified_at;
    NEW.identity_verified_by := OLD.identity_verified_by;
  END IF;
  RETURN NEW;
END $function$;
DROP TRIGGER IF EXISTS trg_guard_dsar_identity_verification ON public.suite_dsar_requests;
CREATE TRIGGER trg_guard_dsar_identity_verification
  BEFORE INSERT OR UPDATE ON public.suite_dsar_requests
  FOR EACH ROW EXECUTE FUNCTION public.guard_dsar_identity_verification();

-- ───────── Academy progress dates ─────────
CREATE OR REPLACE FUNCTION public.pin_academy_progress_created_at()
 RETURNS trigger LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    IF TG_OP = 'INSERT' THEN
      NEW.created_at := now();
    ELSE
      NEW.created_at := OLD.created_at;
    END IF;
  END IF;
  RETURN NEW;
END $function$;
DROP TRIGGER IF EXISTS trg_pin_academy_progress_created_at ON public.academy_progress;
CREATE TRIGGER trg_pin_academy_progress_created_at
  BEFORE INSERT OR UPDATE ON public.academy_progress
  FOR EACH ROW EXECUTE FUNCTION public.pin_academy_progress_created_at();

-- ───────── Toolkit files: published templates only ─────────
CREATE OR REPLACE FUNCTION public.academy_template_file_is_published(_name text)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.academy_templates t
                  WHERE t.is_published AND t.file_url = _name);
$function$;
REVOKE ALL ON FUNCTION public.academy_template_file_is_published(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.academy_template_file_is_published(text) TO authenticated, service_role;

DROP POLICY IF EXISTS "Toolkit entitled users can read academy templates" ON storage.objects;
CREATE POLICY "Toolkit entitled users can read academy templates" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'academy-templates'
    AND public.academy_template_file_is_published(name)
    AND (
      EXISTS (SELECT 1 FROM public.academy_certificates c WHERE c.user_id = auth.uid())
      OR EXISTS (
        SELECT 1 FROM public.academy_course_purchases p
         WHERE p.user_id = auth.uid()
           AND p.course_slug = '__annual_pass__'
           AND p.status = 'paid'
           AND (p.expires_at IS NULL OR p.expires_at > now()))
    )
  );

-- ───────── Screening seats ─────────
CREATE OR REPLACE FUNCTION public.enforce_screening_seat_limit()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_seats integer; v_used integer;
BEGIN
  IF NEW.product <> 'screening'::public.product_key OR NEW.user_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.user_id IS NOT DISTINCT FROM NEW.user_id THEN
    RETURN NEW;
  END IF;
  -- Re-adding someone who already holds a seat does not use another one.
  IF EXISTS (SELECT 1 FROM public.product_members pm
              WHERE pm.organisation_id = NEW.organisation_id AND pm.product = NEW.product
                AND pm.user_id = NEW.user_id) THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(pa.seats, ss.seat_quota) INTO v_seats
    FROM public.product_access pa
    LEFT JOIN public.screening_subscriptions ss ON ss.organisation_id = pa.organisation_id
   WHERE pa.organisation_id = NEW.organisation_id AND pa.product = NEW.product
   FOR UPDATE OF pa;
  IF v_seats IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT count(*) INTO v_used FROM public.product_members pm
   WHERE pm.organisation_id = NEW.organisation_id AND pm.product = NEW.product
     AND pm.user_id IS NOT NULL;
  IF v_used >= v_seats THEN
    RAISE EXCEPTION 'Screening seat limit reached (% seats). Upgrade the plan to add more members.', v_seats
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.enforce_screening_seat_limit() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_enforce_screening_seat_limit ON public.product_members;
CREATE TRIGGER trg_enforce_screening_seat_limit
  BEFORE INSERT OR UPDATE OF user_id ON public.product_members
  FOR EACH ROW EXECUTE FUNCTION public.enforce_screening_seat_limit();

CREATE OR REPLACE FUNCTION public.sync_product_seats_used()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_org uuid; v_product public.product_key;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_org := OLD.organisation_id; v_product := OLD.product;
  ELSE
    v_org := NEW.organisation_id; v_product := NEW.product;
  END IF;
  UPDATE public.product_access pa
     SET seats_used = (SELECT count(*) FROM public.product_members pm
                        WHERE pm.organisation_id = v_org AND pm.product = v_product
                          AND pm.user_id IS NOT NULL)
   WHERE pa.organisation_id = v_org AND pa.product = v_product
     AND pa.seats_used IS DISTINCT FROM (SELECT count(*) FROM public.product_members pm
                        WHERE pm.organisation_id = v_org AND pm.product = v_product
                          AND pm.user_id IS NOT NULL);
  RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION public.sync_product_seats_used() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_sync_product_seats_used ON public.product_members;
CREATE TRIGGER trg_sync_product_seats_used
  AFTER INSERT OR DELETE OR UPDATE OF user_id ON public.product_members
  FOR EACH ROW EXECUTE FUNCTION public.sync_product_seats_used();

-- A newly created access row starts from the real member count as well.
CREATE OR REPLACE FUNCTION public.init_product_seats_used()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  NEW.seats_used := (SELECT count(*) FROM public.product_members pm
                      WHERE pm.organisation_id = NEW.organisation_id AND pm.product = NEW.product
                        AND pm.user_id IS NOT NULL);
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.init_product_seats_used() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_init_product_seats_used ON public.product_access;
CREATE TRIGGER trg_init_product_seats_used
  BEFORE INSERT ON public.product_access
  FOR EACH ROW EXECUTE FUNCTION public.init_product_seats_used();

UPDATE public.product_access pa
   SET seats_used = (SELECT count(*) FROM public.product_members pm
                      WHERE pm.organisation_id = pa.organisation_id AND pm.product = pa.product
                        AND pm.user_id IS NOT NULL)
 WHERE pa.organisation_id IS NOT NULL
   AND pa.seats_used IS DISTINCT FROM (SELECT count(*) FROM public.product_members pm
                      WHERE pm.organisation_id = pa.organisation_id AND pm.product = pa.product
                        AND pm.user_id IS NOT NULL);

-- ───────── Suite workspace creation ─────────
CREATE OR REPLACE FUNCTION public.suite_bootstrap_org(_name text)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user UUID := auth.uid();
  v_org  UUID;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;

  SELECT organization_id INTO v_org
  FROM public.suite_org_members
  WHERE user_id = v_user
  ORDER BY created_at ASC
  LIMIT 1;

  IF v_org IS NOT NULL THEN RETURN v_org; END IF;

  -- Only accounts that were given Suite access may set up a new workspace.
  IF NOT (public.has_role(v_user, 'admin'::app_role)
          OR EXISTS (SELECT 1 FROM public.profiles p
                      WHERE p.user_id = v_user
                        AND p.subscription_tier IN ('suite', 'enterprise'))) THEN
    RAISE EXCEPTION 'Suite access has not been enabled for this account. Please contact WorldAML.'
      USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.suite_organizations (name, status, subscription_tier, created_by, onboarding_step)
  VALUES (COALESCE(NULLIF(trim(_name), ''), 'My Organisation'), 'active', 'suite', v_user, 'profile')
  RETURNING id INTO v_org;

  INSERT INTO public.suite_org_members (organization_id, user_id, role)
  VALUES (v_org, v_user, 'admin')
  ON CONFLICT DO NOTHING;

  RETURN v_org;
END;
$function$;
REVOKE ALL ON FUNCTION public.suite_bootstrap_org(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.suite_bootstrap_org(text) TO authenticated, service_role;

-- ───────── Sweeps ─────────
REVOKE ALL ON FUNCTION public.sweep_regulator_submission_sla() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sweep_regulator_submission_sla() TO service_role;

CREATE OR REPLACE FUNCTION public.sweep_customer_document_expiry()
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _expired INT := 0;
  _expiring INT := 0;
  _rerequest_overdue INT := 0;
  d RECORD;
  _severity TEXT;
  _title TEXT;
  _desc TEXT;
  _uid uuid := auth.uid();
  -- Scheduled / server calls sweep everything; a signed-in user only their own company.
  _all boolean := COALESCE(auth.role(), '') NOT IN ('authenticated', 'anon');
  _orgs uuid[] := '{}';
BEGIN
  IF NOT _all THEN
    IF _uid IS NULL THEN
      RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
    END IF;
    SELECT COALESCE(array_agg(m.organization_id), '{}') INTO _orgs
      FROM public.suite_org_members m WHERE m.user_id = _uid;
  END IF;

  UPDATE public.suite_customer_documents
  SET status = 'expired'
  WHERE status IN ('valid','expiring_soon','rerequested')
    AND expires_on IS NOT NULL
    AND expires_on < CURRENT_DATE
    AND (_all OR organisation_id = ANY(_orgs) OR (organisation_id IS NULL AND user_id = _uid));
  GET DIAGNOSTICS _expired = ROW_COUNT;

  UPDATE public.suite_customer_documents
  SET status = 'expiring_soon'
  WHERE status = 'valid'
    AND expires_on IS NOT NULL
    AND expires_on >= CURRENT_DATE
    AND expires_on <= (CURRENT_DATE + INTERVAL '30 days')
    AND (_all OR organisation_id = ANY(_orgs) OR (organisation_id IS NULL AND user_id = _uid));
  GET DIAGNOSTICS _expiring = ROW_COUNT;

  FOR d IN
    SELECT cd.*, c.name AS customer_name
    FROM public.suite_customer_documents cd
    JOIN public.suite_customers c ON c.id = cd.customer_id
    WHERE cd.status IN ('expired','expiring_soon','rerequested')
      AND (_all OR cd.organisation_id = ANY(_orgs) OR (cd.organisation_id IS NULL AND cd.user_id = _uid))
      AND NOT EXISTS (
        SELECT 1 FROM public.suite_alerts a
        WHERE a.customer_id = cd.customer_id
          AND a.alert_type = 'document'
          AND a.status = 'open'
          AND a.metadata->>'document_id' = cd.id::text
      )
  LOOP
    IF d.status = 'rerequested' AND d.rerequest_due IS NOT NULL AND d.rerequest_due < CURRENT_DATE THEN
      _severity := 'critical';
      _title := 'Document re-request overdue';
      _desc := format('%s did not resubmit %s by %s.', d.customer_name, COALESCE(d.document_label, d.document_type), d.rerequest_due);
      _rerequest_overdue := _rerequest_overdue + 1;
    ELSIF d.status = 'expired' THEN
      _severity := 'high';
      _title := 'Customer document expired';
      _desc := format('%s document "%s" expired on %s.', d.customer_name, COALESCE(d.document_label, d.document_type), d.expires_on);
    ELSIF d.status = 'expiring_soon' THEN
      _severity := 'medium';
      _title := 'Customer document expiring soon';
      _desc := format('%s document "%s" expires on %s.', d.customer_name, COALESCE(d.document_label, d.document_type), d.expires_on);
    ELSE
      CONTINUE;
    END IF;

    INSERT INTO public.suite_alerts (
      user_id, organisation_id, customer_id, alert_type, severity,
      title, description, status, metadata
    ) VALUES (
      d.user_id, d.organisation_id, d.customer_id, 'document', _severity,
      _title, _desc, 'open',
      jsonb_build_object(
        'document_id', d.id,
        'document_type', d.document_type,
        'expires_on', d.expires_on,
        'rerequest_due', d.rerequest_due,
        'kind', 'document_expiry'
      )
    );
  END LOOP;

  RETURN jsonb_build_object(
    'expired', _expired,
    'expiring', _expiring,
    'rerequest_overdue', _rerequest_overdue,
    'ran_at', now()
  );
END; $function$;
REVOKE ALL ON FUNCTION public.sweep_customer_document_expiry() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sweep_customer_document_expiry() TO authenticated, service_role;

-- ───────── Screening records follow Screening access ─────────
DROP POLICY IF EXISTS sc_select ON public.screening_cases;
CREATE POLICY sc_select ON public.screening_cases
  FOR SELECT TO authenticated USING (public.screening_org_entitled(organisation_id));
-- Cases are created only by a real screening run (server side).
DROP POLICY IF EXISTS sc_insert ON public.screening_cases;

DROP POLICY IF EXISTS sm_select ON public.screening_matches;
CREATE POLICY sm_select ON public.screening_matches
  FOR SELECT TO authenticated USING (public.screening_org_entitled(organisation_id));
DROP POLICY IF EXISTS sse_select ON public.screening_searches;
CREATE POLICY sse_select ON public.screening_searches
  FOR SELECT TO authenticated USING (public.screening_org_entitled(organisation_id));
DROP POLICY IF EXISTS ss_select ON public.screening_subjects;
CREATE POLICY ss_select ON public.screening_subjects
  FOR SELECT TO authenticated USING (public.screening_org_entitled(organisation_id));

CREATE OR REPLACE FUNCTION public.guard_monitoring_subject_links()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.subject_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.screening_subjects s
        WHERE s.id = NEW.subject_id AND s.organisation_id = NEW.organisation_id) THEN
    RAISE EXCEPTION 'Subject does not belong to this organisation' USING ERRCODE = '42501';
  END IF;
  IF NEW.case_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.screening_cases c
        WHERE c.id = NEW.case_id AND c.organisation_id = NEW.organisation_id) THEN
    RAISE EXCEPTION 'Case does not belong to this organisation' USING ERRCODE = '42501';
  END IF;
  IF NEW.assigned_to IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.assigned_to IS DISTINCT FROM OLD.assigned_to)
     AND NOT EXISTS (
       SELECT 1 FROM public.suite_org_members m
        WHERE m.organization_id = NEW.organisation_id AND m.user_id = NEW.assigned_to) THEN
    RAISE EXCEPTION 'Assignee is not a member of this organisation' USING ERRCODE = '42501';
  END IF;
  IF COALESCE(auth.role(), '') = 'authenticated' AND auth.uid() IS NOT NULL THEN
    IF TG_OP = 'INSERT' THEN
      NEW.created_by := auth.uid();
    ELSE
      NEW.created_by := OLD.created_by;
    END IF;
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.guard_monitoring_subject_links() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS ms_guard_links ON public.monitoring_subjects;
CREATE TRIGGER ms_guard_links
  BEFORE INSERT OR UPDATE ON public.monitoring_subjects
  FOR EACH ROW EXECUTE FUNCTION public.guard_monitoring_subject_links();

-- ───────── False-positive exceptions keep their target ─────────
CREATE OR REPLACE FUNCTION public.lock_screening_whitelist_target()
 RETURNS trigger LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  IF current_user IN ('authenticated', 'anon') AND (
       NEW.customer_id     IS DISTINCT FROM OLD.customer_id
    OR NEW.organisation_id IS DISTINCT FROM OLD.organisation_id
    OR NEW.user_id         IS DISTINCT FROM OLD.user_id
    OR NEW.match_key       IS DISTINCT FROM OLD.match_key
    OR NEW.match_id        IS DISTINCT FROM OLD.match_id
    OR NEW.match_name      IS DISTINCT FROM OLD.match_name
    OR NEW.list_type       IS DISTINCT FROM OLD.list_type) THEN
    RAISE EXCEPTION 'An exception cannot be moved to a different customer or match; revoke it and create a new one.'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $function$;
DROP TRIGGER IF EXISTS trg_lock_screening_whitelist_target ON public.suite_screening_whitelist;
CREATE TRIGGER trg_lock_screening_whitelist_target
  BEFORE UPDATE ON public.suite_screening_whitelist
  FOR EACH ROW EXECUTE FUNCTION public.lock_screening_whitelist_target();

-- ───────── Internal admin invitations ─────────
DROP POLICY IF EXISTS "Admins manage internal invites" ON public.admin_invites;
CREATE POLICY "Admins view active internal invites" ON public.admin_invites
  FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::app_role) AND revoked_at IS NULL);
