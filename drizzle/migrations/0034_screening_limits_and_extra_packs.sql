-- 1. Catalogue of extra packs clients can buy themselves.
CREATE TABLE public.screening_extra_packs (
  key text PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('searches', 'monitoring')),
  quantity integer NOT NULL CHECK (quantity > 0),
  price_cents integer NOT NULL CHECK (price_cents > 0),
  currency text NOT NULL DEFAULT 'eur',
  label text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.screening_extra_packs TO authenticated;
GRANT ALL ON public.screening_extra_packs TO service_role;
ALTER TABLE public.screening_extra_packs ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Signed-in users read active extra packs" ON public.screening_extra_packs
  FOR SELECT TO authenticated
  USING (active OR public.has_role(auth.uid(), 'admin'::app_role));

INSERT INTO public.screening_extra_packs (key, kind, quantity, price_cents, label, sort_order) VALUES
  ('searches_100', 'searches', 100, 15000, '100 extra screening searches', 1),
  ('searches_500', 'searches', 500, 70000, '500 extra screening searches', 2),
  ('monitoring_100', 'monitoring', 100, 12000, '100 extra monitored entities', 3);

-- 2. Extra allowances held by a company (purchased or granted by WorldAML).
CREATE TABLE public.screening_quota_extras (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL REFERENCES public.suite_organizations(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('searches', 'monitoring')),
  quantity integer NOT NULL CHECK (quantity > 0),
  source text NOT NULL CHECK (source IN ('purchase', 'admin')),
  pack_key text,
  amount_cents integer,
  currency text,
  stripe_session_id text UNIQUE,
  note text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid
);
CREATE INDEX screening_quota_extras_org_kind_idx ON public.screening_quota_extras (organisation_id, kind);
GRANT SELECT ON public.screening_quota_extras TO authenticated;
GRANT ALL ON public.screening_quota_extras TO service_role;
ALTER TABLE public.screening_quota_extras ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Screening users and admins read extra allowances" ON public.screening_quota_extras
  FOR SELECT TO authenticated
  USING (public.screening_org_entitled(organisation_id) OR public.has_role(auth.uid(), 'admin'::app_role));

-- 3. Unexpired, unrevoked extras for one company and kind.
CREATE OR REPLACE FUNCTION public.screening_extra_allowance(_org uuid, _kind text)
RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  SELECT COALESCE(sum(e.quantity), 0)::integer
    FROM public.screening_quota_extras e
   WHERE e.organisation_id = _org
     AND e.kind = _kind
     AND e.revoked_at IS NULL
     AND (e.expires_at IS NULL OR e.expires_at > now());
