-- Run through the privileged Lovable Cloud data tool, never psql.
-- Uses its own rows in a Screening-only company; the inner block always rolls them back.
DO $$
DECLARE
  o uuid; u uuid; r uuid; n int; t text; passed boolean := false;
BEGIN
  SELECT m.organization_id, m.user_id INTO o, u
  FROM public.suite_org_members m
  WHERE m.role = 'admin' AND NOT public.has_role(m.user_id, 'admin'::public.app_role)
    AND NOT EXISTS (SELECT 1 FROM public.suite_module_access a
                    WHERE a.organisation_id = m.organization_id AND a.module = 'kyc_kyb')
  LIMIT 1;
  IF o IS NULL THEN RAISE EXCEPTION 'Test needs a company without KYC / KYB and a non-platform admin'; END IF;

  FOREACH t IN ARRAY ARRAY['suite_customers', 'suite_cases', 'suite_case_notes', 'suite_customer_notes', 'str_reports', 'cra_assessments', 'suite_audit_log'] LOOP
    IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = 'kyc_module_required') THEN
      RAISE EXCEPTION 'Shared table % must stay open to Screening members', t;
    END IF;
  END LOOP;
  SELECT count(*) INTO n FROM pg_policies
   WHERE schemaname = 'public' AND policyname = 'kyc_module_required' AND permissive = 'RESTRICTIVE';
  IF n <> 27 THEN RAISE EXCEPTION 'Expected 27 gated KYC tables, found %', n; END IF;

  BEGIN
    INSERT INTO public.suite_alert_rules (organisation_id, user_id, name)
      VALUES (o, u, 'zz KYC gate regression fixture') RETURNING id INTO r;

    PERFORM set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);

    -- 1. Company has no KYC / KYB: even its admin cannot read or add KYC records.
    SET LOCAL ROLE authenticated;
    SELECT count(*) INTO n FROM public.suite_alert_rules WHERE id = r;
    IF n <> 0 THEN RAISE EXCEPTION 'Member without KYC / KYB can read KYC records'; END IF;
    BEGIN
      INSERT INTO public.suite_alert_rules (organisation_id, user_id, name) VALUES (o, u, 'zz blocked');
      RAISE EXCEPTION 'Member without KYC / KYB can add KYC records';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    RESET ROLE;

    -- 2. Company gets KYC / KYB: its admin can.
    INSERT INTO public.suite_module_access (organisation_id, module, status, enabled)
      VALUES (o, 'kyc_kyb', 'active', true);
    SET LOCAL ROLE authenticated;
    SELECT count(*) INTO n FROM public.suite_alert_rules WHERE id = r;
    IF n <> 1 THEN RAISE EXCEPTION 'Suite admin with KYC / KYB cannot read KYC records'; END IF;
    RESET ROLE;

    -- 3. A non-admin member needs the module given to them.
    ALTER TABLE public.suite_org_members DISABLE TRIGGER USER;
    UPDATE public.suite_org_members SET role = 'analyst' WHERE organization_id = o AND user_id = u;
    ALTER TABLE public.suite_org_members ENABLE TRIGGER USER;
    DELETE FROM public.suite_member_module_access WHERE organisation_id = o AND user_id = u AND module = 'kyc_kyb';
    SET LOCAL ROLE authenticated;
    SELECT count(*) INTO n FROM public.suite_alert_rules WHERE id = r;
    IF n <> 0 THEN RAISE EXCEPTION 'Member not given KYC / KYB can read KYC records'; END IF;
    RESET ROLE;
    INSERT INTO public.suite_member_module_access (organisation_id, user_id, module) VALUES (o, u, 'kyc_kyb');
    SET LOCAL ROLE authenticated;
    SELECT count(*) INTO n FROM public.suite_alert_rules WHERE id = r;
    IF n <> 1 THEN RAISE EXCEPTION 'Member given KYC / KYB cannot read KYC records'; END IF;
    RESET ROLE;

    -- 4. Module switched off by the company: hidden again.
    UPDATE public.suite_module_access SET enabled = false WHERE organisation_id = o AND module = 'kyc_kyb';
    SET LOCAL ROLE authenticated;
    SELECT count(*) INTO n FROM public.suite_alert_rules WHERE id = r;
    IF n <> 0 THEN RAISE EXCEPTION 'Switched-off KYC / KYB still readable'; END IF;
    RESET ROLE;

    passed := true;
    RAISE EXCEPTION 'rollback fixtures';
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    IF NOT passed THEN RAISE; END IF;
  END;
  RAISE NOTICE 'Suite KYC module gate regression passed';
END $$;
SELECT 'passed' AS suite_kyc_module_gate_regression;
