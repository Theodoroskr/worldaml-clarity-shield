import { describe, expect, it } from "vitest";
import { hasProvenEmail, maskEmail, safePersonName } from "../../supabase/functions/_shared/privacy";
import { csvCell } from "@/lib/csvSafe";

describe("email ownership proof for billing lookups", () => {
  it("does not treat a plain password sign-up as proof of the mailbox", () => {
    expect(hasProvenEmail({
      email: "victim@example.com",
      email_confirmed_at: "2026-12-01T00:00:00Z",
      app_metadata: { provider: "email", providers: ["email"] },
      identities: [{ provider: "email" }],
    })).toBe(false);
  });

  it("accepts a verified identity provider sign-in", () => {
    expect(hasProvenEmail({ email: "a@example.com", app_metadata: { provider: "google", providers: ["google"] } })).toBe(true);
  });

  it("accepts an accepted emailed invitation", () => {
    expect(hasProvenEmail({
      email: "a@example.com", invited_at: "2026-12-01T00:00:00Z", email_confirmed_at: "2026-12-02T00:00:00Z",
      app_metadata: { provider: "email" },
    })).toBe(true);
  });

  it("rejects a missing user", () => {
    expect(hasProvenEmail(null)).toBe(false);
  });
});

describe("diagnostics never carry full email addresses", () => {
  it("masks the local part and the domain", () => {
    const masked = maskEmail("george.sarris@hostingb2b.com");
    expect(masked).toBe("g***@h***.com");
    expect(masked).not.toContain("sarris");
    expect(masked).not.toContain("hostingb2b");
  });
});

describe("names placed in branded emails", () => {
  it("drops links and markup and caps the length", () => {
    const out = safePersonName("Win a prize at https://evil.example/x <b>now</b> " + "x".repeat(200));
    expect(out).not.toMatch(/https?:|evil\.example|[<>]/);
    expect(out.length).toBeLessThanOrEqual(60);
  });

  it("keeps a real name intact", () => {
    expect(safePersonName("Anne-Marie O'Neil")).toBe("Anne-Marie O'Neil");
  });
});

describe("spreadsheet export cells", () => {
  it("neutralises a referrer that starts with a formula character", () => {
    expect(csvCell("=1+1")).toBe(`"'=1+1"`);
    expect(csvCell("@SUM(A1)")).toBe(`"'@SUM(A1)"`);
  });
});
