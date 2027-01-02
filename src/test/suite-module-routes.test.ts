import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { requirementFor } from "@/lib/suite/moduleRoutes";

const allows = (path: string, has: string[]) => {
  const req = requirementFor(path);
  return req === "core" || req.some((m) => has.includes(m));
};

describe("Suite pages per permitted module", () => {
  it("keeps KYC / KYB pages away from Screening-only members", () => {
    for (const p of ["/suite/onboarding", "/suite/transactions", "/suite/monitoring", "/suite/alerts", "/suite/alerts/rules",
      "/suite/ubo/abc", "/suite/edd", "/suite/source-of-funds", "/suite/idv", "/suite/dsar", "/suite/regulatory", "/suite/some-new-page"]) {
      expect(allows(p, ["screening"]), p).toBe(false);
      expect(allows(p, ["kyc_kyb"]), p).toBe(true);
    }
  });

  it("keeps Screening pages away from KYC / KYB-only members", () => {
    for (const p of ["/suite/screening", "/suite/screening/monitored", "/suite/screening/risk-alerts"]) {
      expect(allows(p, ["kyc_kyb"]), p).toBe(false);
      expect(allows(p, ["screening"]), p).toBe(true);
    }
  });

  it("opens shared pages with either module and core pages with none", () => {
    for (const p of ["/suite/cases", "/suite/case-queue", "/suite/risk-assessments/new"]) {
      expect(allows(p, ["screening"])).toBe(true);
      expect(allows(p, ["kyc_kyb"])).toBe(true);
      expect(allows(p, [])).toBe(false);
    }
    for (const p of ["/suite", "/suite/settings", "/suite/help", "/suite/audit"]) expect(allows(p, [])).toBe(true);
  });

  it("gives every menu item an explicit module rule", () => {
    const sidebar = readFileSync("src/components/suite-app/SuiteAppSidebar.tsx", "utf8");
    const rules = readFileSync("src/lib/suite/moduleRoutes.ts", "utf8");
    const paths = [...sidebar.matchAll(/path: "(\/suite[^"]*)"/g)].map((m) => m[1]);
    expect(paths.length).toBeGreaterThan(20);
    for (const p of paths) {
      const covered = p.split("/").some((_, i, parts) => i >= 2 && rules.includes(`"${parts.slice(0, i + 1).join("/")}":`)) || rules.includes(`"${p}":`);
      expect(covered, p).toBe(true);
    }
  });
});
