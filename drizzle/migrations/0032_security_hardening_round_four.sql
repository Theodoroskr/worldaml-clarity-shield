-- ───────── Regulator filing outcomes ─────────
CREATE OR REPLACE FUNCTION public.suite_has_compliance_role(_org uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.suite_org_members m
     WHERE m.organization_id = _org AND m.user_id = auth.uid()
       AND m.role IN ('admin'::public.org_member_role, 'mlro'::public.org_member_role,
                      'compliance_officer'::public.org_member_role));
$$;
REVOKE EXECUTE ON FUNCTION public.suite_has_compliance_role(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.suite_has_compliance_role(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.guard_regulator_submission_outcome()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status IS DISTINCT FROM 'queued' THEN
      RAISE EXCEPTION 'A new regulator filing must start as queued.' USING ERRCODE = '42501';
    END IF;
    NEW.submitted_at := NULL;
    NEW.acknowledged_at := NULL;
    NEW.rejected_at := NULL;
    NEW.rejection_reason := NULL;
    RETURN NEW;
  END IF;

  -- Outcome timestamps are stamped by the database, never by the browser.
  NEW.submitted_at := OLD.submitted_at;
  NEW.acknowledged_at := OLD.acknowledged_at;
  NEW.rejected_at := OLD.rejected_at;

  IF NEW.organisation_id IS DISTINCT FROM OLD.organisation_id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'A regulator filing cannot be moved to another organisation or owner.' USING ERRCODE = '42501';
  END IF;

  -- A recorded regulator outcome is final.
  IF OLD.status IN ('acknowledged', 'accepted', 'rejected') AND (
       NEW.status             IS DISTINCT FROM OLD.status
    OR NEW.external_reference IS DISTINCT FROM OLD.external_reference
    OR NEW.rejection_reason   IS DISTINCT FROM OLD.rejection_reason
    OR NEW.request_payload    IS DISTINCT FROM OLD.request_payload
    OR NEW.response_payload   IS DISTINCT FROM OLD.response_payload) THEN
    RAISE EXCEPTION 'This filing already has a recorded regulator outcome and cannot be changed.' USING ERRCODE = '42501';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status
     AND NEW.status IN ('acknowledged', 'accepted', 'rejected') THEN
    IF OLD.status IS DISTINCT FROM 'submitted' THEN
      RAISE EXCEPTION 'Only a submitted filing can be marked acknowledged or rejected.' USING ERRCODE = '42501';
    END IF;
    IF NOT public.suite_has_compliance_role(NEW.organisation_id) THEN
      RAISE EXCEPTION 'Only an admin, MLRO or compliance officer can record a regulator outcome.' USING ERRCODE = '42501';
    END IF;
    IF NEW.status = 'rejected' AND COALESCE(btrim(NEW.rejection_reason), '') = '' THEN
      RAISE EXCEPTION 'A rejection reason is required.' USING ERRCODE = '23514';
    END IF;
    IF NEW.status IN ('acknowledged', 'accepted') AND COALESCE(btrim(NEW.external_reference), '') = '' THEN
      RAISE EXCEPTION 'The regulator reference is required.' USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_reg_sub_guard ON public.suite_regulator_submissions;
CREATE TRIGGER trg_reg_sub_guard
  BEFORE INSERT OR UPDATE ON public.suite_regulator_submissions
  FOR EACH ROW EXECUTE FUNCTION public.guard_regulator_submission_outcome();

-- ───────── Internal admin invitations ─────────
CREATE OR REPLACE FUNCTION public.apply_admin_invite()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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

  -- The invitation must still be live: not revoked, not suspended, and issued
  -- by someone who still holds administrator access today.
  SELECT * INTO _inv FROM public.admin_invites i
   WHERE lower(i.email) = lower(NEW.email)
     AND i.revoked_at IS NULL
     AND i.suspended_at IS NULL
     AND (i.invited_by IS NULL OR public.has_role(i.invited_by, 'admin'::public.app_role))
   LIMIT 1;
  IF FOUND THEN
    INSERT INTO public.user_roles (user_id, role) VALUES (NEW.user_id, 'admin')
      ON CONFLICT (user_id, role) DO NOTHING;
    UPDATE public.admin_invites
       SET accepted_at = COALESCE(accepted_at, now()), accepted_user_id = NEW.user_id
     WHERE id = _inv.id;
  END IF;
  RETURN NEW;
END;
$function$;

-- ───────── Adverse media and analyst decisions: written only by the screening service ─────────
DROP POLICY IF EXISTS ami_insert ON public.adverse_media_items;
DROP POLICY IF EXISTS ami_update ON public.adverse_media_items;
REVOKE INSERT, UPDATE, DELETE ON public.adverse_media_items FROM authenticated, anon;

DROP POLICY IF EXISTS ad_insert ON public.analyst_decisions;
REVOKE INSERT, UPDATE, DELETE ON public.analyst_decisions FROM authenticated, anon;

-- ───────── Form templates: own templates only ─────────
DROP POLICY IF EXISTS "Suite members and admins can view active templates" ON public.admin_form_templates;
CREATE POLICY "Users view their own form templates" ON public.admin_form_templates
  FOR SELECT TO authenticated
  USING (created_by = (SELECT auth.uid()));

-- ───────── Partner certification requirements: active only ─────────
DROP POLICY IF EXISTS "Signed-in users read certification requirements" ON public.partner_certification_requirements;
CREATE POLICY "Signed-in users read active certification requirements" ON public.partner_certification_requirements
  FOR SELECT TO authenticated
  USING (is_active = true);

-- ───────── Screening team list: entitled members only ─────────
CREATE OR REPLACE FUNCTION public.screening_team_members()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_org uuid;
  result jsonb;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT pm.organisation_id INTO v_org
  FROM public.product_members pm
  WHERE pm.user_id = v_user AND pm.product = 'screening'::public.product_key
  LIMIT 1;

  IF v_org IS NULL THEN
    SELECT m.organization_id INTO v_org
    FROM public.suite_org_members m
    WHERE m.user_id = v_user
    LIMIT 1;
  END IF;

  -- Colleague contact details are only for members entitled to Screening.
  IF v_org IS NULL OR NOT public.screening_org_entitled(v_org) THEN
    RETURN '[]'::jsonb;
  END IF;

  SELECT COALESCE(jsonb_agg(x ORDER BY (x->>'created_at') DESC), '[]'::jsonb)
  INTO result
  FROM (
    SELECT jsonb_build_object(
      'user_id', pm.user_id,
      'email', COALESCE(p.email, pm.invited_email),
      'full_name', NULLIF(TRIM(CONCAT(p.first_name, ' ', p.last_name)), ''),
      'job_title', p.job_title,
      'role', pm.role,
      'is_invite', pm.is_invite,
      'created_at', pm.created_at,
      'created_by', pm.created_by
    ) AS x
    FROM public.product_members pm
    LEFT JOIN public.profiles p ON p.user_id = pm.user_id
    WHERE pm.organisation_id = v_org AND pm.product = 'screening'::public.product_key
  ) t;

  RETURN result;
END;
$function$;