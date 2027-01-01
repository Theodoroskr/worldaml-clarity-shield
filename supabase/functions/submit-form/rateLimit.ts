export type FormRateLimit = { available: boolean; allowed: boolean; remaining: number };

/** A missing or broken limiter must never be interpreted as permission. */
export async function consumeRateLimit(
  client: { rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> },
  key: string,
  max: number,
  windowSeconds: number,
): Promise<FormRateLimit> {
  const unavailable = { available: false, allowed: false, remaining: 0 };
  try {
    const { data, error } = await client.rpc("consume_form_rate_limit", {
      p_key: key, p_max: max, p_window_seconds: windowSeconds,
    });
    if (error) return unavailable;
    const row = (Array.isArray(data) ? data[0] : data) as { allowed?: unknown; remaining?: unknown } | null;
    if (!row || typeof row.allowed !== "boolean" || typeof row.remaining !== "number" ||
      !Number.isFinite(row.remaining) || row.remaining < 0) return unavailable;
    return { available: true, allowed: row.allowed, remaining: row.remaining };
  } catch {
    return unavailable;
  }
}