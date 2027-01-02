CREATE OR REPLACE FUNCTION public.guard_cra_decided()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $$
DECLARE _old jsonb; _new jsonb;
  _free text[] := ARRAY['status', 'needs_reassessment', 'reassessment_reason', 'updated_at', 'customer_id', 'screening_case_id'];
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
  -- Links may only be removed (the snapshot keeps the detail), never repointed.
  IF (NEW.customer_id IS NOT NULL AND NEW.customer_id IS DISTINCT FROM OLD.customer_id)
     OR (NEW.screening_case_id IS NOT NULL AND NEW.screening_case_id IS DISTINCT FROM OLD.screening_case_id) THEN
    RAISE EXCEPTION 'A decided risk assessment cannot be changed';
  END IF;
  _old := to_jsonb(OLD) - _free;
  _new := to_jsonb(NEW) - _free;
  IF _old IS DISTINCT FROM _new THEN
    RAISE EXCEPTION 'A decided risk assessment cannot be changed';
  END IF;
  RETURN NEW;
END $$;