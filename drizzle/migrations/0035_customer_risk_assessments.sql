
CREATE OR REPLACE FUNCTION public.cra_org_entitled(_org uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT auth.uid() IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.suite_org_members m
                  WHERE m.organization_id = _org AND m.user_id = auth.uid())
     AND (
       public.has_role(auth.uid(), 'admin'::public.app_role)
       OR EXISTS (
         SELECT 1 FROM public.suite_module_access a
          WHERE a.organisation_id = _org
            AND a.module IN ('kyc_kyb'::public.suite_module_key, 'screening'::public.suite_module_key)
            AND a.enabled
            AND a.status IN ('active', 'trial')
            AND (a.ends_at IS NULL OR a.ends_at > now())
            AND (
              EXISTS (SELECT 1 FROM public.suite_org_members m
                       WHERE m.organization_id = _org AND m.user_id = auth.uid() AND m.role = 'admin')
              OR EXISTS (SELECT 1 FROM public.suite_member_module_access mm
                          WHERE mm.organisation_id = _org AND mm.user_id = auth.uid() AND mm.module = a.module)
            ))
     );
$$;
REVOKE EXECUTE ON FUNCTION public.cra_org_entitled(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cra_org_entitled(uuid) TO authenticated, service_role;

-- Policy versions ------------------------------------------------------------
CREATE TABLE public.cra_policies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid REFERENCES public.suite_organizations(id) ON DELETE CASCADE,
  version integer NOT NULL DEFAULT 1,
  config jsonb NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX cra_policies_org_version_idx
  ON public.cra_policies (COALESCE(organisation_id, '00000000-0000-0000-0000-000000000000'::uuid), version);
GRANT SELECT ON public.cra_policies TO authenticated;
GRANT ALL ON public.cra_policies TO service_role;
ALTER TABLE public.cra_policies ENABLE ROW LEVEL SECURITY;
CREATE POLICY "cra_policies_read" ON public.cra_policies FOR SELECT TO authenticated
  USING (organisation_id IS NULL OR organisation_id IN (SELECT public.get_user_org_ids((SELECT auth.uid()))));

INSERT INTO public.cra_policies (organisation_id, version, config) VALUES (NULL, 1, '{
  "bands": {"mediumFrom": 40, "highFrom": 70},
  "freshnessDays": 60,
  "cadenceMonths": {"low": 36, "medium": 18, "high": 12},
  "sofTriggers": {"highRating": true, "pep": true, "highRiskJurisdiction": true},
  "reviewerRoles": ["admin", "mlro", "compliance_officer"],
  "seniorRoles": ["admin", "mlro"]
}'::jsonb);

-- Assessments ----------------------------------------------------------------
CREATE SEQUENCE public.cra_reference_seq;

CREATE TABLE public.cra_assessments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL REFERENCES public.suite_organizations(id) ON DELETE CASCADE,
  reference text NOT NULL UNIQUE DEFAULT ('CRA-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.cra_reference_seq')::text, 6, '0')),
  customer_id uuid REFERENCES public.suite_customers(id) ON DELETE SET NULL,
  customer_name text NOT NULL,
  subject_type text NOT NULL CHECK (subject_type IN ('individual', 'business')),
  status text NOT NULL DEFAULT 'incomplete'
    CHECK (status IN ('incomplete', 'on_hold', 'ready', 'pending_review', 'approved', 'rejected', 'superseded')),
  inputs jsonb NOT NULL DEFAULT '{}'::jsonb,
  screening_case_id uuid REFERENCES public.screening_cases(id) ON DELETE SET NULL,
  screening_state text NOT NULL DEFAULT 'not_screened',
  screening_checked_at timestamptz,
  score integer NOT NULL DEFAULT 0 CHECK (score BETWEEN 0 AND 100),
  recommended_rating text CHECK (recommended_rating IN ('low', 'medium', 'high')),
  final_rating text CHECK (final_rating IN ('low', 'medium', 'high')),
  factors jsonb NOT NULL DEFAULT '[]'::jsonb,
  blockers jsonb NOT NULL DEFAULT '[]'::jsonb,
  sof_required boolean NOT NULL DEFAULT false,
  sof_reasons jsonb NOT NULL DEFAULT '[]'::jsonb,
  policy_id uuid REFERENCES public.cra_policies(id),
  policy_version integer NOT NULL DEFAULT 1,
  override_reason text,
  decision_note text,
  snapshot jsonb,
  needs_reassessment boolean NOT NULL DEFAULT false,
  reassessment_reason text,
  next_review_date date,
  created_by uuid,
  submitted_by uuid,
  submitted_at timestamptz,
  decided_by uuid,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX cra_assessments_org_created_idx ON public.cra_assessments (organisation_id, created_at DESC);
