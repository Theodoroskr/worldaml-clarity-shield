DO $migration$
DECLARE source text; needle text;
BEGIN
  SELECT pg_get_functiondef('public.calculate_customer_risk_score(uuid)'::regprocedure) INTO source;
  needle := 'IF NOT FOUND THEN RAISE EXCEPTION ''Customer not found: %'', p_customer_id; END IF;';
  IF position(needle in source) = 0 THEN RAISE EXCEPTION 'Cannot locate legacy scoring customer lookup'; END IF;
  source := replace(source, 'SELECT * INTO cust FROM public.suite_customers WHERE id = p_customer_id;', 'SELECT * INTO cust FROM public.suite_customers WHERE id = p_customer_id FOR UPDATE;');
  source := replace(source, needle, needle || $guard$
  -- Approved CRA decisions are authoritative, including while reassessment is pending.
  IF EXISTS (SELECT 1 FROM public.cra_assessments a
              WHERE a.customer_id = cust.id AND a.organisation_id = cust.organisation_id
                AND a.status = 'approved') THEN
    RETURN cust.risk_score_factors || jsonb_build_object(
      'approved_assessment_preserved', true, 'risk_level', cust.risk_level,
      'total_score', cust.risk_score);
  END IF;
$guard$);
  EXECUTE source;
END $migration$;

CREATE OR REPLACE FUNCTION public.auto_score_customer()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF TG_OP = 'INSERT' OR
     OLD.country IS DISTINCT FROM NEW.country OR
     OLD.pep_status IS DISTINCT FROM NEW.pep_status OR
     OLD.type IS DISTINCT FROM NEW.type OR
     OLD.kyc_status IS DISTINCT FROM NEW.kyc_status OR
     OLD.company_name IS DISTINCT FROM NEW.company_name THEN
    IF TG_OP = 'UPDATE' THEN
      UPDATE public.cra_assessments SET needs_reassessment = true,
        reassessment_reason = 'Customer risk profile changed after approval'
       WHERE customer_id = NEW.id AND organisation_id = NEW.organisation_id
         AND status = 'approved' AND NOT needs_reassessment;
    END IF;
    PERFORM public.calculate_customer_risk_score(NEW.id);
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.auto_score_customer_ar()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (
    OLD.aml_ar_last_score IS DISTINCT FROM NEW.aml_ar_last_score OR
    OLD.aml_ar_last_risk_level IS DISTINCT FROM NEW.aml_ar_last_risk_level) THEN
    UPDATE public.cra_assessments SET needs_reassessment = true,
      reassessment_reason = 'Mastercard risk result changed after approval'
     WHERE customer_id = NEW.id AND organisation_id = NEW.organisation_id
       AND status = 'approved' AND NOT needs_reassessment;
    PERFORM public.calculate_customer_risk_score(NEW.id);
  END IF;
  RETURN NEW;
END $$;