-- 1. Matches, sources, attributes: server-written only
DROP POLICY IF EXISTS sm_insert ON public.screening_matches;
DROP POLICY IF EXISTS sm_update ON public.screening_matches;
DROP POLICY IF EXISTS sso_insert ON public.screening_sources;
DROP POLICY IF EXISTS ma_insert ON public.match_attributes;
DROP POLICY IF EXISTS ma_update ON public.match_attributes;
DROP POLICY IF EXISTS ma_delete ON public.match_attributes;
DROP POLICY IF EXISTS ma_select ON public.match_attributes;
CREATE POLICY ma_select ON public.match_attributes FOR SELECT TO authenticated
  USING (public.screening_org_entitled(organisation_id));

REVOKE ALL ON public.screening_matches, public.screening_sources, public.match_attributes,
              public.screening_policy_versions, public.monitoring_alerts, public.screening_policies
  FROM anon, authenticated;
GRANT SELECT ON public.screening_matches, public.screening_sources, public.match_attributes,
                public.screening_policy_versions, public.monitoring_alerts
  TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.screening_policies TO authenticated;
GRANT UPDATE (status, acknowledged_at) ON public.monitoring_alerts TO authenticated;

-- 2. Monitoring alerts: entitled read, acknowledge-only update
DROP POLICY IF EXISTS mal_insert ON public.monitoring_alerts;
DROP POLICY IF EXISTS mal_select ON public.monitoring_alerts;
DROP POLICY IF EXISTS mal_update ON public.monitoring_alerts;
CREATE POLICY mal_select ON public.monitoring_alerts FOR SELECT TO authenticated
  USING (public.screening_org_entitled(organisation_id));
CREATE POLICY mal_update ON public.monitoring_alerts FOR UPDATE TO authenticated
  USING (public.screening_org_entitled(organisation_id))
  WITH CHECK (public.screening_org_entitled(organisation_id));

CREATE OR REPLACE FUNCTION public.guard_monitoring_alert_acknowledgement()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.organisation_id IS DISTINCT FROM OLD.organisation_id
     OR NEW.monitoring_subject_id IS DISTINCT FROM OLD.monitoring_subject_id
     OR NEW.case_id IS DISTINCT FROM OLD.case_id
     OR NEW.change_type IS DISTINCT FROM OLD.change_type
     OR NEW.change_description IS DISTINCT FROM OLD.change_description
     OR NEW.details IS DISTINCT FROM OLD.details
     OR NEW.detected_at IS DISTINCT FROM OLD.detected_at
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Monitoring alert details cannot be changed' USING ERRCODE = '42501';
  END IF;

  IF NEW.status IS DISTINCT FROM 'acknowledged' THEN
    RAISE EXCEPTION 'A monitoring alert can only be marked as reviewed' USING ERRCODE = '42501';
  END IF;

  -- Already reviewed: keep the original reviewer and time.
  IF OLD.acknowledged_at IS NOT NULL THEN
    RETURN OLD;
  END IF;

  NEW.acknowledged_at := now();
  NEW.acknowledged_by := auth.uid();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS mal_guard_acknowledgement ON public.monitoring_alerts;
CREATE TRIGGER mal_guard_acknowledgement
  BEFORE UPDATE ON public.monitoring_alerts
  FOR EACH ROW EXECUTE FUNCTION public.guard_monitoring_alert_acknowledgement();

-- 3. Screening policies: admin-managed, versions recorded by the database
DROP POLICY IF EXISTS sp_select ON public.screening_policies;
DROP POLICY IF EXISTS sp_insert ON public.screening_policies;
DROP POLICY IF EXISTS sp_update ON public.screening_policies;
DROP POLICY IF EXISTS sp_delete ON public.screening_policies;
CREATE POLICY sp_select ON public.screening_policies FOR SELECT TO authenticated
  USING (public.screening_org_entitled(organisation_id));
CREATE POLICY sp_insert ON public.screening_policies FOR INSERT TO authenticated
  WITH CHECK (public.screening_is_org_admin(organisation_id));
