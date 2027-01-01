import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import PartnerApplicationForm from "@/components/partners/PartnerApplicationForm";

const mocks = vi.hoisted(() => ({
  insert: vi.fn(),
  select: vi.fn(),
  maybeSingle: vi.fn(),
  from: vi.fn(),
  invoke: vi.fn(),
}));

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ user: { id: "partner-user-1" } }),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: mocks.from,
    functions: { invoke: mocks.invoke },
  },
}));

const jsonResponse = (ok: boolean, body: unknown) => ({
  ok,
  json: async () => body,
});

describe("PartnerApplicationForm security verification", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("ResizeObserver", class {
      observe() {}
      unobserve() {}
      disconnect() {}
    });
    mocks.from.mockReturnValue({ insert: mocks.insert });
    mocks.insert.mockReturnValue({ select: mocks.select });
    mocks.select.mockReturnValue({ maybeSingle: mocks.maybeSingle });
    mocks.maybeSingle.mockResolvedValue({ data: { id: "application-1" }, error: null });
    mocks.invoke.mockResolvedValue({ data: null, error: null });
  });

  it("does not save or show success for a wrong answer, then allows a retry", async () => {
    let challengeNumber = 0;
    let postShouldFail = true;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("action=challenge")) {
        challengeNumber += 1;
        return jsonResponse(true, { question: "2 + 3", token: `challenge-${challengeNumber}` });
      }
      expect(init?.method).toBe("POST");
      if (postShouldFail) {
        return jsonResponse(false, { error: "Incorrect answer to the security check. Please try again." });
      }
      return jsonResponse(true, { success: true });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <MemoryRouter>
        <PartnerApplicationForm />
      </MemoryRouter>,
    );

    const answer = await screen.findByLabelText(/Quick security check/);
    fireEvent.change(screen.getByLabelText("Company Name *"), { target: { value: "Acme Partners" } });
    fireEvent.change(screen.getByLabelText("Your Name *"), { target: { value: "Alex Partner" } });
    fireEvent.change(screen.getByLabelText("Contact Email *"), { target: { value: "alex@acme-partners.com" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /I accept the/ }));
    fireEvent.change(answer, { target: { value: "4" } });
    fireEvent.click(screen.getByRole("button", { name: "Submit Application" }));

    expect(await screen.findByText("Incorrect answer to the security check. Please try again.")).toBeInTheDocument();
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(screen.queryByRole("heading", { name: "Application Submitted" })).not.toBeInTheDocument();

    await waitFor(() => expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("action=challenge")).length).toBe(2));
    postShouldFail = false;
    fireEvent.change(screen.getByLabelText(/Quick security check/), { target: { value: "5" } });
    fireEvent.click(screen.getByRole("button", { name: "Submit Application" }));

    expect(await screen.findByRole("heading", { name: "Application Submitted" })).toBeInTheDocument();
    expect(mocks.insert).toHaveBeenCalledTimes(1);
    expect(mocks.invoke).toHaveBeenCalledWith("notify-partner-application", {
      body: { application_id: "application-1" },
    });
  });
});
