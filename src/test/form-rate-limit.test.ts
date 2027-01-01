import { describe, expect, it, vi } from "vitest";
import { consumeRateLimit } from "../../supabase/functions/submit-form/rateLimit";

describe("Form rate-limit availability", () => {
  it.each([
    { data: null, error: { message: "unavailable" } },
    { data: null, error: null },
    { data: [], error: null },
    { data: [{ allowed: true }], error: null },
    { data: [{ allowed: "true", remaining: 5 }], error: null },
  ])("fails closed for an unavailable or malformed response %j", async (result) => {
    const rpc = vi.fn().mockResolvedValue(result);
    expect(await consumeRateLimit({ rpc }, "ip:test", 5, 3600)).toEqual({ available: false, allowed: false, remaining: 0 });
  });
  it("fails closed when the lookup throws", async () => {
    const rpc = vi.fn().mockRejectedValue(new Error("offline"));
    expect(await consumeRateLimit({ rpc }, "nonce:test", 1, 1800)).toEqual({ available: false, allowed: false, remaining: 0 });
  });
  it.each([true, false])("preserves an explicit allowed=%s decision", async (allowed) => {
    const rpc = vi.fn().mockResolvedValue({ data: [{ allowed, remaining: allowed ? 4 : 0 }], error: null });
    expect(await consumeRateLimit({ rpc }, "ip:test", 5, 3600)).toEqual({ available: true, allowed, remaining: allowed ? 4 : 0 });
    expect(rpc).toHaveBeenCalledWith("consume_form_rate_limit", { p_key: "ip:test", p_max: 5, p_window_seconds: 3600 });
  });
});