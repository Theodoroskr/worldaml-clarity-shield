import { HONEYPOT_ATTR } from "@/lib/honeypot";

/** Hidden bot trap: real visitors never see or fill it; bots that do are dropped by submit-form. */
const HoneypotField = () => (
  <input
    type="text"
    name="website"
    defaultValue=""
    style={{ display: "none" }}
    tabIndex={-1}
    autoComplete="off"
    aria-hidden="true"
    {...{ [HONEYPOT_ATTR]: "true" }}
  />
);

export default HoneypotField;
