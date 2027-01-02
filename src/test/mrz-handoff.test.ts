import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearScreeningHandoff,
  handoffToScreening,
  readScreeningHandoff,
  SCREENING_PRESELECT_CUSTOMER_ID_KEY,
  SCREENING_PRESELECT_CUSTOMER_NAME_KEY,
} from "@/lib/suite/screeningHandoff";

describe("MRZ to Screening hand-off", () => {
  beforeEach(() => sessionStorage.clear());

  it("passes the customer through session storage, never the URL", () => {
    const navigate = vi.fn();
    handoffToScreening("customer-123", "Jane Example", navigate);

    expect(sessionStorage.getItem(SCREENING_PRESELECT_CUSTOMER_ID_KEY)).toBe("customer-123");
    expect(sessionStorage.getItem(SCREENING_PRESELECT_CUSTOMER_NAME_KEY)).toBe("Jane Example");
    expect(navigate).toHaveBeenCalledWith("/suite/screening");
    expect(navigate.mock.calls[0][0]).not.toContain("Jane Example");
  });

  it("lets Screening consume the confirmed name and customer without a URL query", () => {
    handoffToScreening("customer-123", "Jane Example", vi.fn());

    expect(readScreeningHandoff()).toEqual({ customerId: "customer-123", name: "Jane Example" });
    clearScreeningHandoff();

    expect(readScreeningHandoff()).toBeNull();
    expect(sessionStorage.getItem(SCREENING_PRESELECT_CUSTOMER_ID_KEY)).toBeNull();
    expect(sessionStorage.getItem(SCREENING_PRESELECT_CUSTOMER_NAME_KEY)).toBeNull();
  });

  it("ignores an empty handoff", () => {
    expect(readScreeningHandoff()).toBeNull();
  });
});
