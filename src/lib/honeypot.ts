/** Marks the hidden bot-trap input rendered by <HoneypotField />. */
export const HONEYPOT_ATTR = "data-lead-honeypot";

/** Value of the hidden "website" trap field: empty for real visitors. */
export function honeypotValue(): string {
  if (typeof document === "undefined") return "";
  return Array.from(document.querySelectorAll<HTMLInputElement>(`input[${HONEYPOT_ATTR}]`))
    .map((el) => el.value.trim())
    .find(Boolean) ?? "";
}
