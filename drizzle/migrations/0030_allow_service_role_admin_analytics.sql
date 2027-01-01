DO $$
DECLARE
  d text;
  old_check text := $old$IF NOT public.has_role(auth.uid(), 'admin') THEN$old$;
  new_check text := $new$IF NOT (COALESCE(auth.role(), '') = 'service_role' OR (auth.uid() IS NOT NULL AND public.has_role(auth.uid(), 'admin'::app_role))) THEN$new$;
BEGIN
  SELECT pg_get_functiondef('public.admin_analytics(timestamptz,timestamptz)'::regprocedure) INTO d;
  IF position(old_check in d) = 0 THEN
    RAISE EXCEPTION 'Expected admin analytics authorization check was not found';
  END IF;
  d := replace(d, old_check, new_check);
  EXECUTE d;
END
$$;