export const SCREENING_PRESELECT_CUSTOMER_ID_KEY = "screening_preselect_customer_id";
export const SCREENING_PRESELECT_CUSTOMER_NAME_KEY = "screening_preselect_customer_name";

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