CREATE POLICY sp_update ON public.screening_policies FOR UPDATE TO authenticated
  USING (public.screening_is_org_admin(organisation_id))
  WITH CHECK (public.screening_is_org_admin(organisation_id));
CREATE POLICY sp_delete ON public.screening_policies FOR DELETE TO authenticated
  USING (public.screening_is_org_admin(organisation_id));

DROP POLICY IF EXISTS spv_insert ON public.screening_policy_versions;
DROP POLICY IF EXISTS spv_select ON public.screening_policy_versions;
CREATE POLICY spv_select ON public.screening_policy_versions FOR SELECT TO authenticated
  USING (public.screening_org_entitled(organisation_id));

CREATE OR REPLACE FUNCTION public.guard_screening_policy_write()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.current_version := 1;
    NEW.created_by := auth.uid();
    NEW.created_at := now();
    RETURN NEW;
  END IF;

  NEW.created_by := OLD.created_by;
  NEW.created_at := OLD.created_at;
  IF NEW.config IS DISTINCT FROM OLD.config OR NEW.name IS DISTINCT FROM OLD.name THEN
    NEW.current_version := OLD.current_version + 1;
  ELSE
    NEW.current_version := OLD.current_version;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS sp_guard_write ON public.screening_policies;
CREATE TRIGGER sp_guard_write
  BEFORE INSERT OR UPDATE ON public.screening_policies
  FOR EACH ROW EXECUTE FUNCTION public.guard_screening_policy_write();

CREATE OR REPLACE FUNCTION public.record_screening_policy_version()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.screening_policy_versions (organisation_id, policy_id, version, name, config, created_by)
  VALUES (NEW.organisation_id, NEW.id, NEW.current_version, NEW.name, NEW.config, auth.uid())
  ON CONFLICT (policy_id, version) DO NOTHING;
  RETURN NULL;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.record_screening_policy_version() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS sp_record_version_insert ON public.screening_policies;
CREATE TRIGGER sp_record_version_insert
  AFTER INSERT ON public.screening_policies
  FOR EACH ROW EXECUTE FUNCTION public.record_screening_policy_version();

DROP TRIGGER IF EXISTS sp_record_version_update ON public.screening_policies;
CREATE TRIGGER sp_record_version_update
  AFTER UPDATE ON public.screening_policies
  FOR EACH ROW WHEN (NEW.current_version IS DISTINCT FROM OLD.current_version)
  EXECUTE FUNCTION public.record_screening_policy_version();

-- The default-policy helper now relies on the version trigger and is server-only.
CREATE OR REPLACE FUNCTION public.ensure_default_screening_policy(_org uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE _id uuid;
BEGIN
  SELECT id INTO _id FROM public.screening_policies WHERE organisation_id = _org AND is_default LIMIT 1;
  IF _id IS NOT NULL THEN RETURN _id; END IF;

  INSERT INTO public.screening_policies (organisation_id, name, description, is_default, config)
  VALUES (_org, 'WorldAML Standard', 'Sanctions and PEPs/RCAs screening with warning lists. Adverse media optional.', true,
    jsonb_build_object(
      'sanctions', true, 'pep', true, 'rca', true, 'warnings', true,
      'adverse_media', false, 'adverse_media_categories', '[]'::jsonb,
      'pep_levels', jsonb_build_array(1,2,3,4), 'include_former_pep', true,
      'name_threshold', 0.75, 'exact_match', false,
      'country_matching', true, 'dob_matching', true,
      'monitoring_categories', jsonb_build_array('sanctions','pep_rca'),
      'monitoring_frequency', 'daily',
      'require_decision_reasons', true,
      'max_results', 50,
      'allow_user_advanced_options', true
    ))
  RETURNING id INTO _id;

  INSERT INTO public.screening_policy_versions (organisation_id, policy_id, version, name, config)
  SELECT organisation_id, id, 1, name, config FROM public.screening_policies WHERE id = _id
  ON CONFLICT (policy_id, version) DO NOTHING;

  RETURN _id;
END; $function$;
REVOKE EXECUTE ON FUNCTION public.ensure_default_screening_policy(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ensure_default_screening_policy(uuid) TO service_role;