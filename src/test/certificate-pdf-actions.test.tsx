import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import CertificatePdfActions from "@/components/academy/CertificatePdfActions";
const mocks = vi.hoisted(() => ({ invoke: vi.fn(), user: null as any, open: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: mocks.invoke } } }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: mocks.user }) }));
vi.mock("@/contexts/RegionContext", () => ({ useRegion: () => ({ region: "eu-me" }) }));
vi.mock("@/lib/openExternalCheckout", () => ({ openExternalCheckout: mocks.open, readEdgeFunctionError: async () => "Payment not completed" }));
function show(path = "/academy/certificate/abc") {
  return render(<MemoryRouter initialEntries={[path]}><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><CertificatePdfActions token="abc" /></QueryClientProvider></MemoryRouter>);
}
beforeEach(() => { vi.clearAllMocks(); mocks.user = null; });
describe("learner PDF checkout controls", () => {
  it("asks signed-out learners to sign in, without pretending payment happened", async () => {
    mocks.invoke.mockResolvedValue({ data: { pdfAvailable: false, owner: false } }); show();
    expect(await screen.findByRole("link", { name: "Sign in to get PDF — €4.99" })).toHaveAttribute("href", expect.stringContaining("/academy/login?redirect="));
  });
  it("preserves included certificates without offering checkout", async () => {
    mocks.invoke.mockResolvedValue({ data: { pdfAvailable: true, included: true } }); show();
    expect(await screen.findByRole("button", { name: "Download Certificate (PDF)" })).toBeEnabled();
    expect(screen.queryByRole("link", { name: /Sign in/ })).not.toBeInTheDocument();
  });
  it("starts a €4.99 checkout for the award owner", async () => {
    mocks.user = { id: "learner" };
    mocks.invoke.mockImplementation(async (_, { body }) => ({ data: body.action === "status" ? { pdfAvailable: false, owner: true } : { url: "https://checkout.stripe.com/test" } })); show();
    fireEvent.click(await screen.findByRole("button", { name: "Get verified PDF — €4.99" }));
    await waitFor(() => expect(mocks.open).toHaveBeenCalledWith("https://checkout.stripe.com/test"));
    expect(mocks.invoke).toHaveBeenCalledWith("academy-certificate", { body: { action: "checkout", token: "abc", currency: "eur" } });
  });
  it("keeps a failed verification locked and allows retry", async () => {
    mocks.user = { id: "learner" };
    mocks.invoke.mockImplementation(async (_, { body }) => body.action === "verify" ? { error: new Error("not paid") } : { data: { pdfAvailable: false, owner: true } });
    show("/academy/certificate/abc?certificate_purchase=success&session_id=cs_unpaid");
    expect(await screen.findByRole("button", { name: "Check payment again" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Download Certificate (PDF)" })).not.toBeInTheDocument();
  });
  it("recovers an access request failure", async () => {
    mocks.invoke.mockResolvedValue({ error: new Error("offline") }); show();
    expect(await screen.findByRole("button", { name: "Retry PDF access" })).toBeEnabled();
  });
});
