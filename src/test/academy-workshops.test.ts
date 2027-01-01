import { canonicalAcademyCourseSlug, purchaseSlugsForCourse } from "@/lib/academyCourseOwnership";
import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { ACADEMY_PRICING } from "@/data/academyPricing";
import { PUBLIC_ACADEMY_COURSE_SLUGS, RETIRED_ACADEMY_COURSES } from "@/data/academyCourseSeo";
import { ACADEMY_LEARNING_PATHS, FREE_COURSE_UPGRADES, learningPathQuote } from "@/lib/academyLearningPaths";
import { certificateCourseDetails } from "@/lib/academyCertificateDetails";
import { generateSitemap } from "../../plugins/generate-sitemap";
import { RETIRED_PATHS } from "../../plugins/seo-prerender";

const workshops = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../scripts/academy/workshops.json"), "utf8"));
const published = new Set(PUBLIC_ACADEMY_COURSE_SLUGS);

describe("Academy workshop pricing and workload", () => {
  for (const slug of ["kyc-customer-due-diligence", "transaction-monitoring-sar", "international-sanctions-compliance"]) {
    it(`${slug} stays €29 and has a justified 60–90 minute workload`, () => {
      const workshop = workshops.find((w: any) => w.slug === slug);
      expect(ACADEMY_PRICING[slug].eurCents).toBe(2900);
      expect(workshop.eurCents).toBe(2900);
      expect(workshop.durationMinutes).toBeGreaterThanOrEqual(60);
      expect(workshop.durationMinutes).toBeLessThanOrEqual(90);
      expect(workshop.readingMinutes + workshop.practiceMinutes + workshop.assessmentMinutes).toBe(workshop.durationMinutes);
      expect(workshop.lessons.reduce((n: number, l: any) => n + l.practiceMinutes, 0)).toBe(workshop.practiceMinutes);
      expect(workshop.cpdHours).toBe(workshop.durationMinutes / 60);
      expect(workshop.questions.length).toBeGreaterThanOrEqual(6);
      for (const q of workshop.questions) {
        expect(q.correct_index).toBeGreaterThanOrEqual(0);
        expect(q.correct_index).toBeLessThan(q.options.length);
      }
    });
  }
});

describe("Academy training-path selection rules", () => {
  it("charges three €29 courses at the existing 10% discount", () => {
    const quote = learningPathQuote(ACADEMY_LEARNING_PATHS[0].slugs, published, new Set(), "eur");
    expect(quote.slugs).toHaveLength(3);
    expect(quote.discountPct).toBe(10);
    expect(quote.total).toBe(7830);
  });
  it("excludes owned courses and uses the existing 5% two-course discount", () => {
    const quote = learningPathQuote(ACADEMY_LEARNING_PATHS[0].slugs, published, new Set(["kyc-customer-due-diligence"]), "eur");
    expect(quote.slugs).toEqual(["beneficial-ownership-ubo-transparency", "source-of-funds-wealth"]);
    expect(quote.total).toBe(5510);
    expect(quote.discountPct).toBe(5);
  });
  it("never selects unpublished, retired, unknown or duplicate courses", () => {
    const quote = learningPathQuote(["beneficial-ownership", "not-a-course", "kyc-customer-due-diligence", "kyc-customer-due-diligence"], new Set(["kyc-customer-due-diligence"]), new Set(), "eur");
    expect(quote.slugs).toEqual(["kyc-customer-due-diligence"]);
    expect(quote.total).toBe(2900);
  });
  it("uses the actual mixed €29/€49 prices for the investigation pack", () => {
    expect(learningPathQuote(ACADEMY_LEARNING_PATHS[1].slugs, published, new Set(), "eur").total).toBe(14040);
  });
  it("includes all nine niche courses in published purchasable training paths", () => {
    const slugs = new Set<string>(ACADEMY_LEARNING_PATHS.flatMap(p => [...p.slugs]));
    for (const slug of ["crypto-aml-essentials", "source-of-funds-wealth", "tbml-export-controls", "terrorist-financing-essentials", "aml-gaming-gambling", "aml-law-firms", "aml-real-estate", "aml-africa", "aml-cis"]) {
      expect(slugs.has(slug)).toBe(true);
      expect(published.has(slug)).toBe(true);
      expect(ACADEMY_PRICING[slug].eurCents).toBeGreaterThan(0);
    }
  });
  it("recommends the matching paid workshop after the two free courses", () => {
    expect(FREE_COURSE_UPGRADES["aml-fundamentals"].slug).toBe("kyc-customer-due-diligence");
    expect(FREE_COURSE_UPGRADES["sanctions-screening-essentials"].slug).toBe("international-sanctions-compliance");
  });
});

describe("historical credentials and ownership consolidation", () => {
  it("honours a legacy ownership purchase without charging for its successor", () => {
    expect(purchaseSlugsForCourse("beneficial-ownership-ubo-transparency")).toEqual(["beneficial-ownership-ubo-transparency", "beneficial-ownership"]);
    const owned = new Set([canonicalAcademyCourseSlug("beneficial-ownership")]);
    expect(learningPathQuote(ACADEMY_LEARNING_PATHS[0].slugs, published, owned, "eur").slugs).not.toContain("beneficial-ownership-ubo-transparency");
    expect(canonicalAcademyCourseSlug("kyc-customer-due-diligence")).toBe("kyc-customer-due-diligence");
  });
  it("retains original certificate details after course hours and title change", () => {
    expect(certificateCourseDetails({ course_title_at_issue: "KYC & Customer Due Diligence", course_slug_at_issue: "kyc-customer-due-diligence", cpd_hours_at_issue: 0.5, academy_courses: { title: "New title", slug: "new-slug", cpd_hours: 1.25 } })).toEqual({ title: "KYC & Customer Due Diligence", slug: "kyc-customer-due-diligence", cpd_hours: 0.5 });
  });
  it("keeps archived-course credentials readable when the current course is hidden", () => {
    expect(certificateCourseDetails({ course_title_at_issue: "Beneficial Ownership & Corporate Transparency", course_slug_at_issue: "beneficial-ownership", cpd_hours_at_issue: 0.5, academy_courses: null })).toEqual({ title: "Beneficial Ownership & Corporate Transparency", slug: "beneficial-ownership", cpd_hours: 0.5 });
  });
  it("does not inflate an award of zero CPD hours", () => {
    expect(certificateCourseDetails({ cpd_hours_at_issue: 0, academy_courses: { title: "Course", slug: "course", cpd_hours: 1.25 } })?.cpd_hours).toBe(0);
  });
  it("retires only the duplicate ownership URL and preserves a canonical successor", () => {
    expect(RETIRED_ACADEMY_COURSES["beneficial-ownership"]).toBe("beneficial-ownership-ubo-transparency");
    expect(published.has("beneficial-ownership")).toBe(false);
    expect(published.has("beneficial-ownership-ubo-transparency")).toBe(true);
    const sitemap = generateSitemap(path.resolve(__dirname, "../.."));
    expect(sitemap).not.toContain("<loc>https://worldaml.com/academy/beneficial-ownership</loc>");
    expect(RETIRED_PATHS()).toContain("/academy/beneficial-ownership");
    expect(RETIRED_PATHS()).toContain("/beneficial-ownership");
  });
});
