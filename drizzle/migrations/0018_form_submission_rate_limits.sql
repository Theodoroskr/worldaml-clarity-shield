CREATE TABLE IF NOT EXISTS public.form_submission_rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 1,
  reset_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS form_submission_rate_limits_reset_at_idx
  ON public.form_submission_rate_limits (reset_at);

GRANT ALL ON public.form_submission_rate_limits TO service_role;

ALTER TABLE public.form_submission_rate_limits ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.consume_form_rate_limit(
  p_key TEXT,
  p_max INTEGER,
  p_window_seconds INTEGER
)
RETURNS TABLE(allowed BOOLEAN, remaining INTEGER)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count INTEGER;
  v_now TIMESTAMPTZ := now();
  v_reset TIMESTAMPTZ := v_now + make_interval(secs => GREATEST(1, p_window_seconds));
BEGIN
  DELETE FROM public.form_submission_rate_limits WHERE reset_at < v_now;

  INSERT INTO public.form_submission_rate_limits (key, count, reset_at)
  VALUES (p_key, 1, v_reset)
  ON CONFLICT (key) DO UPDATE
    SET count = CASE
      WHEN public.form_submission_rate_limits.reset_at < v_now THEN 1
      ELSE public.form_submission_rate_limits.count + 1
    END,
    reset_at = CASE
      WHEN public.form_submission_rate_limits.reset_at < v_now THEN v_reset
      ELSE public.form_submission_rate_limits.reset_at
    END
  RETURNING public.form_submission_rate_limits.count INTO v_count;

  RETURN QUERY SELECT (v_count <= p_max), GREATEST(0, p_max - v_count);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.consume_form_rate_limit(TEXT, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_form_rate_limit(TEXT, INTEGER, INTEGER) TO service_role;