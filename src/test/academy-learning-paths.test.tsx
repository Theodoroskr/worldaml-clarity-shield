import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, within, cleanup } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import AcademyLearningPaths from "@/components/academy/AcademyLearningPaths";
import { ACADEMY_LEARNING_PATHS } from "@/lib/academyLearningPaths";

const mocks = vi.hoisted(() => ({ add: vi.fn(), open: vi.fn(), owned: new Set<string>(), annual: false }));
vi.mock("@/contexts/CartContext", () => ({ useCart: () => ({ add: mocks.add, open: mocks.open, has: () => false }) }));
vi.mock("@/hooks/useAcademyPurchases", () => ({ useAcademyPurchases: () => ({ purchasedSlugs: mocks.owned, hasAnnualPass: mocks.annual, isLoading: false }) }));
const courses = [...new Set(ACADEMY_LEARNING_PATHS.flatMap(p => [...p.slugs]))].map(slug => ({ slug, title: slug }));
beforeEach(() => { cleanup(); vi.clearAllMocks(); mocks.owned = new Set(); mocks.annual = false; });
describe("role pack additions", () => {
  it("adds all three courses and opens the real basket", () => {
    render(<MemoryRouter><AcademyLearningPaths courses={courses} currency="eur" /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "Add Onboarding & CDD to basket" }));
    expect(mocks.add.mock.calls.map(call => call[0])).toEqual(ACADEMY_LEARNING_PATHS[0].slugs);
    expect(mocks.open).toHaveBeenCalledOnce();
  });
  it("does not add an already owned course", () => {
    mocks.owned.add("kyc-customer-due-diligence");
    render(<MemoryRouter><AcademyLearningPaths courses={courses} currency="eur" /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "Add Onboarding & CDD to basket" }));
    expect(mocks.add.mock.calls.map(call => call[0])).toEqual(["beneficial-ownership-ubo-transparency", "source-of-funds-wealth"]);
  });
  it("does not ask Annual Pass holders to buy a role pack", () => {
    mocks.annual = true;
    render(<MemoryRouter><AcademyLearningPaths courses={courses} currency="eur" /></MemoryRouter>);
    const pack = screen.getByRole("article", { name: "Onboarding & CDD" });
    expect(within(pack).getByRole("button", { name: "Included in your Annual Pass" })).toBeDisabled();
    expect(mocks.add).not.toHaveBeenCalled();
  });
});
