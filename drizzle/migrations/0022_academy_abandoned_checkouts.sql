-- Abandoned Academy checkouts are recorded as 'expired'; 'failed' means a payment was actually attempted and declined.
CREATE OR REPLACE FUNCTION public.validate_academy_purchase_status()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $function$
BEGIN
  IF NEW.status NOT IN ('pending', 'paid', 'failed', 'expired', 'refunded') THEN
    RAISE EXCEPTION 'Invalid academy purchase status: %', NEW.status;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.trg_notify_academy_purchase()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  IF NEW.status = 'failed' THEN
    IF EXISTS (SELECT 1 FROM public.academy_course_purchases q
                WHERE q.user_id = NEW.user_id AND q.course_slug = NEW.course_slug AND q.status = 'paid') THEN
      PERFORM public.admin_notify_resolve('purchase_failed', NEW.id, 'Buyer paid on a later attempt');
    ELSE
      PERFORM public.admin_notify_upsert('finance','purchase_failed','academy_purchase', NEW.id,
        'Academy payment failed',
        'Payment failed for ' || COALESCE(NEW.course_slug,'a course') || ' (' || COALESCE(NEW.currency,'EUR') || ' ' || (COALESCE(NEW.amount_cents,0)/100.0)::text || ')',
        'critical','/admin/purchase-status','/admin/purchase-status',
        jsonb_build_object('course', NEW.course_slug));
    END IF;
  ELSIF NEW.status = 'pending' THEN
    NULL; -- stale pending handled by the sweep
  ELSE
    PERFORM public.admin_notify_resolve('purchase_failed', NEW.id, 'Purchase ' || NEW.status);
    PERFORM public.admin_notify_resolve('purchase_stale_pending', NEW.id, 'Purchase ' || NEW.status);
    PERFORM public.admin_notify_resolve('purchase_reconciliation', NEW.id, 'Purchase ' || NEW.status);
    IF NEW.status = 'paid' THEN
      UPDATE public.admin_notifications n
         SET status = 'resolved', resolved_at = now(), resolution_note = 'Buyer paid on a later attempt'
       WHERE n.event_type = 'purchase_failed' AND n.status = 'open'
         AND n.entity_id IN (SELECT f.id FROM public.academy_course_purchases f
                              WHERE f.user_id = NEW.user_id AND f.course_slug = NEW.course_slug AND f.status = 'failed');
    END IF;
  END IF;
  RETURN NEW;
END; $function$;