$$;
REVOKE ALL ON FUNCTION public.screening_extra_allowance(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.screening_extra_allowance(uuid, text) TO service_role;

-- 4. Effective limits = package limits + extras (NULL stays unlimited).
CREATE OR REPLACE FUNCTION public.get_screening_org_quota(_org_id uuid)
 RETURNS TABLE(plan text, status text, search_quota_annual integer, monitor_quota integer, seat_quota integer, current_period_end timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT
    pa.plan::text,
    pa.status::text,
    COALESCE((pa.metadata->>'search_quota_annual')::integer, s.search_quota_annual)
      + public.screening_extra_allowance(pa.organisation_id, 'searches'),
    COALESCE((pa.metadata->>'monitor_quota')::integer, s.monitor_quota)
      + public.screening_extra_allowance(pa.organisation_id, 'monitoring'),
    COALESCE(pa.seats, s.seat_quota),
    pa.current_period_end
  FROM public.product_access pa
  LEFT JOIN public.screening_subscriptions s
    ON s.organisation_id = pa.organisation_id
  WHERE pa.organisation_id = _org_id
    AND pa.product = 'screening'::public.product_key
    AND pa.status IN ('active', 'trial')
    AND (
      COALESCE(auth.role(), '') NOT IN ('authenticated', 'anon')
      OR (auth.uid() IS NOT NULL AND (
        public.has_role(auth.uid(), 'admin'::app_role)
        OR EXISTS (SELECT 1 FROM public.suite_org_members m
                    WHERE m.organization_id = _org_id AND m.user_id = auth.uid())
        OR EXISTS (SELECT 1 FROM public.product_members pm
                    WHERE pm.organisation_id = _org_id AND pm.user_id = auth.uid()
                      AND pm.product = 'screening'::public.product_key)))
    )
  ORDER BY pa.created_at DESC
  LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION public.current_user_screening_entitlement()
 RETURNS TABLE(has_access boolean, is_admin boolean, plan text, status text, search_quota_annual integer, monitor_quota integer, seat_quota integer, seats_used integer, monitored_entity_quota integer, current_period_end timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user uuid := auth.uid();
BEGIN
  IF v_user IS NULL THEN
    RETURN QUERY SELECT false, false, NULL::text, NULL::text,
                        NULL::integer, NULL::integer, NULL::integer, NULL::integer,
                        NULL::integer, NULL::timestamptz;
    RETURN;
  END IF;

  IF public.has_role(v_user, 'admin') THEN
    RETURN QUERY SELECT true, true, 'admin'::text, 'active'::text,
                        NULL::integer, NULL::integer, NULL::integer, NULL::integer,
                        NULL::integer, NULL::timestamptz;
    RETURN;
  END IF;

  -- Registry lookup (product_access + screening_subscriptions quota + extras)
  RETURN QUERY
  SELECT true,
    (pm.role = 'admin'::public.product_role),
    pa.plan,
    pa.status::text,
    COALESCE((pa.metadata->>'search_quota_annual')::integer, s.search_quota_annual)
      + public.screening_extra_allowance(pa.organisation_id, 'searches'),
    COALESCE((pa.metadata->>'monitor_quota')::integer, s.monitor_quota)
      + public.screening_extra_allowance(pa.organisation_id, 'monitoring'),
    COALESCE(pa.seats, s.seat_quota),
    pa.seats_used,
    COALESCE(s.monitored_entity_quota, s.monitor_quota)
      + public.screening_extra_allowance(pa.organisation_id, 'monitoring'),
    pa.current_period_end
  FROM public.product_access pa
  JOIN public.product_members pm
    ON pm.organisation_id = pa.organisation_id AND pm.product = pa.product
  LEFT JOIN public.screening_subscriptions s
    ON s.organisation_id = pa.organisation_id
  WHERE pa.product = 'screening'::public.product_key
    AND pa.status IN ('active', 'trial')
    AND pm.user_id = v_user
  ORDER BY pa.created_at DESC
  LIMIT 1;

  IF NOT FOUND THEN
    -- Legacy fallback
    RETURN QUERY
    SELECT true,
      false,
      s.plan,
      s.status,
      s.search_quota_annual + public.screening_extra_allowance(s.organisation_id, 'searches'),
      s.monitor_quota + public.screening_extra_allowance(s.organisation_id, 'monitoring'),
      s.seat_quota,
      NULL::integer,
      s.monitored_entity_quota + public.screening_extra_allowance(s.organisation_id, 'monitoring'),
      s.current_period_end
    FROM public.screening_subscriptions s
    JOIN public.suite_org_members m
      ON m.organization_id = s.organisation_id AND m.user_id = v_user
    WHERE s.status IN ('active', 'trialing')
    ORDER BY s.created_at DESC
    LIMIT 1;
  END IF;

  IF NOT FOUND THEN
    RETURN QUERY SELECT false, false, NULL::text, NULL::text,
                        NULL::integer, NULL::integer, NULL::integer, NULL::integer,
                        NULL::integer, NULL::timestamptz;
  END IF;
END;
$function$;

-- 5. Admin actions (checked inside the body, audited).
CREATE OR REPLACE FUNCTION public.admin_set_screening_limits(
  _organisation_id uuid, _search_quota integer, _monitor_quota integer, _note text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_pa public.product_access%ROWTYPE;
  v_prev jsonb;
  v_new jsonb;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin'::app_role) THEN
    RAISE EXCEPTION 'Not authorised' USING ERRCODE = '42501';
  END IF;
  IF (_search_quota IS NOT NULL AND (_search_quota < 0 OR _search_quota > 10000000))
     OR (_monitor_quota IS NOT NULL AND (_monitor_quota < 0 OR _monitor_quota > 10000000)) THEN
    RAISE EXCEPTION 'Limits must be between 0 and 10,000,000';
  END IF;

  SELECT * INTO v_pa FROM public.product_access
   WHERE organisation_id = _organisation_id AND product = 'screening'::public.product_key
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This company has no Screening access yet. Grant it in Client Access first.';
  END IF;

  v_prev := jsonb_build_object(
    'search_quota_annual', COALESCE((v_pa.metadata->>'search_quota_annual')::integer,
      (SELECT s.search_quota_annual FROM public.screening_subscriptions s
        WHERE s.organisation_id = _organisation_id ORDER BY s.created_at DESC LIMIT 1)),
    'monitor_quota', COALESCE((v_pa.metadata->>'monitor_quota')::integer,
      (SELECT s.monitor_quota FROM public.screening_subscriptions s
        WHERE s.organisation_id = _organisation_id ORDER BY s.created_at DESC LIMIT 1)));
  v_new := jsonb_build_object('search_quota_annual', _search_quota, 'monitor_quota', _monitor_quota);

  UPDATE public.product_access
     SET metadata = (v_pa.metadata - 'search_quota_annual' - 'monitor_quota')
                    || jsonb_strip_nulls(v_new)
                    || jsonb_build_object('limits_set_by_admin', true),
         updated_at = now()
   WHERE id = v_pa.id;

  UPDATE public.screening_subscriptions
     SET search_quota_annual = _search_quota,
         monitor_quota = _monitor_quota,
         monitored_entity_quota = COALESCE(_monitor_quota, monitored_entity_quota),
         updated_at = now()
   WHERE organisation_id = _organisation_id;

  PERFORM public.log_admin_access_event(
    _organisation_id::text, 'screening_limits_changed', NULLIF(btrim(COALESCE(_note, '')), ''),
    v_prev::text, v_new::text);

  RETURN jsonb_build_object('previous', v_prev, 'new', v_new);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_grant_screening_extra(
  _organisation_id uuid, _kind text, _quantity integer, _note text DEFAULT NULL, _expires_at timestamptz DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_id uuid;
  v_expires timestamptz;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin'::app_role) THEN
    RAISE EXCEPTION 'Not authorised' USING ERRCODE = '42501';
  END IF;
  IF _kind NOT IN ('searches', 'monitoring') THEN
    RAISE EXCEPTION 'Unknown allowance type';
  END IF;
  IF _quantity IS NULL OR _quantity < 1 OR _quantity > 1000000 THEN
    RAISE EXCEPTION 'Quantity must be between 1 and 1,000,000';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.product_access pa
                  WHERE pa.organisation_id = _organisation_id AND pa.product = 'screening'::public.product_key) THEN
    RAISE EXCEPTION 'This company has no Screening access yet. Grant it in Client Access first.';
  END IF;
  IF _expires_at IS NOT NULL AND _expires_at <= now() THEN
    RAISE EXCEPTION 'The expiry date must be in the future';
  END IF;

  v_expires := COALESCE(_expires_at,
    (SELECT pa.current_period_end FROM public.product_access pa
      WHERE pa.organisation_id = _organisation_id AND pa.product = 'screening'::public.product_key
        AND pa.current_period_end > now()),
    now() + interval '1 year');

  INSERT INTO public.screening_quota_extras
    (organisation_id, kind, quantity, source, note, created_by, expires_at)
  VALUES (_organisation_id, _kind, _quantity, 'admin', NULLIF(btrim(COALESCE(_note, '')), ''), auth.uid(), v_expires)
  RETURNING id INTO v_id;

  PERFORM public.log_admin_access_event(
    _organisation_id::text, 'screening_extra_granted', NULLIF(btrim(COALESCE(_note, '')), ''),
    NULL, jsonb_build_object('kind', _kind, 'quantity', _quantity, 'expires_at', v_expires)::text);
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_revoke_screening_extra(_extra_id uuid, _note text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_row public.screening_quota_extras%ROWTYPE;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin'::app_role) THEN
    RAISE EXCEPTION 'Not authorised' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_row FROM public.screening_quota_extras WHERE id = _extra_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Extra allowance not found'; END IF;
  IF v_row.revoked_at IS NOT NULL THEN RETURN; END IF;

  UPDATE public.screening_quota_extras
     SET revoked_at = now(), revoked_by = auth.uid()
   WHERE id = _extra_id;

  PERFORM public.log_admin_access_event(
    v_row.organisation_id::text, 'screening_extra_revoked', NULLIF(btrim(COALESCE(_note, '')), ''),
    jsonb_build_object('kind', v_row.kind, 'quantity', v_row.quantity, 'source', v_row.source)::text, NULL);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_set_screening_limits(uuid, integer, integer, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_grant_screening_extra(uuid, text, integer, text, timestamptz) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_revoke_screening_extra(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_screening_limits(uuid, integer, integer, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_grant_screening_extra(uuid, text, integer, text, timestamptz) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_revoke_screening_extra(uuid, text) TO authenticated, service_role;

-- 6. Admin overview: package limits, extras and usage per company.
CREATE OR REPLACE FUNCTION public.admin_screening_overview()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  result jsonb;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Not authorised';
  END IF;

  SELECT jsonb_build_object(
    'totals', (
      SELECT jsonb_build_object(
        'active_subscriptions', (SELECT count(*) FROM public.screening_subscriptions WHERE status = 'active'),
        'total_subscriptions', (SELECT count(*) FROM public.screening_subscriptions),
        'searches_30d', (SELECT count(*) FROM public.screening_searches WHERE created_at > now() - interval '30 days'),
        'open_cases', (SELECT count(*) FROM public.screening_cases WHERE status NOT IN ('closed','false_positives_resolved','no_potential_matches')),
        'monitored_subjects', (SELECT count(*) FROM public.monitoring_subjects WHERE status = 'active'),
        'pending_modules', (SELECT count(*) FROM public.screening_org_modules WHERE status = 'requested'),
        'active_modules', (SELECT count(*) FROM public.screening_org_modules WHERE status = 'active')
      )
    ),
    'subscriptions', COALESCE((
      SELECT jsonb_agg(x ORDER BY x->>'created_at' DESC)
      FROM (
        SELECT jsonb_build_object(
          'id', s.id,
          'organisation_id', s.organisation_id,
          'organisation_name', o.name,
          'plan', COALESCE(pa.plan, s.plan),
          'status', s.status,
          'access_status', pa.status,
          'search_quota_annual', COALESCE((pa.metadata->>'search_quota_annual')::integer, s.search_quota_annual),
          'monitor_quota', COALESCE((pa.metadata->>'monitor_quota')::integer, s.monitor_quota),
          'seat_quota', COALESCE(pa.seats, s.seat_quota),
          'monitored_entity_quota', s.monitored_entity_quota,
          'extra_searches', public.screening_extra_allowance(s.organisation_id, 'searches'),
          'extra_monitoring', public.screening_extra_allowance(s.organisation_id, 'monitoring'),
          'searches_used', (
            SELECT count(*) FROM public.screening_searches ss
             WHERE ss.organisation_id = s.organisation_id AND ss.status = 'completed'
               AND ss.created_at >= COALESCE(COALESCE(pa.current_period_end, s.current_period_end) - interval '1 year', date_trunc('year', now()))
               AND ss.created_at <= COALESCE(COALESCE(pa.current_period_end, s.current_period_end), now())),
          'monitored_used', (
            SELECT count(*) FROM public.monitoring_subjects ms
             WHERE ms.organisation_id = s.organisation_id AND ms.status IN ('active', 'paused')),
          'current_period_end', COALESCE(pa.current_period_end, s.current_period_end),
          'created_at', s.created_at,
          'stripe_subscription_id', s.stripe_subscription_id
        ) AS x
        FROM public.screening_subscriptions s
        LEFT JOIN public.suite_organizations o ON o.id = s.organisation_id
        LEFT JOIN public.product_access pa
          ON pa.organisation_id = s.organisation_id AND pa.product = 'screening'::public.product_key
      ) t
    ), '[]'::jsonb),
    'extras', COALESCE((
      SELECT jsonb_agg(x ORDER BY x->>'created_at' DESC)
      FROM (
        SELECT jsonb_build_object(
          'id', e.id,
          'organisation_id', e.organisation_id,
          'organisation_name', o.name,
          'kind', e.kind,
          'quantity', e.quantity,
          'source', e.source,
          'pack_key', e.pack_key,
          'amount_cents', e.amount_cents,
          'currency', e.currency,
          'note', e.note,
          'created_at', e.created_at,
          'expires_at', e.expires_at,
          'revoked_at', e.revoked_at
        ) AS x
        FROM public.screening_quota_extras e
        LEFT JOIN public.suite_organizations o ON o.id = e.organisation_id
        ORDER BY e.created_at DESC
        LIMIT 500
      ) t
    ), '[]'::jsonb),
    'modules', COALESCE((
      SELECT jsonb_agg(x ORDER BY x->>'requested_at' DESC)
      FROM (
        SELECT jsonb_build_object(
          'id', m.id,
          'organisation_id', m.organisation_id,
          'organisation_name', o.name,
          'module', m.module,
          'status', m.status,
          'monthly_price_eur', m.monthly_price_eur,
          'requested_at', m.requested_at,
          'activated_at', m.activated_at,
          'cancelled_at', m.cancelled_at,
          'current_period_end', m.current_period_end,
          'notes', m.notes,
          'requested_by_email', p.email
        ) AS x
        FROM public.screening_org_modules m
        LEFT JOIN public.suite_organizations o ON o.id = m.organisation_id
        LEFT JOIN public.profiles p ON p.id = m.requested_by
      ) t
    ), '[]'::jsonb),
    'organisations', COALESCE((
      SELECT jsonb_agg(x ORDER BY (x->>'searches_30d')::int DESC)
      FROM (
        SELECT jsonb_build_object(
          'organisation_id', o.id,
          'organisation_name', o.name,
          'country', o.country,
          'members', (SELECT count(*) FROM public.suite_org_members mm WHERE mm.organization_id = o.id),
          'searches_30d', (SELECT count(*) FROM public.screening_searches ss WHERE ss.organisation_id = o.id AND ss.created_at > now() - interval '30 days'),
          'searches_total', (SELECT count(*) FROM public.screening_searches ss WHERE ss.organisation_id = o.id),
          'open_cases', (SELECT count(*) FROM public.screening_cases sc WHERE sc.organisation_id = o.id AND sc.status NOT IN ('closed','false_positives_resolved','no_potential_matches')),
          'monitored', (SELECT count(*) FROM public.monitoring_subjects ms WHERE ms.organisation_id = o.id AND ms.status = 'active'),
          'subscription_status', (SELECT s.status FROM public.screening_subscriptions s WHERE s.organisation_id = o.id ORDER BY s.created_at DESC LIMIT 1),
          'plan', (SELECT s.plan FROM public.screening_subscriptions s WHERE s.organisation_id = o.id ORDER BY s.created_at DESC LIMIT 1)
        ) AS x
        FROM public.suite_organizations o
      ) t
    ), '[]'::jsonb),
    'recent_searches', COALESCE((
      SELECT jsonb_agg(x ORDER BY x->>'created_at' DESC)
      FROM (
        SELECT jsonb_build_object(
          'id', ss.id,
          'reference', ss.reference,
          'organisation_name', o.name,
          'status', ss.status,
          'created_at', ss.created_at,
          'monitoring_requested', ss.monitoring_requested
        ) AS x
        FROM public.screening_searches ss
        LEFT JOIN public.suite_organizations o ON o.id = ss.organisation_id
        ORDER BY ss.created_at DESC
        LIMIT 25
      ) t
    ), '[]'::jsonb)
  ) INTO result;

  RETURN result;
END;
$function$;