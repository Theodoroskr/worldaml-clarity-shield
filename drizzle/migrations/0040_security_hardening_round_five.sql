-- 1. Suspended / cancelled Screening clients -------------------------------
CREATE OR REPLACE FUNCTION public.screening_org_entitled(_org uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT auth.uid() IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.suite_org_members m
                  WHERE m.organization_id = _org AND m.user_id = auth.uid())
     AND (
       public.has_role(auth.uid(), 'admin'::app_role)
       OR (
         -- A withdrawn registry row overrides every older grant.
         NOT EXISTS (
           SELECT 1 FROM public.product_access px
            WHERE px.organisation_id = _org
              AND px.product = 'screening'::public.product_key
              AND px.status NOT IN ('active', 'trial'))
         AND (
           EXISTS (
             SELECT 1 FROM public.product_access pa
               JOIN public.product_members pm
                 ON pm.organisation_id = pa.organisation_id AND pm.product = pa.product
              WHERE pa.organisation_id = _org
                AND pa.product = 'screening'::public.product_key
                AND pa.status IN ('active', 'trial')
                AND pm.user_id = auth.uid())
           OR EXISTS (
             SELECT 1 FROM public.screening_subscriptions s
              WHERE s.organisation_id = _org AND s.status IN ('active', 'trialing'))
           OR EXISTS (
             SELECT 1 FROM public.suite_module_access a
              WHERE a.organisation_id = _org
                AND a.module = 'screening'::public.suite_module_key
                AND a.enabled
                AND a.status IN ('active', 'trial')
                AND (a.ends_at IS NULL OR a.ends_at > now())
                AND (
                  EXISTS (SELECT 1 FROM public.suite_org_members m
                           WHERE m.organization_id = _org AND m.user_id = auth.uid() AND m.role = 'admin')
                  OR EXISTS (SELECT 1 FROM public.suite_member_module_access mm
                              WHERE mm.organisation_id = _org AND mm.user_id = auth.uid()
                                AND mm.module = 'screening'::public.suite_module_key)
                ))
         )
       )
     );
$function$;

