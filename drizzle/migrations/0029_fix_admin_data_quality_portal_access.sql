CREATE OR REPLACE FUNCTION public.admin_data_quality()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE result JSONB;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'not authorised';
  END IF;

  SELECT jsonb_build_object(
    'stale_pending_payments', COALESCE((SELECT jsonb_agg(x) FROM (
        SELECT a.id, a.user_id, a.course_slug, a.amount_cents, a.created_at, a.stripe_session_id
        FROM public.academy_course_purchases a
        WHERE a.status = 'pending' AND a.created_at < now() - interval '2 hours'
        ORDER BY a.created_at DESC LIMIT 50) x), '[]'::jsonb),
    'purchases_without_user', COALESCE((SELECT jsonb_agg(x) FROM (
        SELECT a.id, a.course_slug, a.created_at FROM public.academy_course_purchases a
        LEFT JOIN public.profiles p ON p.id = a.user_id
        WHERE p.id IS NULL ORDER BY a.created_at DESC LIMIT 50) x), '[]'::jsonb),
    'portal_access_without_partner_record', COALESCE((SELECT jsonb_agg(x) FROM (
        SELECT pa.id, pa.display_name, pa.user_id FROM public.partners pa
        WHERE pa.portal_access = 'active' AND pa.is_active IS NOT TRUE LIMIT 50) x), '[]'::jsonb),
    'orphaned_business_members', COALESCE((SELECT jsonb_agg(x) FROM (
        SELECT m.id, m.user_id, m.business_account_id FROM public.business_members m
        LEFT JOIN public.business_accounts b ON b.id = m.business_account_id
        WHERE b.id IS NULL LIMIT 50) x), '[]'::jsonb),
    'duplicate_identities', COALESCE((SELECT jsonb_agg(x) FROM (
        SELECT lower(p.email) AS email, count(*) AS profiles
        FROM public.profiles p WHERE p.email IS NOT NULL
        GROUP BY lower(p.email) HAVING count(*) > 1 LIMIT 50) x), '[]'::jsonb),
    'approved_apps_without_partner', COALESCE((SELECT jsonb_agg(x) FROM (
        SELECT ap.id, ap.company_name, ap.contact_email FROM public.partner_applications ap
        LEFT JOIN public.partners pa ON pa.user_id = ap.user_id
        WHERE ap.status = 'approved' AND pa.id IS NULL LIMIT 50) x), '[]'::jsonb),
    'generated_at', to_jsonb(now())
  ) INTO result;

  RETURN result;
END;
$function$;