import { describe, it, expect } from "vitest";
import {
  createMathChallenge,
  isTestOrBlockedEmail,
  isKnownSpamIdentity,
  MIN_FILL_MS,
  CHALLENGE_TTL_MS,
  verifyMathChallenge,
} from "../../supabase/functions/_shared/botProtection";

const SECRET = "test-signing-secret-for-unit-tests";

function solveQuestion(q: string): string {
  const add = q.match(/(\d+)\s*\+\s*(\d+)/);
  if (add) return String(Number(add[1]) + Number(add[2]));
  const sub = q.match(/(\d+)\s*[−-]\s*(\d+)/);
  if (sub) return String(Number(sub[1]) - Number(sub[2]));
  throw new Error(`Unrecognised question: ${q}`);
}

describe("Public form bot protection", () => {
  it.each([
    ["aYlNlfdX", "aYlNlfdX", "Testing"],
    ["  AYLNLFDX ", " aylnlfdx  ", " TESTING "],
    ["e", "e", "e"],
    [" E ", "E", " e "],
  ])("blocks the reported full test identity %s %s at %s", (first, last, company) => {
    expect(isKnownSpamIdentity(first, last, company)).toBe(true);
  });

  it.each([
    ["Maria", "Maria", "Testing Solutions"],
    ["E", "Li", "E"],
    ["aYlNlfdX", "aYlNlfdX", "Real Company"],
    ["John", "Smith", "Testing"],
    [null, null, null],
  ])("does not reject unrelated identity %s %s at %s", (first, last, company) => {
    expect(isKnownSpamIdentity(first, last, company)).toBe(false);
  });

  it("flags scanner and RFC 2606 test email domains while allowing real company domains", () => {
    expect(isTestOrBlockedEmail("testing@example.com")).toBe(true);
    expect(isTestOrBlockedEmail("sample@email.tst")).toBe(true);
    expect(isTestOrBlockedEmail("bot@sub.example.org")).toBe(true);
    expect(isTestOrBlockedEmail("probe@foo.test")).toBe(true);
    expect(isTestOrBlockedEmail("probe@foo.invalid")).toBe(true);
    expect(isTestOrBlockedEmail("varsha.c@revolut.com")).toBe(false);
    expect(isTestOrBlockedEmail("ignacio@bankingtools.es")).toBe(false);
    expect(isTestOrBlockedEmail("info@worldaml.com")).toBe(false);
  });

  it("accepts a correctly solved challenge after the minimum fill time", async () => {
    const t0 = 1_700_000_000_000;
    const ch = await createMathChallenge(SECRET, t0);
    const ans = solveQuestion(ch.question);
    const res = await verifyMathChallenge(ch.token, ans, SECRET, t0 + MIN_FILL_MS + 500);
    expect(res.ok).toBe(true);
  });

  it("rejects submissions faster than the minimum fill time", async () => {
    const t0 = 1_700_000_000_000;
    const ch = await createMathChallenge(SECRET, t0);
    const ans = solveQuestion(ch.question);
    const res = await verifyMathChallenge(ch.token, ans, SECRET, t0 + 1_000);
    expect(res).toEqual({ ok: false, reason: "too_fast" });
  });

  it("rejects wrong answers, tampered tokens, and expired challenges", async () => {
    const t0 = 1_700_000_000_000;
    const ch = await createMathChallenge(SECRET, t0);
    const ans = Number(solveQuestion(ch.question));

    expect(await verifyMathChallenge(ch.token, String(ans + 1), SECRET, t0 + 5_000)).toEqual({
      ok: false,
      reason: "wrong_answer",
    });
    expect(await verifyMathChallenge(`${ch.token}x`, String(ans), SECRET, t0 + 5_000)).toEqual({
      ok: false,
      reason: "wrong_answer",
    });
    expect(await verifyMathChallenge(ch.token, String(ans), SECRET, t0 + CHALLENGE_TTL_MS + 1)).toEqual({
      ok: false,
      reason: "expired",
    });
    expect(await verifyMathChallenge("", String(ans), SECRET, t0 + 5_000)).toEqual({
      ok: false,
      reason: "missing",
    });
  });
});