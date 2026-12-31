
-- ───────────── Mailbox-proof helpers ─────────────
CREATE OR REPLACE FUNCTION public.user_has_proven_email(_uid uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT COALESCE((
    SELECT u.email IS NOT NULL AND (
      u.invited_at IS NOT NULL
      OR EXISTS (
        SELECT 1 FROM auth.identities i
         WHERE i.user_id = u.id
           AND i.provider NOT IN ('email', 'phone')
           AND lower(i.identity_data->>'email') = lower(u.email)
      )
    )
    FROM auth.users u WHERE u.id = _uid
  ), false);
$$;
REVOKE ALL ON FUNCTION public.user_has_proven_email(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.user_has_proven_email(uuid) TO service_role;

-- True when the caller's account is proven, or the current session was opened
-- from a link/code sent to the mailbox (not a plain password sign-in).
CREATE OR REPLACE FUNCTION public.caller_has_proven_email()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT auth.uid() IS NOT NULL AND (
    public.user_has_proven_email(auth.uid())
    OR EXISTS (
      SELECT 1
        FROM jsonb_array_elements(
               CASE WHEN jsonb_typeof(auth.jwt()->'amr') = 'array'
                    THEN auth.jwt()->'amr' ELSE '[]'::jsonb END) a
       WHERE a->>'method' IN ('otp', 'magiclink', 'recovery', 'invite', 'email/signup', 'oauth', 'sso/saml')
    )
  );
$$;
REVOKE ALL ON FUNCTION public.caller_has_proven_email() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.caller_has_proven_email() TO service_role;

-- ───────────── Academy grants claimed at sign-up ─────────────
CREATE OR REPLACE FUNCTION public.apply_academy_pending_grants()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  g RECORD;
  v_slug TEXT;
BEGIN
  IF NEW.email IS NULL THEN
    RETURN NEW;
  END IF;

  -- A password sign-up does not prove control of the mailbox, so it must not
  -- pick up access that was granted to an email address.
  IF NOT public.user_has_proven_email(NEW.user_id) THEN
    RETURN NEW;
  END IF;

  FOR g IN
    SELECT * FROM public.academy_pending_grants
    WHERE lower(email) = lower(NEW.email) AND granted_at IS NULL
  LOOP
    IF g.grant_kind = 'annual_pass' THEN
      v_slug := '__annual_pass__';
    ELSE
      v_slug := g.grant_kind;
    END IF;

    INSERT INTO public.academy_course_purchases (
      user_id, course_slug, status, amount_cents, currency, expires_at
    ) VALUES (
      NEW.user_id, v_slug, 'paid', 0, 'eur', now() + INTERVAL '365 days'
    )
    ON CONFLICT DO NOTHING;

    UPDATE public.academy_pending_grants
    SET granted_at = now(), granted_user_id = NEW.user_id
    WHERE id = g.id;
  END LOOP;

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.apply_academy_pending_grants() FROM PUBLIC, anon, authenticated;

-- ───────────── Suite access granted by email ─────────────
DROP FUNCTION IF EXISTS public.admin_grant_suite_access(text);
DROP FUNCTION IF EXISTS public.admin_grant_suite_access(text, text);

CREATE FUNCTION public.admin_grant_suite_access(
  target_email text,
  target_regulator text DEFAULT NULL,
  acknowledge_unverified boolean DEFAULT false
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  target_uid UUID;
  n integer;
BEGIN
  IF NOT (COALESCE(auth.role(), '') = 'service_role'
          OR (auth.uid() IS NOT NULL AND public.has_role(auth.uid(), 'admin'::app_role))) THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;

  SELECT count(*), min(user_id::text)::uuid INTO n, target_uid
    FROM public.profiles WHERE lower(email) = lower(trim(target_email));
  IF n = 0 THEN
    RAISE EXCEPTION 'User not found: %', target_email;
  ELSIF n > 1 THEN
    RAISE EXCEPTION 'More than one account uses %', target_email;
  END IF;

  IF NOT public.user_has_proven_email(target_uid) THEN
    IF NOT COALESCE(acknowledge_unverified, false) THEN
      RAISE EXCEPTION 'EMAIL_NOT_VERIFIED: this account has not proven it controls %', target_email
        USING ERRCODE = 'P0001';
    END IF;
    PERFORM public.log_admin_access_event(target_email, 'suite_access_granted_unverified',
      'Administrator confirmed the account holder''s identity', NULL, 'suite');
  END IF;

  UPDATE public.profiles
  SET
    subscription_tier = 'suite',
    suite_access_granted_at = NOW(),
    suite_access_granted_by = auth.uid(),
    regulator = COALESCE(target_regulator, regulator)
  WHERE user_id = target_uid;
END;
$function$;
REVOKE ALL ON FUNCTION public.admin_grant_suite_access(text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_grant_suite_access(text, text, boolean) TO authenticated, service_role;

-- ───────────── Company team membership by email (platform admin) ─────────────
CREATE FUNCTION public.admin_add_org_member(
  _org uuid,
  _email text,
  _role text,
  _regulator text DEFAULT NULL,
  _acknowledge_unverified boolean DEFAULT false
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _clean text := lower(trim(_email));
  _uid uuid;
  n integer;
  _proven boolean;
BEGIN
  IF NOT (auth.uid() IS NOT NULL AND public.has_role(auth.uid(), 'admin'::app_role)) THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.suite_organizations WHERE id = _org) THEN
    RAISE EXCEPTION 'Organisation not found';
  END IF;

  SELECT count(*), min(user_id::text)::uuid INTO n, _uid
    FROM public.profiles WHERE lower(email) = _clean;
  IF n = 0 THEN
    RETURN jsonb_build_object('status', 'not_found');
  ELSIF n > 1 THEN
    RAISE EXCEPTION 'More than one account uses %', _clean;
  END IF;

  _proven := public.user_has_proven_email(_uid);
  IF NOT _proven AND NOT COALESCE(_acknowledge_unverified, false) THEN
    RETURN jsonb_build_object('status', 'needs_verification');
  END IF;

  INSERT INTO public.suite_org_members (organization_id, user_id, role, invited_email, joined_at)
  VALUES (_org, _uid, _role::public.org_member_role, _clean, now())
  ON CONFLICT (organization_id, user_id) DO NOTHING;

  IF NOT _proven THEN
    PERFORM public.log_admin_access_event(_clean, 'org_member_added_unverified',
      'Administrator confirmed the account holder''s identity', NULL, _org::text);
  END IF;

  PERFORM public.admin_grant_suite_access(_clean, _regulator, true);

  RETURN jsonb_build_object('status', 'added', 'user_id', _uid);
END;
$function$;
REVOKE ALL ON FUNCTION public.admin_add_org_member(uuid, text, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_add_org_member(uuid, text, text, text, boolean) TO authenticated;

-- ───────────── Internal admin invitations ─────────────
DROP FUNCTION IF EXISTS public.admin_invite_internal(text, text);
DROP FUNCTION IF EXISTS public.admin_invite_internal(text, text, text, text);

CREATE FUNCTION public.admin_invite_internal(
  _email text,
  _note text,
  _access_role text,
  _department text,
  _acknowledge_unverified boolean DEFAULT false
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _target uuid;
  _clean text := lower(trim(_email));
  _existing public.admin_invites%ROWTYPE;
  _already_admin boolean := false;
  _proven boolean := false;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Not authorised';
  END IF;

  IF _clean !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RAISE EXCEPTION 'Enter a valid work email address';
  END IF;

  SELECT id INTO _target FROM auth.users WHERE lower(email) = _clean LIMIT 1;
  SELECT * INTO _existing FROM public.admin_invites WHERE lower(email) = _clean;

  IF _target IS NOT NULL THEN
    SELECT true INTO _already_admin FROM public.user_roles
    WHERE user_id = _target AND role = 'admin';
    _proven := public.user_has_proven_email(_target);
  END IF;

  IF COALESCE(_already_admin, false) AND _existing.revoked_at IS NULL THEN
    RETURN jsonb_build_object('status', 'already_active');
  END IF;

  -- An existing account that has never proven it controls this mailbox may
  -- have been registered by someone else. Nothing is written until the
  -- administrator explicitly confirms the account holder.
  IF _target IS NOT NULL AND NOT _proven AND NOT COALESCE(_acknowledge_unverified, false) THEN
    RETURN jsonb_build_object('status', 'needs_verification');
  END IF;

  IF _existing.id IS NOT NULL AND _existing.revoked_at IS NULL
     AND _existing.accepted_at IS NULL AND _target IS NULL THEN
    RETURN jsonb_build_object('status', 'already_pending');
  END IF;

  INSERT INTO public.admin_invites
    (email, invited_by, note, access_role, department, accepted_at, accepted_user_id, updated_by)
  VALUES (_clean, auth.uid(), _note, COALESCE(_access_role, 'full_admin'), _department,
          CASE WHEN _target IS NULL THEN NULL ELSE now() END, _target, auth.uid())
  ON CONFLICT (lower(email)) DO UPDATE
    SET invited_by = EXCLUDED.invited_by,
        note = EXCLUDED.note,
        access_role = EXCLUDED.access_role,
        department = EXCLUDED.department,
        revoked_at = NULL,
        suspended_at = NULL,
        updated_by = auth.uid(),
        accepted_at = COALESCE(EXCLUDED.accepted_at, public.admin_invites.accepted_at),
        accepted_user_id = COALESCE(EXCLUDED.accepted_user_id, public.admin_invites.accepted_user_id);

  IF _target IS NOT NULL THEN
    INSERT INTO public.user_roles (user_id, role)
    VALUES (_target, 'admin') ON CONFLICT (user_id, role) DO NOTHING;
    PERFORM public.log_admin_access_event(_clean,
      CASE WHEN _proven THEN 'access_granted' ELSE 'access_granted_unverified' END,
      COALESCE(_department, ''), NULL, COALESCE(_access_role, 'full_admin'));
    RETURN jsonb_build_object('status', 'granted', 'user_id', _target);
  END IF;

  PERFORM public.log_admin_access_event(_clean, 'invitation_sent',
    COALESCE(_department, ''), NULL, COALESCE(_access_role, 'full_admin'));
  RETURN jsonb_build_object('status', 'pending');
END;
$function$;
REVOKE ALL ON FUNCTION public.admin_invite_internal(text, text, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_invite_internal(text, text, text, text, boolean) TO authenticated;

-- ───────────── Customer portal invitation ─────────────
CREATE OR REPLACE FUNCTION public.portal_activate_session()
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE _u RECORD; _pu RECORD;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;

  SELECT id, email INTO _u FROM auth.users WHERE id = auth.uid();

  -- Already linked to this account
  SELECT * INTO _pu FROM public.suite_customer_portal_users WHERE auth_user_id = auth.uid() LIMIT 1;

  IF _pu.id IS NULL THEN
    -- First activation links the invitation by email, so the caller must have
    -- proven control of that mailbox (emailed sign-in link or invitation).
    IF NOT public.caller_has_proven_email() THEN
      IF EXISTS (SELECT 1 FROM public.suite_customer_portal_users
                  WHERE lower(email) = lower(_u.email) AND status = 'invited') THEN
        RAISE EXCEPTION 'To activate portal access, sign in with the link sent to your email address.';
      END IF;
      RAISE EXCEPTION 'No portal invitation found for this email';
    END IF;

    UPDATE public.suite_customer_portal_users
    SET auth_user_id = auth.uid(),
        status = 'active',
        activated_at = COALESCE(activated_at, now()),
        last_login_at = now()
    WHERE LOWER(email) = LOWER(_u.email) AND status = 'invited' AND auth_user_id IS NULL
    RETURNING * INTO _pu;
  ELSE
    UPDATE public.suite_customer_portal_users
    SET last_login_at = now(),
        status = CASE WHEN status = 'invited' THEN 'active' ELSE status END,
        activated_at = COALESCE(activated_at, now())
    WHERE id = _pu.id
    RETURNING * INTO _pu;
  END IF;

  IF _pu.id IS NULL THEN
    RAISE EXCEPTION 'No portal invitation found for this email';
  END IF;

  INSERT INTO public.suite_customer_portal_audit(customer_id, organisation_id, portal_user_id, actor_auth_id, actor_role, event, details)
  VALUES (_pu.customer_id, _pu.organisation_id, _pu.id, auth.uid(), 'portal', 'logged_in', '{}'::jsonb);

  RETURN _pu.customer_id;
END; $function$;
REVOKE ALL ON FUNCTION public.portal_activate_session() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.portal_activate_session() TO authenticated;

-- ───────────── Customer risk score ─────────────
CREATE OR REPLACE FUNCTION public.calculate_customer_risk_score_guard(p_customer_id uuid)
RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE _org uuid;
BEGIN
  -- Calls made by database triggers (the row was just written under its own
  -- access rules) and by the service role are trusted.
  IF pg_trigger_depth() > 0 OR COALESCE(auth.role(), '') = 'service_role' THEN
    RETURN;
  END IF;
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;
  SELECT organisation_id INTO _org FROM public.suite_customers WHERE id = p_customer_id;
  IF _org IS NULL OR NOT (
       public.has_role(auth.uid(), 'admin'::app_role)
       OR EXISTS (SELECT 1 FROM public.suite_org_members m
                   WHERE m.organization_id = _org AND m.user_id = auth.uid())) THEN
    RAISE EXCEPTION 'Customer not found' USING ERRCODE = '42501';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.calculate_customer_risk_score_guard(uuid) FROM PUBLIC, anon, authenticated;

DO $do$
DECLARE src text;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO src
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'calculate_customer_risk_score';
  IF position('calculate_customer_risk_score_guard' in src) = 0 THEN
    IF position(E'BEGIN\n  SELECT * INTO cust FROM public.suite_customers WHERE id = p_customer_id;' in src) = 0 THEN
      RAISE EXCEPTION 'calculate_customer_risk_score body changed; cannot add access check';
    END IF;
    src := replace(src,
      E'BEGIN\n  SELECT * INTO cust FROM public.suite_customers WHERE id = p_customer_id;',
      E'BEGIN\n  PERFORM public.calculate_customer_risk_score_guard(p_customer_id);\n  SELECT * INTO cust FROM public.suite_customers WHERE id = p_customer_id;');
    EXECUTE src;
  END IF;
END
$do$;
REVOKE ALL ON FUNCTION public.calculate_customer_risk_score(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.calculate_customer_risk_score(uuid) TO authenticated, service_role;

-- ───────────── Screening: entitlement and admin gates ─────────────
CREATE OR REPLACE FUNCTION public.screening_org_entitled(_org uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT auth.uid() IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.suite_org_members m
                  WHERE m.organization_id = _org AND m.user_id = auth.uid())
     AND (
       public.has_role(auth.uid(), 'admin'::app_role)
       OR EXISTS (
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
     );
$$;
REVOKE ALL ON FUNCTION public.screening_org_entitled(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.screening_org_entitled(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.screening_is_org_admin(_org uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT public.screening_org_entitled(_org) AND (
    public.has_role(auth.uid(), 'admin'::app_role)
    OR EXISTS (SELECT 1 FROM public.product_members pm
                WHERE pm.organisation_id = _org AND pm.user_id = auth.uid()
                  AND pm.product = 'screening'::public.product_key
                  AND pm.role IN ('admin'::public.product_role, 'owner'::public.product_role))
    OR EXISTS (SELECT 1 FROM public.suite_org_members m
                WHERE m.organization_id = _org AND m.user_id = auth.uid() AND m.role = 'admin')
  );
$$;
REVOKE ALL ON FUNCTION public.screening_is_org_admin(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.screening_is_org_admin(uuid) TO authenticated, service_role;

DROP POLICY IF EXISTS "Org members manage risk alert rules" ON public.screening_risk_alert_rules;
CREATE POLICY "Entitled members view risk alert rules" ON public.screening_risk_alert_rules
  FOR SELECT TO authenticated USING (public.screening_org_entitled(organisation_id));
CREATE POLICY "Screening admins create risk alert rules" ON public.screening_risk_alert_rules
  FOR INSERT TO authenticated WITH CHECK (public.screening_is_org_admin(organisation_id));
CREATE POLICY "Screening admins update risk alert rules" ON public.screening_risk_alert_rules
  FOR UPDATE TO authenticated USING (public.screening_is_org_admin(organisation_id))
  WITH CHECK (public.screening_is_org_admin(organisation_id));
CREATE POLICY "Screening admins delete risk alert rules" ON public.screening_risk_alert_rules
  FOR DELETE TO authenticated USING (public.screening_is_org_admin(organisation_id));

DROP POLICY IF EXISTS ms_select ON public.monitoring_subjects;
DROP POLICY IF EXISTS ms_insert ON public.monitoring_subjects;
DROP POLICY IF EXISTS ms_update ON public.monitoring_subjects;
CREATE POLICY ms_select ON public.monitoring_subjects
  FOR SELECT TO authenticated USING (public.screening_org_entitled(organisation_id));
CREATE POLICY ms_insert ON public.monitoring_subjects
  FOR INSERT TO authenticated WITH CHECK (public.screening_org_entitled(organisation_id));
CREATE POLICY ms_update ON public.monitoring_subjects
  FOR UPDATE TO authenticated USING (public.screening_org_entitled(organisation_id))
  WITH CHECK (public.screening_org_entitled(organisation_id));
