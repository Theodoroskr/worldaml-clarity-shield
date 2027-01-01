import { ACADEMY_PRICING } from "@/data/academyPricing";
import { applyDiscount, computeDiscount } from "@/lib/academyDiscount";
import { AcademyCurrency, convertEurCents } from "@/lib/academyFx";

export const ACADEMY_LEARNING_PATHS = [
  { id: "onboarding", title: "Onboarding & CDD", description: "Build a defensible customer file, identify control and corroborate funds.", slugs: ["kyc-customer-due-diligence", "beneficial-ownership-ubo-transparency", "source-of-funds-wealth"] },
  { id: "investigator", title: "Financial Crime Investigator", description: "Follow payment patterns, digital assets, trade and terrorist-financing indicators.", slugs: ["transaction-monitoring-sar", "crypto-aml-essentials", "tbml-export-controls", "terrorist-financing-essentials"] },
  { id: "professional-services", title: "Professional Services", description: "Sector-focused training for legal, accountancy and real-estate compliance teams.", slugs: ["aml-law-firms", "aml-accountancy", "aml-real-estate"] },
  { id: "gaming", title: "Gaming & Gambling Compliance", description: "Combine gaming typologies with sanctions review and enhanced due diligence.", slugs: ["aml-gaming-gambling", "international-sanctions-compliance", "pep-screening-edd"] },
  { id: "global-markets", title: "Global Markets", description: "Compare regional frameworks across Europe, Africa and the CIS.", slugs: ["aml-europe", "aml-africa", "aml-cis"] },
] as const;

export const FREE_COURSE_UPGRADES: Record<string, { slug: string; title: string; description: string }> = {
  "aml-fundamentals": { slug: "kyc-customer-due-diligence", title: "KYC & Customer Due Diligence", description: "Put the foundations into practice: onboarding evidence, source of funds and a customer review." },
  "sanctions-screening-essentials": { slug: "international-sanctions-compliance", title: "International Sanctions Compliance", description: "Go beyond screening: identity resolution, blocked ownership and evasion case studies." },
};

/** Quote only published, purchasable courses not already owned. Cart deduplicates additions. */
export function learningPathQuote(slugs: readonly string[], published: ReadonlySet<string>, owned: ReadonlySet<string>, currency: AcademyCurrency) {
  const selected = [...new Set(slugs)].filter(slug => published.has(slug) && !owned.has(slug) && ACADEMY_PRICING[slug]);
  const subtotal = convertEurCents(selected.reduce((sum, slug) => sum + ACADEMY_PRICING[slug].eurCents, 0), currency);
  const { pct } = computeDiscount(selected.length);
  return { slugs: selected, discountPct: pct, total: applyDiscount(subtotal, pct) };
}
