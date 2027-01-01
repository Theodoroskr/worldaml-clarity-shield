import { describe, expect, it } from "vitest";
import { ECOSYSTEM_PRODUCTS, productForCourse } from "@/lib/ecosystemPromos";
import { PARTNER_PRODUCTS } from "@/data/partnerProducts";

describe("launch product visibility", () => {
  it("keeps the unfinished RCM module out of discovery and partner sales lists", () => {
    expect(ECOSYSTEM_PRODUCTS).not.toHaveProperty("rcm");
    expect(PARTNER_PRODUCTS.some((product) => product.id === "rcm")).toBe(false);
  });

  it("routes regulatory course recommendations to the Suite instead of RCM", () => {
    expect(productForCourse({ category: "Regulatory Compliance", title: "Obligations and controls" })?.id).toBe("suite");
  });
});