CREATE INDEX cra_assessments_customer_idx ON public.cra_assessments (customer_id);
CREATE INDEX cra_assessments_case_idx ON public.cra_assessments (screening_case_id);
CREATE INDEX cra_assessments_policy_idx ON public.cra_assessments (policy_id);

GRANT SELECT ON public.cra_assessments TO authenticated;
GRANT ALL ON public.cra_assessments TO service_role;
GRANT USAGE ON SEQUENCE public.cra_reference_seq TO service_role;
ALTER TABLE public.cra_assessments ENABLE ROW LEVEL SECURITY;
CREATE POLICY "cra_assessments_read" ON public.cra_assessments FOR SELECT TO authenticated
  USING (public.cra_org_entitled(organisation_id));

CREATE TRIGGER cra_assessments_touch BEFORE UPDATE ON public.cra_assessments
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- A decided assessment is a record: only the reassessment flag, the
-- superseded marker and a removed customer link may change afterwards.
CREATE OR REPLACE FUNCTION public.guard_cra_decided()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $$
DECLARE _old jsonb; _new jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status IN ('approved', 'rejected', 'superseded')
       AND EXISTS (SELECT 1 FROM public.suite_organizations o WHERE o.id = OLD.organisation_id) THEN
      RAISE EXCEPTION 'A decided risk assessment cannot be deleted';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status NOT IN ('approved', 'rejected', 'superseded') THEN RETURN NEW; END IF;
  IF NEW.status IS DISTINCT FROM OLD.status
     AND NOT (OLD.status = 'approved' AND NEW.status = 'superseded') THEN
    RAISE EXCEPTION 'A decided risk assessment cannot be reopened';
  END IF;
  IF NEW.customer_id IS NOT NULL AND NEW.customer_id IS DISTINCT FROM OLD.customer_id THEN
    RAISE EXCEPTION 'A decided risk assessment cannot be changed';
  END IF;
  _old := to_jsonb(OLD) - ARRAY['status', 'needs_reassessment', 'reassessment_reason', 'updated_at', 'customer_id'];
  _new := to_jsonb(NEW) - ARRAY['status', 'needs_reassessment', 'reassessment_reason', 'updated_at', 'customer_id'];
  IF _old IS DISTINCT FROM _new THEN
    RAISE EXCEPTION 'A decided risk assessment cannot be changed';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER cra_assessments_guard BEFORE UPDATE OR DELETE ON public.cra_assessments
  FOR EACH ROW EXECUTE FUNCTION public.guard_cra_decided();

-- Screening subjects formally link to the customer record.
ALTER TABLE public.screening_subjects
  ADD CONSTRAINT screening_subjects_suite_customer_id_fkey
  FOREIGN KEY (suite_customer_id) REFERENCES public.suite_customers(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS screening_subjects_suite_customer_idx ON public.screening_subjects (suite_customer_id);

-- New screening developments flag the approved assessment for reassessment.
CREATE OR REPLACE FUNCTION public.cra_flag_reassessment(_subject uuid, _reason text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path TO 'public' AS $$
  UPDATE public.cra_assessments a
     SET needs_reassessment = true, reassessment_reason = _reason
    FROM public.screening_subjects s
   WHERE s.id = _subject
     AND a.organisation_id = s.organisation_id
     AND a.status = 'approved'
     AND NOT a.needs_reassessment
     AND (a.customer_id = s.suite_customer_id OR a.customer_id::text = s.customer_reference);
$$;
REVOKE EXECUTE ON FUNCTION public.cra_flag_reassessment(uuid, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.cra_on_monitoring_alert()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _subject uuid;
BEGIN
  SELECT subject_id INTO _subject FROM public.monitoring_subjects WHERE id = NEW.monitoring_subject_id;
  IF _subject IS NOT NULL THEN
    PERFORM public.cra_flag_reassessment(_subject, 'Ongoing monitoring reported a change');
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.cra_on_monitoring_alert() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER cra_monitoring_alert_reassess AFTER INSERT ON public.monitoring_alerts
  FOR EACH ROW EXECUTE FUNCTION public.cra_on_monitoring_alert();

CREATE OR REPLACE FUNCTION public.cra_on_screening_case()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF NEW.subject_id IS NOT NULL
     AND NEW.status IN ('match_confirmed', 'potential_matches_require_review', 'monitoring_update_requires_review')
     AND (TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status) THEN
    PERFORM public.cra_flag_reassessment(NEW.subject_id,
      CASE NEW.status WHEN 'match_confirmed' THEN 'A screening match was confirmed'
                      ELSE 'Screening returned matches that need review' END);
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.cra_on_screening_case() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER cra_screening_case_reassess AFTER INSERT OR UPDATE OF status ON public.screening_cases
  FOR EACH ROW EXECUTE FUNCTION public.cra_on_screening_case();