CREATE OR REPLACE FUNCTION public.admin_notifications_sync_core()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  -- Partner applications pending
  PERFORM public.admin_notify_upsert('partners','partner_application_pending','partner_application', a.id,
    'Partner application awaiting review', COALESCE(a.company_name,'A company') || ' is awaiting review',
    'action_required','/admin/partners','/admin/partners', jsonb_build_object('company', a.company_name))
  FROM public.partner_applications a WHERE a.status = 'pending';

  UPDATE public.admin_notifications n SET status='resolved', resolved_at=now(), resolution_note='Application no longer pending'
   WHERE n.event_type='partner_application_pending' AND n.status='open'
     AND NOT EXISTS (SELECT 1 FROM public.partner_applications a WHERE a.id = n.entity_id AND a.status='pending');

  -- Deals pending
  PERFORM public.admin_notify_upsert('partners','partner_deal_pending','deal_registration', d.id,
    'Deal registration awaiting approval', COALESCE(d.prospect_company,'A prospect') || ' registered by a partner',
    'action_required','/admin/partners','/admin/partners', jsonb_build_object('prospect', d.prospect_company))
  FROM public.deal_registrations d WHERE d.status = 'pending';

  UPDATE public.admin_notifications n SET status='resolved', resolved_at=now(), resolution_note='Deal no longer pending'
   WHERE n.event_type='partner_deal_pending' AND n.status='open'
     AND NOT EXISTS (SELECT 1 FROM public.deal_registrations d WHERE d.id = n.entity_id AND d.status='pending');

  -- Failed academy payments
  PERFORM public.admin_notify_upsert('finance','purchase_failed','academy_purchase', p.id,
    'Academy payment failed',
    'Payment failed for ' || COALESCE(p.course_slug,'a course'),
    'critical','/admin/purchase-status','/admin/purchase-status', jsonb_build_object('course', p.course_slug))
  FROM public.academy_course_purchases p
  WHERE p.status = 'failed'
    AND NOT EXISTS (SELECT 1 FROM public.academy_course_purchases q
                     WHERE q.user_id = p.user_id AND q.course_slug = p.course_slug AND q.status = 'paid');

  UPDATE public.admin_notifications n SET status='resolved', resolved_at=now(), resolution_note='Payment no longer failed'
   WHERE n.event_type='purchase_failed' AND n.status='open'
     AND NOT EXISTS (SELECT 1 FROM public.academy_course_purchases p
                      WHERE p.id = n.entity_id AND p.status = 'failed'
                        AND NOT EXISTS (SELECT 1 FROM public.academy_course_purchases q
                                         WHERE q.user_id = p.user_id AND q.course_slug = p.course_slug AND q.status = 'paid'));

  -- Stale pending payments (> 24h)
  PERFORM public.admin_notify_upsert('finance','purchase_stale_pending','academy_purchase', p.id,
    'Stale pending payment',
    'Payment for ' || COALESCE(p.course_slug,'a course') || ' has been pending since ' || to_char(p.created_at,'DD Mon YYYY'),
    'attention','/admin/purchase-status','/admin/purchase-status', jsonb_build_object('course', p.course_slug))
  FROM public.academy_course_purchases p
  WHERE p.status = 'pending' AND p.created_at < now() - interval '24 hours';

  UPDATE public.admin_notifications n SET status='resolved', resolved_at=now(), resolution_note='Pending payment cleared'
   WHERE n.event_type='purchase_stale_pending' AND n.status='open'
     AND NOT EXISTS (SELECT 1 FROM public.academy_course_purchases p WHERE p.id = n.entity_id AND p.status='pending');

  -- Reconciliation candidates: paid-looking records missing a Stripe reference, or paid without paid_at
  PERFORM public.admin_notify_upsert('finance','purchase_reconciliation','academy_purchase', p.id,
    'Purchase requires reconciliation',
    'Purchase for ' || COALESCE(p.course_slug,'a course') || ' may not match the payment provider record',
    'attention','/admin/reconcile-purchases','/admin/reconcile-purchases', jsonb_build_object('course', p.course_slug))
  FROM public.academy_course_purchases p
  WHERE p.status IN ('paid','completed') AND (p.stripe_session_id IS NULL AND p.stripe_payment_intent_id IS NULL OR p.paid_at IS NULL);

  UPDATE public.admin_notifications n SET status='resolved', resolved_at=now(), resolution_note='Reconciled'
   WHERE n.event_type='purchase_reconciliation' AND n.status='open'
     AND NOT EXISTS (
       SELECT 1 FROM public.academy_course_purchases p WHERE p.id = n.entity_id
        AND p.status IN ('paid','completed')
        AND (p.stripe_session_id IS NULL AND p.stripe_payment_intent_id IS NULL OR p.paid_at IS NULL));

  -- Failed report runs (last 30 days)
  PERFORM public.admin_notify_upsert('reports','report_failed','report_run', r.id,
    'Scheduled report failed', COALESCE(r.report_name,'A report') || ' failed to send',
    'action_required','/admin/reports','/admin/reports', jsonb_build_object('report_id', r.report_id))
  FROM public.admin_report_runs r
  WHERE r.status IN ('failed','error') AND r.created_at > now() - interval '30 days';

  -- New leads awaiting review (last 60 days)
  PERFORM public.admin_notify_upsert('marketing',
    CASE WHEN f.form_type ILIKE '%demo%' THEN 'demo_request' ELSE 'new_lead' END,
    'form_submission', f.id,
    CASE WHEN f.form_type ILIKE '%demo%' THEN 'New demo request' ELSE 'New enquiry awaiting review' END,
    COALESCE(f.first_name || ' ' || f.last_name, f.email) || COALESCE(' — ' || f.company,''),
    'attention','/admin/dashboard','/admin/dashboard', jsonb_build_object('email', f.email))
  FROM public.form_submissions f
  WHERE COALESCE(f.lead_status,'new') IN ('new','pending') AND f.created_at > now() - interval '60 days';

  UPDATE public.admin_notifications n SET status='resolved', resolved_at=now(), resolution_note='Lead processed'
   WHERE n.event_type IN ('new_lead','demo_request') AND n.status='open'
     AND NOT EXISTS (SELECT 1 FROM public.form_submissions f WHERE f.id = n.entity_id AND COALESCE(f.lead_status,'new') IN ('new','pending'));

  -- Partner portal access issues: approved partner without portal access
  PERFORM public.admin_notify_upsert('partners','partner_access_issue','partner', pt.id,
    'Partner portal access issue',
    COALESCE(pt.display_name,'A partner') || ' is active but has no portal access',
    'attention','/admin/partners','/admin/partners', jsonb_build_object('partner', pt.display_name))
  FROM public.partners pt
  WHERE pt.is_active = true AND COALESCE(pt.portal_access,'none') NOT IN ('enabled','active','granted');

  UPDATE public.admin_notifications n SET status='resolved', resolved_at=now(), resolution_note='Portal access granted'
   WHERE n.event_type='partner_access_issue' AND n.status='open'
     AND NOT EXISTS (SELECT 1 FROM public.partners pt WHERE pt.id = n.entity_id
        AND pt.is_active = true AND COALESCE(pt.portal_access,'none') NOT IN ('enabled','active','granted'));
END; $function$;

-- Backfill: the one past checkout where a payment really was attempted keeps 'failed' and gains its payment reference.
UPDATE public.academy_course_purchases
   SET stripe_payment_intent_id = 'pi_3UGYAHLz1lUQpGdD0UZBYhsc'
 WHERE stripe_session_id = 'cs_live_b1Q6x8HR0jCUDxMKCLiG9rAQXbck0OVOANCaQ02KdpUzE4QWUDekKQLxcm'
   AND status = 'failed';

-- Backfill: every other 'failed' row had no payment attempt, so it was an abandoned checkout.
UPDATE public.academy_course_purchases
   SET status = 'expired'
 WHERE status = 'failed' AND stripe_payment_intent_id IS NULL;
