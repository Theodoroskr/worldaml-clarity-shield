import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CustomerRiskScore } from "@/components/suite/CustomerRiskScore";

const { rpc, info, success, error } = vi.hoisted(() => ({ rpc: vi.fn(), info: vi.fn(), success: vi.fn(), error: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));
vi.mock("sonner", () => ({ toast: { info, success, error } }));

describe("legacy risk recalculation", () => {
  beforeEach(() => vi.clearAllMocks());
  function rescore() {
    render(<CustomerRiskScore customerId="customer" riskLevel="high" riskScore={70} riskFactors={null} scoredAt={null} />);
    fireEvent.click(screen.getByTitle("Re-calculate score"));
  }
  it("explains that an approved rating is preserved instead of claiming it was updated", async () => {
    rpc.mockResolvedValue({ data: { approved_assessment_preserved: true }, error: null });
    rescore();
    await waitFor(() => expect(info).toHaveBeenCalledWith("Approved assessment rating kept. Create a new risk assessment to change it."));
    expect(success).not.toHaveBeenCalled();
  });
  it("still reports recalculation for a customer without an approved assessment", async () => {
    rpc.mockResolvedValue({ data: { total_score: 15 }, error: null });
    rescore();
    await waitFor(() => expect(success).toHaveBeenCalledWith("Risk score updated"));
    expect(info).not.toHaveBeenCalled();
  });
  it("does not disguise a refused recalculation as a preserved rating", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "Not authenticated" } });
    rescore();
    await waitFor(() => expect(error).toHaveBeenCalledWith("Re-score failed: Not authenticated"));
    expect(info).not.toHaveBeenCalled();
    expect(success).not.toHaveBeenCalled();
  });
});