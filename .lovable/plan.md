# Remove spam alerts and restrict repeat submissions

## Confirmed findings
- There are 299 enquiry notifications matching the supplied `aYlNlfdX aYlNlfdX — Testing` and `e e — e` identities. All are resolved, dated 31 December 2026, and none has an existing enquiry record.
- The original matching enquiries have already been deleted. The remaining problem is the notification history, not new copies of those enquiries.
- Public forms already have a hidden bot trap, blocked test-email domains, a signed security question, a three-second minimum completion time, single-use checks, and a five-submissions-per-IP hourly limit.
- The submission handler currently allows requests to continue if its rate-limit lookup fails. Its test-email filter also treats the caller's `dry_run` flag as an exemption.

## 1. Remove only the identified spam
- Capture the exact IDs of the 299 matching notifications before deletion, restricted to enquiry notifications and the confirmed date and identities.
- Delete their associated read/snooze state and notification email-log entries, then the notifications themselves.
- Leave genuine enquiries, other resolved alerts, accounts, and unrelated notifications untouched.
- Verify that no matching alerts remain and notification refresh does not recreate them.

## 2. Restrict repeat spam without blocking genuine leads
- Reject submissions matching the two supplied test identities, using trimmed, case-insensitive comparisons of the full name/company combinations. Do not broadly block everyone with matching first and last names, short names, or a company containing “test”.
- Apply the protection centrally to all public website forms before saving, emailing, forwarding to the sales CRM, or creating notifications.
- Keep the existing security question and hourly limit. If the rate-limit service fails, return a temporary retry message instead of allowing an unchecked submission.
- Ensure caller-selected test mode cannot bypass the blocked-email or spam-identity checks. Test mode must remain non-persistent and must never forward leads or send emails.
- Do not ban accounts or shared company domains, or infer an IP address from deleted enquiries.

## 3. Verify and release
- Add focused tests for both spam signatures, spacing/case variations, genuine names and companies, test-mode filtering, and rate-limit failure handling.
- Check rejected requests create no enquiries or notifications and do not forward to the CRM.
- In the running admin notification page, verify the identified alerts are gone and genuine notifications still display after refresh.
- Check the public form still shows a recoverable error and preserves entered details when verification fails.
- Deploy the updated form protection. Publish only if any website changes are required.

## Technical details
- Cleanup uses standalone, ID-scoped data changes to `admin_notification_state`, `admin_notification_email_log`, and `admin_notifications`; no schema changes are needed.
- Protection changes belong in `supabase/functions/_shared/botProtection.ts` and `supabase/functions/submit-form/index.ts`, with tests alongside the existing form-protection tests.
- Recheck the deletion candidate count immediately before cleanup; investigate any difference rather than widening the deletion predicate.
- No changes to the external sales CRM's existing records are included: removing website notifications does not retract emails or previously forwarded leads.
