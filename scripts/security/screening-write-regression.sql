-- Run through the privileged Lovable Cloud data tool, never psql.
-- Each test uses its own rows. The inner block always rolls them back.
DO $$
DECLARE
  o uuid; u uuid; ms uuid; al uuid; pol uuid; n int; ts timestamptz; reviewer uuid;
  t text; passed boolean := false;
BEGIN
  SELECT m.organization_id, m.user_id INTO o, u
  FROM public.suite_org_members m
  WHERE m.role = 'admin'
    AND EXISTS (SELECT 1 FROM public.screening_subscriptions s
                WHERE s.organisation_id = m.organization_id AND s.status IN ('active', 'trialing'))
  LIMIT 1;
  IF o IS NULL THEN RAISE EXCEPTION 'Test needs an active Screening organisation with an admin'; END IF;
  BEGIN
    INSERT INTO public.monitoring_subjects (organisation_id) VALUES (o) RETURNING id INTO ms;
    INSERT INTO public.monitoring_alerts (organisation_id, monitoring_subject_id, change_type, change_description)
      VALUES (o, ms, 'zz_regression', 'Screening rule regression fixture') RETURNING id INTO al;
    INSERT INTO public.screening_policies (organisation_id, name)
      VALUES (o, 'Screening rule regression fixture') RETURNING id INTO pol;

    FOREACH t IN ARRAY ARRAY['screening_matches', 'screening_sources', 'match_attributes', 'screening_policy_versions'] LOOP
      IF has_table_privilege('authenticated', 'public.' || t, 'INSERT')
         OR has_table_privilege('authenticated', 'public.' || t, 'UPDATE')
         OR has_table_privilege('authenticated', 'public.' || t, 'DELETE') THEN
        RAISE EXCEPTION 'Browser still has write access to %', t;
      END IF;
      IF NOT has_table_privilege('service_role', 'public.' || t, 'INSERT')
         OR NOT has_table_privilege('service_role', 'public.' || t, 'UPDATE') THEN
        RAISE EXCEPTION 'Screening service lost write access to %', t;
      END IF;
    END LOOP;
    IF has_table_privilege('authenticated', 'public.monitoring_alerts', 'INSERT')
       OR has_table_privilege('authenticated', 'public.monitoring_alerts', 'DELETE')
       OR has_column_privilege('authenticated', 'public.monitoring_alerts', 'change_description', 'UPDATE') THEN
      RAISE EXCEPTION 'Browser can fabricate, delete or edit monitoring alerts';
    END IF;

    PERFORM set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    SELECT count(*) INTO n FROM public.monitoring_alerts WHERE id = al;
    IF n <> 1 THEN RAISE EXCEPTION 'Entitled admin cannot read their alert'; END IF;
    BEGIN
      UPDATE public.monitoring_alerts SET status = 'dismissed' WHERE id = al;
      RAISE EXCEPTION 'Alert dismissal unexpectedly allowed';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    UPDATE public.monitoring_alerts SET status = 'acknowledged', acknowledged_at = '2020-01-01' WHERE id = al;
    GET DIAGNOSTICS n = ROW_COUNT;
    SELECT acknowledged_at, acknowledged_by INTO ts, reviewer FROM public.monitoring_alerts WHERE id = al;
    IF n <> 1 OR ts IS DISTINCT FROM now() OR reviewer IS DISTINCT FROM u THEN
      RAISE EXCEPTION 'Acknowledgement did not pin the real reviewer and current time';
    END IF;
    UPDATE public.monitoring_alerts SET status = 'acknowledged', acknowledged_at = '2021-01-01' WHERE id = al;
    IF (SELECT acknowledged_at FROM public.monitoring_alerts WHERE id = al) IS DISTINCT FROM ts THEN
      RAISE EXCEPTION 'Acknowledgement time was rewritten';
    END IF;
    BEGIN
      UPDATE public.monitoring_alerts SET status = 'unreviewed', acknowledged_at = NULL WHERE id = al;
      RAISE EXCEPTION 'Alert reopening unexpectedly allowed';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;

    UPDATE public.screening_policies SET config = '{"max_results":40}', current_version = 99 WHERE id = pol;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 1 OR (SELECT current_version FROM public.screening_policies WHERE id = pol) <> 2
       OR (SELECT count(*) FROM public.screening_policy_versions WHERE policy_id = pol) <> 2 THEN
      RAISE EXCEPTION 'Admin policy update did not retain automatic version history';
    END IF;

    -- A caller without membership/active Screening access must see no rows.
    PERFORM set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
    IF EXISTS (SELECT 1 FROM public.monitoring_alerts WHERE id = al)
       OR EXISTS (SELECT 1 FROM public.screening_policies WHERE id = pol) THEN
      RAISE EXCEPTION 'Unentitled caller can read Screening records';
    END IF;
    UPDATE public.monitoring_alerts SET status = 'acknowledged' WHERE id = al;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 0 THEN RAISE EXCEPTION 'Unentitled caller can acknowledge an alert'; END IF;
    UPDATE public.screening_policies SET config = '{}' WHERE id = pol;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 0 THEN RAISE EXCEPTION 'Unentitled caller can edit a policy'; END IF;
    RESET ROLE;
    RAISE EXCEPTION USING ERRCODE = 'Z9001', MESSAGE = 'Rollback regression fixtures';
  EXCEPTION WHEN SQLSTATE 'Z9001' THEN passed := true;
  END;
  IF NOT passed THEN RAISE EXCEPTION 'Regression checks did not complete'; END IF;
  RAISE NOTICE 'PASS: server-only writes, acknowledgement integrity, policy versions and no-access isolation; fixtures rolled back';
END $$;
