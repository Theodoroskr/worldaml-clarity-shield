import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { createMathChallenge, isKnownSpamIdentity, isTestOrBlockedEmail, verifyMathChallenge } from "../../supabase/functions/_shared/botProtection";
import { consumeRateLimit } from "../../supabase/functions/submit-form/rateLimit";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(), from: vi.fn(), forward: vi.fn(), send: vi.fn(),
}));

let handler: (request: Request) => Promise<Response>;
beforeAll(async () => {
  // Execute the actual Deno handler with injected service adapters; Vite cannot
  // resolve Deno's npm: imports. No production source or network is mocked away.
  const source = readFileSync("supabase/functions/submit-form/index.ts", "utf8").replace(/^import .*;\r?\n/gm, "");
  const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } });
  const dependencies = {
    Deno: { env: { get: () => "unit-test-only" }, serve: (fn: typeof handler) => { handler = fn; } },
    createClient: () => ({ rpc: mocks.rpc, from: mocks.from }),
    corsHeaders: { "Access-Control-Allow-Origin": "*" },
    Resend: class { emails = { send: mocks.send }; },
    normaliseCode: () => "", recordReferral: vi.fn(), resolvePartnerByCode: vi.fn(),
    buildIcgLeadPayload: (lead: unknown) => lead, checkIcgKey: () => ({ configured: false }), forwardLeadToIcg: mocks.forward,
    createMathChallenge, isKnownSpamIdentity, isTestOrBlockedEmail, verifyMathChallenge, consumeRateLimit,
  };
  new Function(...Object.keys(dependencies), compiled.outputText)(...Object.values(dependencies));
});
beforeEach(() => {
  vi.clearAllMocks();
  mocks.rpc.mockResolvedValue({ data: [{ allowed: true, remaining: 4 }], error: null });
});
const genuine = { form_type: "contact-sales", first_name: "Maria", last_name: "Smith", company: "Testing Solutions", email: "maria@real-company.eu" };
function post(body: object, testHeader = false) {
  return handler(new Request("https://forms.test/submit-form", { method: "POST", headers: { "Content-Type": "application/json", ...(testHeader ? { "x-dry-run": "true" } : {}) }, body: JSON.stringify(body) }));
}
function noSideEffects() {
  expect(mocks.from).not.toHaveBeenCalled();
  expect(mocks.forward).not.toHaveBeenCalled();
  expect(mocks.send).not.toHaveBeenCalled();
}

describe("Submit-form spam restrictions", () => {
  it.each([false, true])("rejects known test identities even with dry_run=%s", async (dry_run) => {
    for (const identity of [
      { first_name: " aYlNlfdX ", last_name: "AYLNLFDX", company: " testing " },
      { first_name: "e", last_name: "e", company: "e" },
    ]) {
      const response = await post({ ...genuine, ...identity, dry_run }, dry_run);
      expect(response.status).toBe(400);
      expect((await response.json()).error).toContain("Test or spam");
      noSideEffects();
    }
  });
  it("does not let test mode bypass test-email blocking", async () => {
    const response = await post({ ...genuine, email: "test@example.com", dry_run: true }, true);
    expect(response.status).toBe(400);
    noSideEffects();
  });
  it("keeps genuine test-mode submissions non-persistent", async () => {
    const response = await post({ ...genuine, dry_run: true }, true);
    expect(response.status).toBe(200);
    expect((await response.json()).dry_run).toBe(true);
    noSideEffects();
  });
  it("returns a retry message without side effects when the submission limiter fails", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "offline" } });
    const response = await post(genuine);
    expect(response.status).toBe(503);
    expect((await response.json()).error).toContain("try again shortly");
    noSideEffects();
  });
  it("does not issue a challenge when its limiter fails", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "offline" } });
    const response = await handler(new Request("https://forms.test/submit-form?action=challenge"));
    expect(response.status).toBe(503);
    noSideEffects();
  });
  it("does not accept a solved challenge when its single-use lookup fails", async () => {
    const challenge = await createMathChallenge("unit-test-only", Date.now() - 5000);
    const digits = challenge.question.match(/\d+/g)!.map(Number);
    const answer = challenge.question.includes("+") ? digits[0] + digits[1] : digits[0] - digits[1];
    mocks.rpc.mockResolvedValueOnce({ data: [{ allowed: true, remaining: 4 }], error: null })
      .mockResolvedValueOnce({ data: null, error: { message: "offline" } });
    const response = await post({ ...genuine, challenge_token: challenge.token, challenge_answer: answer });
    expect(response.status).toBe(503);
    noSideEffects();
  });
  it("rejects wrong security answers without side effects", async () => {
    const response = await post({ ...genuine, challenge_token: "invalid.token", challenge_answer: "wrong" });
    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain("security check");
    noSideEffects();
  });
});