-- Screening operational records require an active Screening entitlement, not just membership.
DROP POLICY IF EXISTS sae_select ON public.screening_audit_events;
CREATE POLICY sae_select ON public.screening_audit_events
  FOR SELECT TO authenticated
  USING (public.screening_org_entitled(organisation_id));
DROP POLICY IF EXISTS sae_insert ON public.screening_audit_events;
CREATE POLICY sae_insert ON public.screening_audit_events
  FOR INSERT TO authenticated
  WITH CHECK (public.screening_org_entitled(organisation_id));

DROP POLICY IF EXISTS sm_insert ON public.screening_matches;
CREATE POLICY sm_insert ON public.screening_matches
  FOR INSERT TO authenticated
  WITH CHECK (public.screening_org_entitled(organisation_id));
DROP POLICY IF EXISTS sm_update ON public.screening_matches;
CREATE POLICY sm_update ON public.screening_matches
  FOR UPDATE TO authenticated
  USING (public.screening_org_entitled(organisation_id))
  WITH CHECK (public.screening_org_entitled(organisation_id));

DROP POLICY IF EXISTS sse_insert ON public.screening_searches;
CREATE POLICY sse_insert ON public.screening_searches
  FOR INSERT TO authenticated
  WITH CHECK (public.screening_org_entitled(organisation_id));
DROP POLICY IF EXISTS sse_update ON public.screening_searches;
CREATE POLICY sse_update ON public.screening_searches
  FOR UPDATE TO authenticated
  USING (public.screening_org_entitled(organisation_id))
  WITH CHECK (public.screening_org_entitled(organisation_id));

DROP POLICY IF EXISTS sso_select ON public.screening_sources;
CREATE POLICY sso_select ON public.screening_sources
  FOR SELECT TO authenticated
  USING (public.screening_org_entitled(organisation_id));
DROP POLICY IF EXISTS sso_insert ON public.screening_sources;
CREATE POLICY sso_insert ON public.screening_sources
  FOR INSERT TO authenticated
  WITH CHECK (public.screening_org_entitled(organisation_id));

DROP POLICY IF EXISTS ss_insert ON public.screening_subjects;
CREATE POLICY ss_insert ON public.screening_subjects
  FOR INSERT TO authenticated
  WITH CHECK (public.screening_org_entitled(organisation_id));
DROP POLICY IF EXISTS ss_update ON public.screening_subjects;
CREATE POLICY ss_update ON public.screening_subjects
  FOR UPDATE TO authenticated
  USING (public.screening_org_entitled(organisation_id))
  WITH CHECK (public.screening_org_entitled(organisation_id));
DROP POLICY IF EXISTS ss_delete ON public.screening_subjects;
CREATE POLICY ss_delete ON public.screening_subjects
  FOR DELETE TO authenticated
  USING (public.screening_org_entitled(organisation_id));

-- Retention sweeps are privileged maintenance operations only.
REVOKE ALL ON FUNCTION public.sweep_retention() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sweep_retention() TO service_role;
REVOKE ALL ON FUNCTION public.sweep_sanctions_search_retention() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sweep_sanctions_search_retention() TO service_role;