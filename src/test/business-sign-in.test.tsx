import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { businessSignInDestination } from "@/lib/businessSignInDestination";
import BusinessLogin from "@/pages/business/BusinessLogin";

const mocks = vi.hoisted(() => ({
  access: { signedIn: false, isLoading: false, suiteAccess: false },
  signIn: vi.fn(), toast: vi.fn(),
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ signIn: mocks.signIn }) }));
vi.mock("@/hooks/usePortalAccess", () => ({ usePortalAccess: () => mocks.access }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: mocks.toast }) }));
vi.mock("@/components/Header", () => ({ default: () => null }));
vi.mock("@/components/Footer", () => ({ default: () => null }));
vi.mock("@/components/SEO", () => ({ default: () => null }));

const app = (entry = "/business/login") => (
  <MemoryRouter initialEntries={[entry]}>
    <Routes>
      <Route path="/business/login" element={<BusinessLogin />} />
      <Route path="/suite" element={<div>Suite destination</div>} />
      <Route path="/business/dashboard" element={<div>Business destination</div>} />
      <Route path="/business/billing" element={<div>Billing destination</div>} />
    </Routes>
  </MemoryRouter>
);

describe("Business sign-in destinations", () => {
  beforeEach(() => {
    mocks.access = { signedIn: false, isLoading: false, suiteAccess: false };
    mocks.signIn.mockReset().mockResolvedValue({ error: null });
    mocks.toast.mockReset();
  });

  it("sends active Suite clients straight to their Suite dashboard", () => {
    expect(businessSignInDestination(null, true)).toBe("/suite");
  });
  it("keeps businesses without Suite access in the Business dashboard", () => {
    expect(businessSignInDestination(null, false)).toBe("/business/dashboard");
  });
  it("preserves an explicit internal page including its query and hash", () => {
    expect(businessSignInDestination("/business/billing?invoice=42#details", true)).toBe("/business/billing?invoice=42#details");
    expect(businessSignInDestination("/suite/cases", false)).toBe("/suite/cases");
  });
  it.each(["https://example.com", "//example.com", "/\\example.com", "/business/login?next=/suite", "/business/login/", " /suite"])("rejects unsafe or self-looping destinations: %s", (next) => {
    expect(businessSignInDestination(next, true)).toBe("/suite");
  });
  it("waits for the signed-in session's access to finish loading", async () => {
    mocks.access = { signedIn: true, isLoading: true, suiteAccess: false };
    const view = render(app());
    expect(screen.getByRole("button", { name: "Opening your workspace…" })).toBeDisabled();
    expect(screen.queryByText("Business destination")).not.toBeInTheDocument();
    mocks.access = { signedIn: true, isLoading: false, suiteAccess: true };
    view.rerender(app());
    expect(await screen.findByText("Suite destination")).toBeInTheDocument();
  });
  it("keeps a signed-in user without Suite access in Business", async () => {
    mocks.access = { signedIn: true, isLoading: false, suiteAccess: false };
    render(app());
    expect(await screen.findByText("Business destination")).toBeInTheDocument();
  });
  it("returns Suite clients to the specific Business page they requested", async () => {
    mocks.access = { signedIn: true, isLoading: false, suiteAccess: true };
    render(app("/business/login?next=%2Fbusiness%2Fbilling"));
    expect(await screen.findByText("Billing destination")).toBeInTheDocument();
  });
  it("does not navigate on a failed sign-in and allows retry", async () => {
    mocks.signIn.mockResolvedValue({ error: new Error("Invalid credentials") });
    render(app());
    fireEvent.change(screen.getByLabelText("Work email"), { target: { value: "test@example.com" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "test-password" } });
    fireEvent.click(screen.getByRole("button", { name: /^Sign in$/ }));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Sign-in failed" })));
    expect(screen.getByRole("button", { name: /^Sign in$/ })).toBeEnabled();
    expect(screen.queryByText("Suite destination")).not.toBeInTheDocument();
  });
  it("waits for auth hydration after a successful password sign-in", async () => {
    const view = render(app());
    fireEvent.change(screen.getByLabelText("Work email"), { target: { value: "test@example.com" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "test-password" } });
    fireEvent.click(screen.getByRole("button", { name: /^Sign in$/ }));
    await waitFor(() => expect(mocks.signIn).toHaveBeenCalledWith("test@example.com", "test-password"));
    expect(screen.queryByText("Business destination")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Sign in$/ })).toBeDisabled();
    mocks.access = { signedIn: true, isLoading: false, suiteAccess: true };
    view.rerender(app());
    expect(await screen.findByText("Suite destination")).toBeInTheDocument();
  });
});