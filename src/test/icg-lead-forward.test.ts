import { describe, it, expect } from "vitest";
import { buildIcgLeadPayload, ICG_LEADS_URL } from "../../supabase/functions/_shared/icgLeadForward";

const base = {
  form_type: "partner-contact",
  first_name: "Ana",
  last_name: "Ruiz",
  email: "ana@acme.io",
  phone: "+357 22 000000",
  company: "Acme",
  country: "Cyprus",
  message: "We'd like to resell.",
  product: "Partner Program",
  metadata: {
    partner_type: "Reseller",
    website: "https://acme.io",
    marketing_consent: true,
    attribution: {
      utm_source: "linkedin",
      utm_medium: "social",
      utm_campaign: "nov",
      utm_content: "post1",
      landing_page: "https://worldaml.com/partners?utm_source=linkedin",
      cta_referrer: "https://worldaml.com/pricing",
    },
  },
};

describe("Infocredit Group lead forwarding", () => {
  it("posts to the group CRM lead endpoint", () => {
    expect(ICG_LEADS_URL).toBe("https://connect.infocreditgroup.com/api/public/leads");
  });

  it("sends site, name, contact, product, form type, message, UTM and page details", () => {
    const p = buildIcgLeadPayload(base);
    expect(p).toMatchObject({
      site: "worldaml.com",
      name: "Ana Ruiz",
      email: "ana@acme.io",
      company: "Acme",
      phone: "+357 22 000000",
      country: "Cyprus",
      product: "Partner Program",
      form_type: "Partner Enquiry",
      utm_source: "linkedin",
      utm_medium: "social",
      utm_campaign: "nov",
      page_url: "https://worldaml.com/partners?utm_source=linkedin",
      consent_marketing: true,
    });
    expect(p.message).toContain("We'd like to resell.");
    expect(p.message).toContain("Enquiry type: Reseller");
  });

  it("names demo forms 'Request Demo' and the sales form 'Contact Sales'", () => {
    expect(buildIcgLeadPayload({ ...base, form_type: "book_demo" }).form_type).toBe("Request Demo");
    expect(buildIcgLeadPayload({ ...base, form_type: "casino-aml-demo-us" }).form_type).toBe("Request Demo");
    expect(buildIcgLeadPayload({ ...base, form_type: "contact-sales" }).form_type).toBe("Contact Sales");
  });

  it("sends only the fields the receiver documents", () => {
    const allowed = ["site", "name", "email", "company", "job_title", "phone", "country", "product", "form_type",
      "message", "consent_marketing", "utm_source", "utm_medium", "utm_campaign", "page_url", "website"];
    for (const k of Object.keys(buildIcgLeadPayload(base))) expect(allowed).toContain(k);
  });

  it("always sends the honeypot field empty, so real leads are not discarded as bots", () => {
    const p = buildIcgLeadPayload(base);
    expect(p.website).toBe("");
    expect(p.message).toContain("Company website: https://acme.io");
  });

  it("keeps fields within the receiver's length limits", () => {
    const p = buildIcgLeadPayload({ ...base, phone: "1".repeat(60), message: "x".repeat(5000) });
    expect(String(p.phone).length).toBe(40);
    expect(String(p.message).length).toBe(3000);
  });
});
