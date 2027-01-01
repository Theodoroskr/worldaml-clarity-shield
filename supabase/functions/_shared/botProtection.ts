/**
 * Server-verified math challenge and scanner/test email filtering for public forms.
 * Uses Web Crypto HMAC-SHA256 so the expected answer never leaves the server.
 */

export const MIN_FILL_MS = 3_000;
export const CHALLENGE_TTL_MS = 30 * 60 * 1_000;

const BLOCKED_EXACT_DOMAINS = new Set([
  "example.com",
  "example.org",
  "example.net",
  "test.com",
  "localhost",
]);

const BLOCKED_DOMAIN_SUFFIXES = [
  ".example",
  ".example.com",
  ".example.org",
  ".example.net",
  ".test",
  ".tst",
  ".invalid",
  ".localhost",
];

export function isTestOrBlockedEmail(email: unknown): boolean {
  if (typeof email !== "string") return false;
  const trimmed = email.trim().toLowerCase();
  const at = trimmed.lastIndexOf("@");
  if (at < 0) return false;
  const domain = trimmed.slice(at + 1);
  if (!domain) return false;
  if (BLOCKED_EXACT_DOMAINS.has(domain)) return true;
  return BLOCKED_DOMAIN_SUFFIXES.some((suffix) => domain.endsWith(suffix));
}

/** Only the owner-reported full test identities; never guess from a real name. */
export function isKnownSpamIdentity(firstName: unknown, lastName: unknown, company: unknown): boolean {
  const normalise = (value: unknown) => typeof value === "string"
    ? value.trim().replace(/\s+/g, " ").toLowerCase() : "";
  const first = normalise(firstName);
  const last = normalise(lastName);
  const organisation = normalise(company);
  return (first === "aylnlfdx" && last === "aylnlfdx" && organisation === "testing") ||
    (first === "e" && last === "e" && organisation === "e");
}

function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(str: string): Uint8Array | null {
  try {
    const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (str.length % 4)) % 4);
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

async function hmacSign(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return toBase64Url(new Uint8Array(sig));
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function randomInt(min: number, max: number): number {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return min + (arr[0] % (max - min + 1));
}

export async function createMathChallenge(
  secret: string,
  nowMs = Date.now(),
): Promise<{ question: string; token: string }> {
  const useSubtraction = randomInt(0, 1) === 1;
  let a: number;
  let b: number;
  let answer: number;
  let question: string;

  if (useSubtraction) {
    a = randomInt(7, 15);
    b = randomInt(2, 6);
    answer = a - b;
    question = `What is ${a} − ${b}?`;
  } else {
    a = randomInt(3, 12);
    b = randomInt(2, 9);
    answer = a + b;
    question = `What is ${a} + ${b}?`;
  }

  const nonce = crypto.randomUUID();
  const iat = nowMs;
  const exp = nowMs + CHALLENGE_TTL_MS;
  const sig = await hmacSign(secret, `${nonce}:${iat}:${exp}:${answer}`);
  const payload = toBase64Url(new TextEncoder().encode(JSON.stringify({ nonce, iat, exp })));
  return { question, token: `${payload}.${sig}` };
}

export type ChallengeVerifyResult =
  | { ok: true; nonce: string }
  | { ok: false; reason: "missing" | "malformed" | "too_fast" | "expired" | "wrong_answer" };

export async function verifyMathChallenge(
  token: unknown,
  answer: unknown,
  secret: string,
  nowMs = Date.now(),
): Promise<ChallengeVerifyResult> {
  if (typeof token !== "string" || !token.trim() || (typeof answer !== "string" && typeof answer !== "number")) {
    return { ok: false, reason: "missing" };
  }
  const cleanAnswer = String(answer).trim();
  if (!/^-?\d+$/.test(cleanAnswer)) {
    return { ok: false, reason: "wrong_answer" };
  }
  const parts = token.split(".");
  if (parts.length !== 2) return { ok: false, reason: "malformed" };
  const [payloadB64, sig] = parts;
  const raw = fromBase64Url(payloadB64);
  if (!raw) return { ok: false, reason: "malformed" };

  let parsed: { nonce?: unknown; iat?: unknown; exp?: unknown };
  try {
    parsed = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    return { ok: false, reason: "malformed" };
  }

  if (
    typeof parsed.nonce !== "string" ||
    typeof parsed.iat !== "number" ||
    typeof parsed.exp !== "number" ||
    !parsed.nonce
  ) {
    return { ok: false, reason: "malformed" };
  }

  if (nowMs > parsed.exp) return { ok: false, reason: "expired" };
  if (nowMs - parsed.iat < MIN_FILL_MS) return { ok: false, reason: "too_fast" };

  const expectedSig = await hmacSign(secret, `${parsed.nonce}:${parsed.iat}:${parsed.exp}:${Number(cleanAnswer)}`);
  if (!constantTimeEqual(sig, expectedSig)) {
    return { ok: false, reason: "wrong_answer" };
  }

  return { ok: true, nonce: parsed.nonce };
}