import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useCourseGate } from "@/hooks/useCourseGate";

const state = vi.hoisted(() => ({ expires: null as string | null, queriedSlugs: [] as string[] }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "test-learner" }, isLoading: false }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: (table: string) => {
  const chain: any = {
    select: () => chain, eq: () => chain,
    maybeSingle: async () => ({ data: table === "academy_courses" ? { id: "ownership-course", slug: "beneficial-ownership-ubo-transparency", title: "UBO", price_eur_cents: 2900 } : null, error: null }),
    in: async (_column: string, slugs: string[]) => {
      state.queriedSlugs = slugs;
      return { data: slugs.includes("beneficial-ownership") ? [{ course_slug: "beneficial-ownership", status: "paid", expires_at: state.expires }] : [], error: null };
    },
  };
  return chain;
} } }));
beforeEach(() => { cleanup(); state.expires = null; state.queriedSlugs = []; });
const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>;
describe("legacy ownership purchase access", () => {
  it("opens the consolidated workshop for a learner holding an active legacy purchase", async () => {
    const { result } = renderHook(() => useCourseGate("beneficial-ownership-ubo-transparency"), { wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(state.queriedSlugs).toContain("beneficial-ownership");
    expect(result.current.isAccessible).toBe(true);
    expect(result.current.requiresPurchase).toBe(false);
  });
  it("does not extend an expired legacy purchase", async () => {
    state.expires = "2020-01-01T00:00:00Z";
    const { result } = renderHook(() => useCourseGate("beneficial-ownership-ubo-transparency"), { wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.isAccessible).toBe(false);
    expect(result.current.requiresPurchase).toBe(true);
  });
});
