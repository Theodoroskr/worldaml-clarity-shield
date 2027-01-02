CREATE OR REPLACE FUNCTION public.suite_kyc_gate(_org uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT _org IS NULL
      OR NOT EXISTS (SELECT 1 FROM public.suite_org_members m
                      WHERE m.organization_id = _org AND m.user_id = auth.uid())
      OR public.has_role(auth.uid(), 'admin'::public.app_role)
      OR EXISTS (
        SELECT 1 FROM public.suite_module_access a
         WHERE a.organisation_id = _org
           AND a.module = 'kyc_kyb'::public.suite_module_key
           AND a.enabled
           AND a.status IN ('active', 'trial')
           AND (a.ends_at IS NULL OR a.ends_at > now())
           AND (
             EXISTS (SELECT 1 FROM public.suite_org_members m
                      WHERE m.organization_id = _org AND m.user_id = auth.uid() AND m.role = 'admin')
             OR EXISTS (SELECT 1 FROM public.suite_member_module_access mm
                         WHERE mm.organisation_id = _org AND mm.user_id = auth.uid()
                           AND mm.module = 'kyc_kyb'::public.suite_module_key)
           ));
$$;

REVOKE ALL ON FUNCTION public.suite_kyc_gate(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.suite_kyc_gate(uuid) TO authenticated, service_role;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'suite_transactions','suite_alerts','suite_alert_rules',
    'suite_aml_ar_batch_jobs','suite_aml_ar_lookups',
    'suite_customer_documents','suite_customer_portal_users','suite_customer_portal_audit',
    'suite_dsar_requests','suite_erasure_log','suite_retention_policies',
    'suite_edd_cases','suite_edd_audit','suite_edd_evidence',
    'suite_idv_sessions','suite_mrz_checks',
    'suite_onboarding_forms','suite_onboarding_form_versions','suite_onboarding_submissions',
    'suite_periodic_reviews',
    'suite_regulator_submissions','suite_regulator_submission_events',
    'suite_sof_declarations','suite_sof_documents','suite_sof_audit_events','suite_sof_thresholds',
    'suite_ubo'
  ] LOOP
    EXECUTE format('DROP POLICY IF EXISTS kyc_module_required ON public.%I', t);
    EXECUTE format(
      'CREATE POLICY kyc_module_required ON public.%I AS RESTRICTIVE FOR ALL TO authenticated
         USING (public.suite_kyc_gate(organisation_id))
         WITH CHECK (public.suite_kyc_gate(organisation_id))', t);
  END LOOP;
END $$;