CREATE OR REPLACE FUNCTION public.current_user_screening_entitlement()
 RETURNS TABLE(has_access boolean, is_admin boolean, plan text, status text, search_quota_annual integer, monitor_quota integer, seat_quota integer, seats_used integer, monitored_entity_quota integer, current_period_end timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user uuid := auth.uid();
BEGIN
  IF v_user IS NULL THEN
    RETURN QUERY SELECT false, false, NULL::text, NULL::text,
                        NULL::integer, NULL::integer, NULL::integer, NULL::integer,
                        NULL::integer, NULL::timestamptz;
    RETURN;
  END IF;

  IF public.has_role(v_user, 'admin') THEN
    RETURN QUERY SELECT true, true, 'admin'::text, 'active'::text,
                        NULL::integer, NULL::integer, NULL::integer, NULL::integer,
                        NULL::integer, NULL::timestamptz;
    RETURN;
  END IF;

  -- Registry lookup (product_access + screening_subscriptions quota + extras)
  RETURN QUERY
  SELECT true,
    (pm.role = 'admin'::public.product_role),
    pa.plan,
    pa.status::text,
    COALESCE((pa.metadata->>'search_quota_annual')::integer, s.search_quota_annual)
      + public.screening_extra_allowance(pa.organisation_id, 'searches'),
    COALESCE((pa.metadata->>'monitor_quota')::integer, s.monitor_quota)
      + public.screening_extra_allowance(pa.organisation_id, 'monitoring'),
    COALESCE(pa.seats, s.seat_quota),
    pa.seats_used,
    COALESCE(s.monitored_entity_quota, s.monitor_quota)
      + public.screening_extra_allowance(pa.organisation_id, 'monitoring'),
    pa.current_period_end
  FROM public.product_access pa
  JOIN public.product_members pm
    ON pm.organisation_id = pa.organisation_id AND pm.product = pa.product
  LEFT JOIN public.screening_subscriptions s
    ON s.organisation_id = pa.organisation_id
  WHERE pa.product = 'screening'::public.product_key
    AND pa.status IN ('active', 'trial')
    AND pm.user_id = v_user
  ORDER BY pa.created_at DESC
  LIMIT 1;

  IF NOT FOUND THEN
    -- Legacy fallback: only for companies whose registry row is not withdrawn.
    RETURN QUERY
    SELECT true,
      false,
      s.plan,
      s.status,
      s.search_quota_annual + public.screening_extra_allowance(s.organisation_id, 'searches'),
      s.monitor_quota + public.screening_extra_allowance(s.organisation_id, 'monitoring'),
      s.seat_quota,
      NULL::integer,
      s.monitored_entity_quota + public.screening_extra_allowance(s.organisation_id, 'monitoring'),
      s.current_period_end
    FROM public.screening_subscriptions s
    JOIN public.suite_org_members m
      ON m.organization_id = s.organisation_id AND m.user_id = v_user
    WHERE s.status IN ('active', 'trialing')
      AND NOT EXISTS (
        SELECT 1 FROM public.product_access px
         WHERE px.organisation_id = s.organisation_id
           AND px.product = 'screening'::public.product_key
           AND px.status NOT IN ('active', 'trial'))
    ORDER BY s.created_at DESC
    LIMIT 1;
  END IF;

  IF NOT FOUND THEN
    RETURN QUERY SELECT false, false, NULL::text, NULL::text,
                        NULL::integer, NULL::integer, NULL::integer, NULL::integer,
                        NULL::integer, NULL::timestamptz;
  END IF;
END;
$function$;

-- 2. Saved basket reminders always go to the account's own address ----------
CREATE OR REPLACE FUNCTION public.pin_basket_snapshot_email()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF COALESCE(auth.role(), '') IN ('authenticated', 'anon') THEN
    SELECT u.email INTO NEW.email FROM auth.users u WHERE u.id = NEW.user_id;
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.pin_basket_snapshot_email() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_pin_basket_snapshot_email ON public.academy_basket_snapshots;
CREATE TRIGGER trg_pin_basket_snapshot_email
  BEFORE INSERT OR UPDATE ON public.academy_basket_snapshots
  FOR EACH ROW EXECUTE FUNCTION public.pin_basket_snapshot_email();

-- 3. Administrators preview quizzes but are not issued certificates ---------
DO $do$
DECLARE
  d text;
  needle text := '    INSERT INTO academy_certificates (user_id, course_id, holder_name, score)';
  guard text := $g$    -- Administrators can edit the answer key, so they never earn a certificate.
    IF _is_admin THEN
      RETURN jsonb_build_object(
        'passed', true,
        'score', _score,
        'correct_answers', _correct_answers,
        'certificate_withheld', true,
        'reason', 'admin_preview',
        'message', 'Administrator accounts can preview quizzes but are not issued certificates. Use a learner account to earn one.'
      );
    END IF;

$g$;
BEGIN
  SELECT pg_get_functiondef('public.submit_quiz_and_issue_certificate(uuid, jsonb, text)'::regprocedure) INTO d;
  IF position('admin_preview' in d) = 0 THEN
    IF position(needle in d) = 0 THEN
      RAISE EXCEPTION 'submit_quiz_and_issue_certificate: certificate insert not found';
    END IF;
    EXECUTE replace(d, needle, guard || needle);
  END IF;
END
$do$;

-- 4. Only the system queues sales follow-up emails --------------------------
REVOKE EXECUTE ON FUNCTION public.enqueue_outreach(uuid, text, text, jsonb, interval) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_outreach(uuid, text, text, jsonb, interval) TO service_role;

-- 5. Progress only for courses the learner can open -------------------------
CREATE OR REPLACE FUNCTION public.save_academy_module_progress(_course_id uuid, _completed_modules jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF jsonb_typeof(_completed_modules) <> 'array' THEN
    RAISE EXCEPTION 'completed_modules must be a JSON array';
  END IF;

  IF NOT public.has_academy_course_access(_course_id) THEN
    RAISE EXCEPTION 'Course access required' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.academy_progress (user_id, course_id, completed_modules)
  VALUES (auth.uid(), _course_id, _completed_modules)
  ON CONFLICT (user_id, course_id)
  DO UPDATE SET completed_modules = EXCLUDED.completed_modules;
END;
$function$;

DROP POLICY IF EXISTS "Users can insert own progress (modules only)" ON public.academy_progress;
CREATE POLICY "Users can insert own progress (modules only)" ON public.academy_progress
  FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()) AND quiz_passed = false AND quiz_score IS NULL
              AND completed_at IS NULL AND public.has_academy_course_access(course_id));

