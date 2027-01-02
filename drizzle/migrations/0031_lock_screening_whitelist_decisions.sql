CREATE OR REPLACE FUNCTION public.suite_can_review_screening(_org uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.suite_org_members m
    WHERE m.organization_id = _org
      AND m.user_id = auth.uid()
      AND m.role IN ('admin'::org_member_role, 'mlro'::org_member_role,
                     'compliance_officer'::org_member_role, 'analyst'::org_member_role)
  );
$function$;
REVOKE EXECUTE ON FUNCTION public.suite_can_review_screening(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.suite_can_review_screening(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.lock_screening_whitelist_target()
 RETURNS trigger LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;

  IF NEW.customer_id     IS DISTINCT FROM OLD.customer_id
    OR NEW.organisation_id IS DISTINCT FROM OLD.organisation_id
    OR NEW.user_id         IS DISTINCT FROM OLD.user_id
    OR NEW.match_key       IS DISTINCT FROM OLD.match_key
    OR NEW.match_id        IS DISTINCT FROM OLD.match_id
    OR NEW.match_name      IS DISTINCT FROM OLD.match_name
    OR NEW.list_type       IS DISTINCT FROM OLD.list_type THEN
    RAISE EXCEPTION 'An exception cannot be moved to a different customer or match; revoke it and create a new one.'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.expires_at  IS DISTINCT FROM OLD.expires_at
    OR NEW.reason      IS DISTINCT FROM OLD.reason
    OR NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by
    OR NEW.created_at  IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'The terms of an exception cannot be edited; revoke it and create a new one.'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.revoked_at IS DISTINCT FROM OLD.revoked_at THEN
    IF OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NULL THEN
      RAISE EXCEPTION 'A revoked exception cannot be reinstated; create a new one.'
        USING ERRCODE = '42501';
    END IF;
    IF NOT (
      (OLD.organisation_id IS NOT NULL AND public.suite_can_review_screening(OLD.organisation_id))
      OR (OLD.organisation_id IS NULL AND OLD.user_id = auth.uid())
    ) THEN
      RAISE EXCEPTION 'Only a reviewer can revoke an exception.'
        USING ERRCODE = '42501';
    END IF;
    NEW.revoked_at := now();
  END IF;

  RETURN NEW;
END $function$;