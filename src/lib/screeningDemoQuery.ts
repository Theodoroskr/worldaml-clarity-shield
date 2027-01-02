// The name typed into the homepage quick check is kept in this browser only and
// handed to the Screening workspace once, never placed in a page address or an
// emailed link.
const KEY = "screening_demo_query";

export function saveScreeningDemoQuery(name: string | undefined) {
  const value = name?.trim();
  try {
    if (value) localStorage.setItem(KEY, value.slice(0, 200));
    else localStorage.removeItem(KEY);
  } catch { /* storage unavailable */ }
}

export function takeScreeningDemoQuery(): string | undefined {
  try {
    const value = localStorage.getItem(KEY)?.trim();
    localStorage.removeItem(KEY);
    return value || undefined;
  } catch {
    return undefined;
  }
}