DROP POLICY IF EXISTS "Users can update own module progress" ON public.academy_progress;
CREATE POLICY "Users can update own module progress" ON public.academy_progress
  FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (user_id = (SELECT auth.uid()) AND quiz_passed = false AND quiz_score IS NULL
              AND completed_at IS NULL AND public.has_academy_course_access(course_id));

-- 6. Screening exception usage counters are system-recorded -----------------
DO $do$
DECLARE
  d text;
  needle text := '  IF NEW.revoked_at IS DISTINCT FROM OLD.revoked_at THEN';
  guard text := $g$  IF NEW.hit_count IS DISTINCT FROM OLD.hit_count
    OR NEW.last_hit_at IS DISTINCT FROM OLD.last_hit_at THEN
    RAISE EXCEPTION 'Exception usage is recorded by the system and cannot be edited.'
      USING ERRCODE = '42501';
  END IF;

$g$;
BEGIN
  SELECT pg_get_functiondef('public.lock_screening_whitelist_target()'::regprocedure) INTO d;
  IF position('Exception usage is recorded' in d) = 0 THEN
    IF position(needle in d) = 0 THEN
      RAISE EXCEPTION 'lock_screening_whitelist_target: revoke block not found';
    END IF;
    EXECUTE replace(d, needle, guard || needle);
  END IF;
END
$do$;

CREATE OR REPLACE FUNCTION public.suite_record_whitelist_hits(_ids uuid[])
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  n integer;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;
  UPDATE public.suite_screening_whitelist w
     SET hit_count = COALESCE(w.hit_count, 0) + 1,
         last_hit_at = now()
   WHERE w.id = ANY(_ids)
     AND w.revoked_at IS NULL
     AND (w.last_hit_at IS NULL OR w.last_hit_at < now() - interval '1 minute')
     AND (w.organisation_id IN (SELECT public.get_user_org_ids(auth.uid()))
          OR w.user_id = auth.uid());
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.suite_record_whitelist_hits(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.suite_record_whitelist_hits(uuid[]) TO authenticated, service_role;

-- 7. Business account sign-up date is system-set ----------------------------
CREATE OR REPLACE FUNCTION public.guard_business_account_links()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    IF TG_OP = 'INSERT' THEN
      NEW.created_at := now();
    ELSE
      NEW.created_at := OLD.created_at;
    END IF;
    IF NOT COALESCE(public.has_role(auth.uid(), 'admin'::app_role), false) THEN
      IF TG_OP = 'INSERT' THEN
        NEW.organisation_id := NULL;
        NEW.stripe_customer_id := NULL;
      ELSE
        NEW.organisation_id := OLD.organisation_id;
        NEW.stripe_customer_id := OLD.stripe_customer_id;
        NEW.user_id := OLD.user_id;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

-- 8. Regulatory Compliance (beta) records: platform administrators only -----
DO $do$
DECLARE t text;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE 'rcm\_%' LOOP
    EXECUTE format('DROP POLICY IF EXISTS rcm_beta_admins_only ON public.%I', t);
    EXECUTE format(
      'CREATE POLICY rcm_beta_admins_only ON public.%I AS RESTRICTIVE FOR ALL TO authenticated '
      || 'USING ((SELECT public.has_role((SELECT auth.uid()), ''admin''::public.app_role))) '
      || 'WITH CHECK ((SELECT public.has_role((SELECT auth.uid()), ''admin''::public.app_role)))', t);
  END LOOP;
END
$do$;