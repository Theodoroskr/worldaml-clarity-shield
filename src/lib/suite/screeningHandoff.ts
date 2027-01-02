export const SCREENING_PRESELECT_CUSTOMER_ID_KEY = "screening_preselect_customer_id";
export const SCREENING_PRESELECT_CUSTOMER_NAME_KEY = "screening_preselect_customer_name";

export interface ScreeningHandoff {
  customerId: string;
  name: string;
}

export function readScreeningHandoff(): ScreeningHandoff | null {
  const customerId = sessionStorage.getItem(SCREENING_PRESELECT_CUSTOMER_ID_KEY)?.trim() ?? "";
  const name = sessionStorage.getItem(SCREENING_PRESELECT_CUSTOMER_NAME_KEY)?.trim() ?? "";
  return customerId || name ? { customerId, name } : null;
}

export function clearScreeningHandoff() {
  sessionStorage.removeItem(SCREENING_PRESELECT_CUSTOMER_ID_KEY);
  sessionStorage.removeItem(SCREENING_PRESELECT_CUSTOMER_NAME_KEY);
}

/** Hand a confirmed customer to Screening without putting personal data in the URL. */
export function handoffToScreening(
  customerId: string,
  screenName: string,
  navigate: (path: string) => void,
) {
  sessionStorage.setItem(SCREENING_PRESELECT_CUSTOMER_ID_KEY, customerId);
  sessionStorage.setItem(SCREENING_PRESELECT_CUSTOMER_NAME_KEY, screenName);
  navigate("/suite/screening");
}
