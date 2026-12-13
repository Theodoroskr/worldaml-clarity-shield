-- ============================================================
-- 1. Admin-only database actions: no longer callable by the public
-- ============================================================
REVOKE ALL ON FUNCTION public.admin_notify_upsert(text,text,text,uuid,text,text,text,text,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_notify_upsert(text,text,text,uuid,text,text,text,text,text,jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.admin_notify_resolve(text,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_notify_resolve(text,uuid,text) TO service_role;

-- Notification sweep: keep the body, put an admin gate in front of it.
ALTER FUNCTION public.admin_notifications_sync() RENAME TO admin_notifications_sync_core;
REVOKE ALL ON FUNCTION public.admin_notifications_sync_core() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_notifications_sync_core() TO service_role;

CREATE FUNCTION public.admin_notifications_sync()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
BEGIN
  IF NOT (COALESCE(auth.role(), '') = 'service_role'
          OR (auth.uid() IS NOT NULL AND public.has_role(auth.uid(), 'admin'::app_role))) THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;
  PERFORM public.admin_notifications_sync_core();
END;
$fn$;
REVOKE ALL ON FUNCTION public.admin_notifications_sync() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_notifications_sync() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_grant_suite_access(target_email text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
DECLARE
  target_uid UUID;
BEGIN
  IF NOT (COALESCE(auth.role(), '') = 'service_role'
          OR (auth.uid() IS NOT NULL AND public.has_role(auth.uid(), 'admin'::app_role))) THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;
  SELECT user_id INTO target_uid FROM public.profiles WHERE email = target_email;
  IF target_uid IS NULL THEN
    RAISE EXCEPTION 'User not found: %', target_email;
  END IF;
  UPDATE public.profiles
  SET
    subscription_tier = 'suite',
    suite_access_granted_at = NOW(),
    suite_access_granted_by = auth.uid()
  WHERE user_id = target_uid;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.admin_grant_suite_access(target_email text, target_regulator text DEFAULT NULL::text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
DECLARE
  target_uid UUID;
BEGIN
  IF NOT (COALESCE(auth.role(), '') = 'service_role'
          OR (auth.uid() IS NOT NULL AND public.has_role(auth.uid(), 'admin'::app_role))) THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;
  SELECT user_id INTO target_uid FROM public.profiles WHERE email = target_email;
  IF target_uid IS NULL THEN
    RAISE EXCEPTION 'User not found: %', target_email;
  END IF;
  UPDATE public.profiles
  SET
    subscription_tier = 'suite',
    suite_access_granted_at = NOW(),
    suite_access_granted_by = auth.uid(),
    regulator = COALESCE(target_regulator, regulator)
  WHERE user_id = target_uid;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.admin_revoke_suite_access(target_email text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
DECLARE
  target_uid UUID;
BEGIN
  IF NOT (COALESCE(auth.role(), '') = 'service_role'
          OR (auth.uid() IS NOT NULL AND public.has_role(auth.uid(), 'admin'::app_role))) THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;
  SELECT user_id INTO target_uid FROM public.profiles WHERE email = target_email;
  IF target_uid IS NULL THEN
    RAISE EXCEPTION 'User not found: %', target_email;
  END IF;
  UPDATE public.profiles
  SET subscription_tier = 'free', suite_access_granted_at = NULL
  WHERE user_id = target_uid;
END;
$fn$;

REVOKE ALL ON FUNCTION public.admin_grant_suite_access(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_grant_suite_access(text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_revoke_suite_access(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_grant_suite_access(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_grant_suite_access(text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_revoke_suite_access(text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_rls_audit()
RETURNS TABLE("table" text, rls_enabled boolean, policy_name text, command text, permissive text)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
  SELECT
    c.relname::text AS "table",
    c.relrowsecurity AS rls_enabled,
    pol.polname::text AS policy_name,
    CASE pol.polcmd
      WHEN 'r' THEN 'SELECT'
      WHEN 'a' THEN 'INSERT'
      WHEN 'w' THEN 'UPDATE'
      WHEN 'd' THEN 'DELETE'
      WHEN '*' THEN 'ALL'
      ELSE pol.polcmd::text
    END AS command,
    CASE pol.polpermissive
      WHEN true THEN 'PERMISSIVE'
      ELSE 'RESTRICTIVE'
    END AS permissive
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  LEFT JOIN pg_policy pol ON pol.polrelid = c.oid
  WHERE n.nspname = 'public'
    AND c.relkind = 'r'
    AND (COALESCE(auth.role(), '') = 'service_role'
         OR (auth.uid() IS NOT NULL AND public.has_role(auth.uid(), 'admin'::app_role)))
  ORDER BY c.relname, pol.polname;
$fn$;

CREATE OR REPLACE FUNCTION public.get_storage_buckets_audit()
RETURNS TABLE(name text, public boolean)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'storage'
AS $fn$
  SELECT b.name::text, b.public
  FROM storage.buckets b
  WHERE (COALESCE(auth.role(), '') = 'service_role'
         OR (auth.uid() IS NOT NULL AND public.has_role(auth.uid(), 'admin'::public.app_role)))
  ORDER BY b.name;
$fn$;

REVOKE ALL ON FUNCTION public.get_rls_audit() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_storage_buckets_audit() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_rls_audit() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_storage_buckets_audit() TO authenticated, service_role;

-- Overdue sweep: a signed-in caller only touches their own company's reviews.
CREATE OR REPLACE FUNCTION public.mark_overdue_periodic_reviews()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
DECLARE
  _count INTEGER;
  _uid uuid := auth.uid();
BEGIN
  UPDATE public.suite_periodic_reviews
  SET status = 'overdue'
  WHERE status = 'scheduled' AND scheduled_for < CURRENT_DATE
    AND (
      _uid IS NULL  -- scheduled job / service role (public and anon cannot execute)
      OR organisation_id IN (SELECT public.get_user_org_ids(_uid))
      OR (organisation_id IS NULL AND user_id = _uid)
    );
  GET DIAGNOSTICS _count = ROW_COUNT;
  RETURN _count;
END;
$fn$;
REVOKE ALL ON FUNCTION public.mark_overdue_periodic_reviews() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_overdue_periodic_reviews() TO authenticated, service_role;

-- ============================================================
-- 2. Admin invitations: only applied at sign-up when the mailbox is proven
-- ============================================================
CREATE OR REPLACE FUNCTION public.apply_admin_invite()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
DECLARE
  _inv public.admin_invites%ROWTYPE;
  _proven boolean := false;
BEGIN
  IF NEW.email IS NULL THEN RETURN NEW; END IF;

  -- A password sign-up does not prove control of the mailbox. Only accounts
  -- created through an emailed invitation link or a verified identity provider
  -- (e.g. Google) may claim an administrator invitation automatically.
  SELECT (u.invited_at IS NOT NULL
          OR COALESCE(u.raw_app_meta_data->>'provider', 'email') NOT IN ('email', 'phone'))
    INTO _proven
    FROM auth.users u
   WHERE u.id = NEW.user_id;
  IF NOT COALESCE(_proven, false) THEN
    RETURN NEW;
  END IF;

  SELECT * INTO _inv FROM public.admin_invites
   WHERE lower(email) = lower(NEW.email) AND revoked_at IS NULL LIMIT 1;
  IF FOUND THEN
    INSERT INTO public.user_roles (user_id, role) VALUES (NEW.user_id, 'admin')
      ON CONFLICT (user_id, role) DO NOTHING;
    UPDATE public.admin_invites
       SET accepted_at = COALESCE(accepted_at, now()), accepted_user_id = NEW.user_id
     WHERE id = _inv.id;
  END IF;
  RETURN NEW;
END;
$fn$;

-- ============================================================
-- 3. Academy: paid quiz content, certificates, progress, certificate links
-- ============================================================
DROP POLICY IF EXISTS "Authenticated can read published course questions" ON public.academy_questions;
CREATE POLICY "Learners read questions of courses they can access"
  ON public.academy_questions FOR SELECT TO authenticated
  USING (public.has_academy_course_access(course_id));

CREATE OR REPLACE FUNCTION public.submit_quiz_and_issue_certificate(_course_id uuid, _answers jsonb, _holder_name text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _total int;
  _correct int;
  _score int;
  _passed boolean;
  _cert_row record;
  _correct_answers jsonb;
  _email text;
  _domain text;
  _is_free_webmail boolean := false;
  _is_admin boolean := false;
  _domain_cert_count int := 0;
  _domain_cap int := 3;
  _free_domains text[] := ARRAY[
    'gmail.com','googlemail.com','yahoo.com','yahoo.co.uk','yahoo.co.in',
    'outlook.com','hotmail.com','live.com','msn.com','icloud.com','me.com',
    'protonmail.com','proton.me','gmx.com','gmx.de','aol.com','mail.com',
    'yandex.com','yandex.ru','zoho.com','qq.com','163.com','126.com'
  ];
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;
  -- Certificates are only issued for courses the learner can actually access
  -- (free, purchased, annual pass, or platform admin).
  IF NOT public.has_academy_course_access(_course_id) THEN
    RAISE EXCEPTION 'Course access required' USING ERRCODE = '42501';
  END IF;

  SELECT count(*) INTO _total FROM academy_questions WHERE course_id = _course_id;
  IF _total = 0 THEN RAISE EXCEPTION 'No questions found for this course'; END IF;

  SELECT count(*) INTO _correct
  FROM academy_questions q
  WHERE q.course_id = _course_id
    AND (_answers->>q.id::text)::int = q.correct_index;

  _score := round((_correct::numeric / _total) * 100);
  _passed := _score >= 80;

  SELECT jsonb_object_agg(q.id::text, q.correct_index)
  INTO _correct_answers
  FROM academy_questions q
  WHERE q.course_id = _course_id;

  IF NOT EXISTS (SELECT 1 FROM academy_progress WHERE user_id = auth.uid() AND course_id = _course_id) THEN
    INSERT INTO academy_progress (user_id, course_id, completed_modules)
    VALUES (auth.uid(), _course_id, '[]'::jsonb);
  END IF;

  UPDATE academy_progress
  SET quiz_score = _score,
      quiz_passed = _passed,
      completed_at = CASE WHEN _passed THEN now() ELSE NULL END
  WHERE user_id = auth.uid() AND course_id = _course_id;

  IF _passed THEN
    SELECT LOWER(email) INTO _email FROM profiles WHERE user_id = auth.uid();
    _is_admin := public.has_role(auth.uid(), 'admin'::app_role);

    IF _email IS NOT NULL AND position('@' in _email) > 0 THEN
      _domain := split_part(_email, '@', 2);
      _is_free_webmail := _domain = ANY(_free_domains);
    END IF;

    IF NOT _is_admin AND _domain IS NOT NULL AND NOT _is_free_webmail THEN
      SELECT count(*) INTO _domain_cert_count
      FROM academy_certificates c
      JOIN profiles p ON p.user_id = c.user_id
      WHERE LOWER(p.email) LIKE '%@' || _domain
        AND c.issued_at > now() - INTERVAL '24 hours'
        AND NOT (c.user_id = auth.uid() AND c.course_id = _course_id);

      IF _domain_cert_count >= _domain_cap THEN
        RETURN jsonb_build_object(
          'passed', true,
          'score', _score,
          'correct_answers', _correct_answers,
          'certificate_withheld', true,
          'reason', 'domain_daily_cap',
          'message', format(
            'Your team at %s has reached the daily limit of %s free certificates (24-hour window). Your quiz pass is recorded — the certificate will be issued automatically once the window resets, or contact info@worldaml.com for a team plan.',
            _domain, _domain_cap
          ),
          'domain', _domain,
          'cap', _domain_cap,
          'count_24h', _domain_cert_count
        );
      END IF;
    END IF;

    INSERT INTO academy_certificates (user_id, course_id, holder_name, score)
    VALUES (auth.uid(), _course_id, _holder_name, _score)
    ON CONFLICT (user_id, course_id) DO UPDATE
      SET score = EXCLUDED.score,
          holder_name = COALESCE(NULLIF(btrim(EXCLUDED.holder_name), ''), academy_certificates.holder_name)
    RETURNING * INTO _cert_row;

    RETURN jsonb_build_object(
      'passed', true,
      'score', _score,
      'certificate_id', _cert_row.id,
      'share_token', _cert_row.share_token,
      'correct_answers', _correct_answers
    );
  END IF;

  RETURN jsonb_build_object('passed', false, 'score', _score, 'correct_answers', _correct_answers);
END;
$function$;


DROP POLICY IF EXISTS "Users can insert own progress (modules only)" ON public.academy_progress;
CREATE POLICY "Users can insert own progress (modules only)"
  ON public.academy_progress FOR INSERT TO authenticated
  WITH CHECK (user_id = (select auth.uid()) AND quiz_passed = false AND quiz_score IS NULL AND completed_at IS NULL);

DROP POLICY IF EXISTS "Users can update own module progress" ON public.academy_progress;
CREATE POLICY "Users can update own module progress"
  ON public.academy_progress FOR UPDATE TO authenticated
  USING (user_id = (select auth.uid()))
  WITH CHECK (user_id = (select auth.uid()) AND quiz_passed = false AND quiz_score IS NULL AND completed_at IS NULL);

-- New certificate links use a cryptographically random token.
ALTER TABLE public.academy_certificates
  ALTER COLUMN share_token SET DEFAULT replace(gen_random_uuid()::text, '-', '');

-- ============================================================
-- 4. Customer portal users
-- ============================================================
DROP POLICY IF EXISTS "staff insert portal users" ON public.suite_customer_portal_users;
CREATE POLICY "staff insert portal users"
  ON public.suite_customer_portal_users FOR INSERT TO authenticated
  WITH CHECK (
    auth_user_id IS NULL
    AND status = 'invited'
    AND activated_at IS NULL
    AND EXISTS (
      SELECT 1 FROM public.suite_customers c
      WHERE c.id = suite_customer_portal_users.customer_id
        AND c.organisation_id = suite_customer_portal_users.organisation_id
    )
    AND (
      (select public.has_role((select auth.uid()), 'admin'::app_role))
      OR EXISTS (
        SELECT 1 FROM public.suite_org_members m
        WHERE m.organization_id = suite_customer_portal_users.organisation_id
          AND m.user_id = (select auth.uid())
          AND m.role IN ('admin', 'mlro', 'compliance_officer')
      )
    )
  );

-- Staff may only disable a portal account directly; linking a sign-in to a
-- customer happens solely through the invitation/activation routines.
CREATE OR REPLACE FUNCTION public.guard_portal_user_direct_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $fn$
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    IF NEW.auth_user_id IS DISTINCT FROM OLD.auth_user_id
       OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
       OR NEW.organisation_id IS DISTINCT FROM OLD.organisation_id
       OR NEW.email IS DISTINCT FROM OLD.email
       OR NEW.activated_at IS DISTINCT FROM OLD.activated_at THEN
      RAISE EXCEPTION 'Portal account links can only be changed through the invitation process'
        USING ERRCODE = '42501';
    END IF;
    IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status <> 'disabled' THEN
      RAISE EXCEPTION 'Portal accounts can only be disabled directly; send a new invitation to re-enable'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$fn$;
DROP TRIGGER IF EXISTS trg_guard_portal_user_direct_update ON public.suite_customer_portal_users;
CREATE TRIGGER trg_guard_portal_user_direct_update
  BEFORE UPDATE ON public.suite_customer_portal_users
  FOR EACH ROW EXECUTE FUNCTION public.guard_portal_user_direct_update();

DROP POLICY IF EXISTS "portal user read own audit" ON public.suite_customer_portal_audit;
CREATE POLICY "portal user read own audit"
  ON public.suite_customer_portal_audit FOR SELECT TO authenticated
  USING (portal_user_id IN (
    SELECT pu.id FROM public.suite_customer_portal_users pu
    WHERE pu.auth_user_id = (select auth.uid()) AND pu.status = 'active'
  ));

-- ============================================================
-- 5. Compliance decisions limited to the right roles
-- ============================================================
DROP POLICY IF EXISTS dsar_org_update ON public.suite_dsar_requests;
CREATE POLICY dsar_org_update
  ON public.suite_dsar_requests FOR UPDATE TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.suite_org_members m
    WHERE m.organization_id = suite_dsar_requests.organisation_id
      AND m.user_id = (select auth.uid())
      AND m.role IN ('admin', 'mlro', 'compliance_officer')
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.suite_org_members m
    WHERE m.organization_id = suite_dsar_requests.organisation_id
      AND m.user_id = (select auth.uid())
      AND m.role IN ('admin', 'mlro', 'compliance_officer')
  ));

DROP POLICY IF EXISTS "Org members can create whitelist entries" ON public.suite_screening_whitelist;
DROP POLICY IF EXISTS "Org members can view whitelist entries" ON public.suite_screening_whitelist;
DROP POLICY IF EXISTS "Org members can update whitelist entries" ON public.suite_screening_whitelist;
DROP POLICY IF EXISTS "Org members can delete whitelist entries" ON public.suite_screening_whitelist;

CREATE POLICY "Reviewers can create whitelist entries"
  ON public.suite_screening_whitelist FOR INSERT TO authenticated
  WITH CHECK (
    user_id = (select auth.uid())
    AND (
      -- company workspace: reviewing roles only, for a customer of that company
      (EXISTS (
         SELECT 1 FROM public.suite_org_members m
         WHERE m.organization_id = suite_screening_whitelist.organisation_id
           AND m.user_id = (select auth.uid())
           AND m.role IN ('admin', 'mlro', 'compliance_officer', 'analyst'))
       AND EXISTS (
         SELECT 1 FROM public.suite_customers c
         WHERE c.id = suite_screening_whitelist.customer_id
           AND c.organisation_id = suite_screening_whitelist.organisation_id))
      -- personal workspace: only for the caller's own customer
      OR (organisation_id IS NULL AND EXISTS (
         SELECT 1 FROM public.suite_customers c
         WHERE c.id = suite_screening_whitelist.customer_id
           AND c.user_id = (select auth.uid())))
    )
  );

CREATE POLICY "Org members can view whitelist entries"
  ON public.suite_screening_whitelist FOR SELECT TO authenticated
  USING (organisation_id IN (SELECT public.get_user_org_ids((select auth.uid()))) OR user_id = (select auth.uid()));

CREATE POLICY "Org members can update whitelist entries"
  ON public.suite_screening_whitelist FOR UPDATE TO authenticated
  USING (organisation_id IN (SELECT public.get_user_org_ids((select auth.uid()))) OR user_id = (select auth.uid()))
  WITH CHECK (organisation_id IN (SELECT public.get_user_org_ids((select auth.uid()))) OR user_id = (select auth.uid()));

CREATE POLICY "Org members can delete whitelist entries"
  ON public.suite_screening_whitelist FOR DELETE TO authenticated
  USING (organisation_id IN (SELECT public.get_user_org_ids((select auth.uid()))) OR user_id = (select auth.uid()));

-- Screening case outcomes are written only by the decision service, never
-- directly from the browser.
DROP POLICY IF EXISTS sc_update ON public.screening_cases;

-- ============================================================
-- 6. Transactions must reference a customer of the same company
-- ============================================================
DROP POLICY IF EXISTS org_members_insert_transactions ON public.suite_transactions;
CREATE POLICY org_members_insert_transactions
  ON public.suite_transactions FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.suite_org_members m
      WHERE m.organization_id = suite_transactions.organisation_id
        AND m.user_id = (select auth.uid())
        AND m.role IN ('admin', 'mlro', 'compliance_officer', 'analyst'))
    AND (customer_id IS NULL OR EXISTS (
      SELECT 1 FROM public.suite_customers c
      WHERE c.id = suite_transactions.customer_id
        AND c.organisation_id = suite_transactions.organisation_id))
  );

DROP POLICY IF EXISTS org_members_update_transactions ON public.suite_transactions;
CREATE POLICY org_members_update_transactions
  ON public.suite_transactions FOR UPDATE TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.suite_org_members m
    WHERE m.organization_id = suite_transactions.organisation_id
      AND m.user_id = (select auth.uid())
      AND m.role IN ('admin', 'mlro', 'compliance_officer', 'analyst')))
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.suite_org_members m
      WHERE m.organization_id = suite_transactions.organisation_id
        AND m.user_id = (select auth.uid())
        AND m.role IN ('admin', 'mlro', 'compliance_officer', 'analyst'))
    AND (customer_id IS NULL OR EXISTS (
      SELECT 1 FROM public.suite_customers c
      WHERE c.id = suite_transactions.customer_id
        AND c.organisation_id = suite_transactions.organisation_id))
  );

-- ============================================================
-- 7. Business buyers cannot set their own price or company link
-- ============================================================
CREATE OR REPLACE FUNCTION public.guard_quote_request_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $fn$
BEGIN
  IF current_user IN ('authenticated', 'anon')
     AND NOT COALESCE(public.has_role(auth.uid(), 'admin'::app_role), false) THEN
    NEW.status := 'new';
    NEW.admin_notes := NULL;
    NEW.quoted_product_key := NULL;
    NEW.quoted_amount_cents := NULL;
    NEW.quoted_currency := 'eur';
    NEW.quoted_interval := 'year';
    NEW.quoted_price_id := NULL;
    NEW.quote_notes := NULL;
    NEW.quote_valid_until := NULL;
    NEW.quoted_at := NULL;
    NEW.accepted_at := NULL;
    NEW.stripe_checkout_session_id := NULL;
    NEW.stripe_subscription_id := NULL;
  END IF;
  RETURN NEW;
END;
$fn$;
DROP TRIGGER IF EXISTS trg_guard_quote_request_insert ON public.business_quote_requests;
CREATE TRIGGER trg_guard_quote_request_insert
  BEFORE INSERT ON public.business_quote_requests
  FOR EACH ROW EXECUTE FUNCTION public.guard_quote_request_insert();

CREATE OR REPLACE FUNCTION public.guard_business_account_links()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $fn$
BEGIN
  IF current_user IN ('authenticated', 'anon')
     AND NOT COALESCE(public.has_role(auth.uid(), 'admin'::app_role), false) THEN
    IF TG_OP = 'INSERT' THEN
      NEW.organisation_id := NULL;
      NEW.stripe_customer_id := NULL;
    ELSE
      NEW.organisation_id := OLD.organisation_id;
      NEW.stripe_customer_id := OLD.stripe_customer_id;
      NEW.user_id := OLD.user_id;
    END IF;
  END IF;
  RETURN NEW;
END;
$fn$;
DROP TRIGGER IF EXISTS trg_guard_business_account_links ON public.business_accounts;
CREATE TRIGGER trg_guard_business_account_links
  BEFORE INSERT OR UPDATE ON public.business_accounts
  FOR EACH ROW EXECUTE FUNCTION public.guard_business_account_links();
