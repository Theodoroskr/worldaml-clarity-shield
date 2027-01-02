-- Run with the privileged Lovable Cloud SQL tool. All fixtures roll back.
DO $$
DECLARE o uuid; u uuid; c uuid; a uuid; result jsonb; baseline jsonb; passed boolean := false;
BEGIN
  SELECT organization_id, user_id INTO o, u FROM public.suite_org_members LIMIT 1;
  IF o IS NULL THEN RAISE EXCEPTION 'Requires an existing Suite member'; END IF;
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  BEGIN
    INSERT INTO public.suite_customers (organisation_id,user_id,name,country)
      VALUES (o,u,'ZZ rollback scoring check','CY') RETURNING id INTO c;
    UPDATE public.suite_customers SET risk_level='high',risk_score=77,
      risk_score_factors='{"test":"approved baseline"}',risk_scored_at='2027-01-01',risk_score_version=9 WHERE id=c;
    SELECT jsonb_build_array(risk_level,risk_score,risk_score_factors,risk_scored_at,risk_score_version)
      INTO baseline FROM public.suite_customers WHERE id=c;
    INSERT INTO public.cra_assessments (organisation_id,customer_id,customer_name,subject_type,status,final_rating)
      VALUES (o,c,'ZZ rollback scoring check','individual','approved','high') RETURNING id INTO a;
    result := public.calculate_customer_risk_score(c);
    IF result->>'approved_assessment_preserved' IS DISTINCT FROM 'true' THEN
      RAISE EXCEPTION 'Manual recalculation did not preserve approved assessment'; END IF;
    IF (SELECT needs_reassessment FROM public.cra_assessments WHERE id=a) THEN
      RAISE EXCEPTION 'Manual recalculation unnecessarily flagged reassessment'; END IF;
    UPDATE public.suite_customers SET country='GB',pep_status='pep_class_1',kyc_status='verified',
      type='business',company_name='Risk check company' WHERE id=c;
    IF NOT (SELECT needs_reassessment FROM public.cra_assessments WHERE id=a) THEN
      RAISE EXCEPTION 'Profile changes did not flag reassessment'; END IF;
    UPDATE public.cra_assessments SET needs_reassessment=false,reassessment_reason=null WHERE id=a;
    UPDATE public.suite_customers SET aml_ar_last_score=95,aml_ar_last_risk_level='high' WHERE id=c;
    IF NOT (SELECT needs_reassessment FROM public.cra_assessments WHERE id=a) THEN
      RAISE EXCEPTION 'Mastercard changes did not flag reassessment'; END IF;
    result := public.calculate_customer_risk_score(c);
    IF result->>'approved_assessment_preserved' IS DISTINCT FROM 'true' THEN
      RAISE EXCEPTION 'Reassessment pending disabled protection'; END IF;
    IF (SELECT jsonb_build_array(risk_level,risk_score,risk_score_factors,risk_scored_at,risk_score_version)
          FROM public.suite_customers WHERE id=c) IS DISTINCT FROM baseline THEN
      RAISE EXCEPTION 'Legacy scoring changed approved rating or scoring details'; END IF;
    -- A new reviewer decision still updates the customer as before.
    UPDATE public.suite_customers SET risk_level='medium' WHERE id=c;
    IF (SELECT risk_level FROM public.suite_customers WHERE id=c) <> 'medium' THEN
      RAISE EXCEPTION 'Reviewer rating update was blocked'; END IF;
    UPDATE public.cra_assessments SET status='superseded' WHERE id=a;
    result := public.calculate_customer_risk_score(c);
    IF result ? 'approved_assessment_preserved' OR
      (SELECT risk_score_version FROM public.suite_customers WHERE id=c) <= 9 THEN
      RAISE EXCEPTION 'Legacy scoring stopped working without approved assessment'; END IF;
    RAISE EXCEPTION USING ERRCODE='ZX001', MESSAGE='rollback successful fixtures';
  EXCEPTION WHEN SQLSTATE 'ZX001' THEN passed := true;
  END;
  IF NOT passed THEN RAISE EXCEPTION 'Regression failed'; END IF;
  RAISE NOTICE 'PASS: manual/profile/Mastercard recalculation preserves approved ratings, flags relevant changes, permits reviewer updates and retains unapproved scoring; fixtures rolled back';
END $$;