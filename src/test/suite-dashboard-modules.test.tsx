import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SuiteDashboard from "@/pages/suite/SuiteDashboard";

const state = vi.hoisted(() => ({ kyc: false, screening: false, loading: false, fail: false, tables: [] as string[] }));
vi.mock("@/hooks/useSuiteModules", () => ({ useSuiteModules: () => ({
  isLoading: state.loading,
  canOpen: (path: string) => path === "/suite/screening" ? state.screening : path === "/suite/case-queue" ? state.kyc || state.screening : state.kyc,
}) }));
vi.mock("@/hooks/useOrganisation", () => ({ useOrganisation: () => ({ orgId: "org-1", org: { regulator: "cysec" }, isLoading: false }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: (table: string) => {
  state.tables.push(table);
  const q: any = {};
  for (const method of ["select", "eq", "in", "order", "limit", "gte", "lte"]) q[method] = () => q;
  q.then = (resolve: any) => Promise.resolve({ data: [], count: 7, error: state.fail ? { message: "refused" } : null }).then(resolve);
  return q;
} } }));
vi.mock("recharts", () => {
  const Wrap = ({ children }: any) => <div>{children}</div>;
  return { ResponsiveContainer: Wrap, AreaChart: ({ children }: any) => <svg>{children}</svg>, PieChart: Wrap, Area: () => null, Pie: () => null, Cell: () => null, Tooltip: () => null, XAxis: () => null, YAxis: () => null, CartesianGrid: () => null };
});
const clients: QueryClient[] = [];
function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  clients.push(client);
  return render(<QueryClientProvider client={client}><MemoryRouter><SuiteDashboard /></MemoryRouter></QueryClientProvider>);
}
beforeEach(() => { state.kyc = false; state.screening = false; state.loading = false; state.fail = false; state.tables = []; });
afterEach(() => { cleanup(); clients.splice(0).forEach(c => c.clear()); });
describe("Suite dashboard follows usable modules", () => {
  it("loads only Screening and shared case data for Screening-only members", async () => {
    state.screening = true; mount();
    await screen.findByRole("heading", { name: "Screening Trend" });
    expect(state.tables).toContain("screening_searches");
    expect(state.tables).toContain("suite_cases");
    expect(state.tables).not.toContain("suite_screenings");
    for (const table of ["suite_customers", "suite_alerts", "suite_transactions"]) expect(state.tables).not.toContain(table);
    expect(screen.queryByRole("heading", { name: "Risk Distribution" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Compliance Calendar" })).toBeNull();
    expect(screen.queryByText("SARs Filed")).toBeNull();
    expect(screen.getByText("Case Backlog")).toBeInTheDocument();
  });
  it("does not load or show Screening for KYC-only members", async () => {
    state.kyc = true; mount();
    await screen.findByRole("heading", { name: "Risk Distribution" });
    expect(state.tables).toContain("suite_customers");
    expect(state.tables).not.toContain("screening_searches");
    expect(screen.queryByRole("heading", { name: "Screening Trend" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Compliance Calendar" })).toBeInTheDocument();
  });
  it("shows both groups for members with both modules", async () => {
    state.kyc = true; state.screening = true; mount();
    await screen.findByRole("heading", { name: "Screening Trend" });
    expect(screen.getByRole("heading", { name: "Risk Distribution" })).toBeInTheDocument();
    expect(state.tables).toContain("screening_searches");
    expect(state.tables).toContain("suite_customers");
  });
  it("makes no dashboard reads when neither module is usable", async () => {
    mount();
    await screen.findByRole("heading", { name: "No modules enabled" });
    expect(state.tables).toEqual([]);
    expect(screen.getByRole("button", { name: "Settings → Modules" })).toBeInTheDocument();
  });
  it("waits for access to resolve without reading module data", () => {
    state.loading = true; state.kyc = true; mount();
    expect(screen.getByText("Loading dashboard…")).toBeInTheDocument();
    expect(state.tables).toEqual([]);
  });
  it("reports a refused read rather than showing misleading zero totals", async () => {
    state.screening = true; state.fail = true; mount();
    await screen.findByRole("heading", { name: "Dashboard unavailable" });
    expect(screen.queryByRole("heading", { name: "Live Overview" })).toBeNull();
  });
  it("clears KYC content when the member loses that module", async () => {
    state.kyc = true; state.screening = true;
    const view = mount();
    await screen.findByRole("heading", { name: "Risk Distribution" });
    state.kyc = false; state.tables = [];
    // Re-render with the existing provider and query client.
    view.rerender(<QueryClientProvider client={clients[0]}><MemoryRouter><SuiteDashboard /></MemoryRouter></QueryClientProvider>);
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Risk Distribution" })).toBeNull());
    await screen.findByRole("heading", { name: "Screening Trend" });
    expect(state.tables).not.toContain("suite_customers");
  });
});
