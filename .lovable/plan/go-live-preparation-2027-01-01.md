# Go-live preparation

## Decisions
- Require email confirmation for new sign-ups. New accounts must click the emailed link before signing in; existing accounts are unaffected. Use the default Lovable sender for the initial launch.
- Focus launch messaging on KYC/KYB, Screening and the Academy. Keep Regulatory Compliance Management hidden from normal product discovery and partner sales lists; do not delete its existing admin-only beta pages or data.
- Close the four remaining hardening gaps before onboarding larger enterprise clients.

## 1. Turn on email confirmation
- In build mode, set Cloud Auth `auto_confirm_email` to `false` with the auth configuration tool. Leave sign-up enabled and leave the existing auto-approval behaviour unchanged.
- Check the Academy sign-up, shared Partner/Business account creation, Screening demo sign-up, portal login and password-reset flows. Preserve the existing same-origin email redirects and pending Partner/Business completion after the first confirmed sign-in.
- Make sure no flow treats a sign-up response without a session as signed in. Keep the confirmation message, sign-in redirect and any intended return path consistent.
- Verify with a test mailbox that an unconfirmed account cannot sign in, the emailed confirmation link establishes the session, existing accounts still sign in, and password reset and invited/social sign-in paths still work.

## 2. Keep launch messaging focused
- Remove Regulatory Compliance Management from the Academy dashboard discovery cards and course-driven recommendations in `src/components/dashboard/EcosystemSections.tsx` and `src/lib/ecosystemPromos.ts`. Regulatory/governance course recommendations should lead to the Suite or Screening quick check instead.
- Remove the RCM entry and its filter/metadata from `src/data/partnerProducts.ts` and `src/pages/partner-portal/Products.tsx`, so it also disappears from partner deal-registration product choices.
- Keep the existing `/rcm` admin-only beta route and internal module definitions intact. Do not change unrelated regulatory reporting pages or delete RCM records.
- Check the Academy dashboard, course completion/cross-sell, Partner Products page and deal form: they should promote KYC/KYB, Screening and the Academy without an RCM launch link.

## 3. Fix the four hardening gaps

### 3.1 Remove the customer name from the MRZ screening URL
- In `src/components/suite/MrzDocumentCheck.tsx`, replace the `/suite/screening?q=...` hand-off with the existing session-storage preselect mechanism consumed by `SuiteScreening.tsx`, then navigate to `/suite/screening` without a name query parameter.
- Verify the confirmed name is preselected for the screening flow while the address bar and generated link contain no customer name.

### 3.2 Require Screening entitlement for remaining writes
- Add a migration replacing the remaining membership-only write checks on `screening_matches`, `screening_searches`, `screening_subjects` and any related screening write policies still using `screening_is_org_member` with `screening_org_entitled`.
- Preserve the existing admin-only rule management, organisation isolation and legitimate service-role/trigger paths.
- Test that a member of a non-entitled organisation cannot write screening data, an entitled organisation member can perform the intended writes, and cross-organisation writes remain denied.

### 3.3 Restrict retention sweeps and preserve the admin action
- Revoke `EXECUTE` on `sweep_retention` and `sweep_sanctions_search_retention` from `PUBLIC`, `anon` and `authenticated`, granting execution only to the service role. Keep the scheduled retention jobs working.
- Replace the direct browser `sweep_retention` RPC in `src/pages/suite/SuiteDsar.tsx` with an admin-only server action that validates the caller before invoking the privileged sweep; do not leave a public or ordinary-member path to it.
- Test anonymous and ordinary authenticated callers are refused, the administrator’s manual sweep still returns its result, and the scheduled sweep remains authorised.

### 3.4 Move scheduled-job credentials out of job definitions
- Migrate the scheduled jobs that still contain inline bearer credentials to the existing Vault-backed cron pattern, reading the credential at runtime instead of storing it in the job command. The seven currently identified jobs are: `weekly-academy-course-reminders`, `send-signup-followup-hourly`, `sof-expire-declarations-daily`, `academy-checkout-recovery-nudge`, `admin-notification-dispatch-10min`, `send-activation-nudge-hourly` and `academy-checkout-recovery-24h`.
- Audit the remaining jobs for other inline shared secrets and use the same pattern where needed. Never print secret values or copy them into new migrations; rotate an affected shared cron secret if its exposure requires it.
- Keep schedules and function authorisation unchanged, then verify each migrated job can authenticate and run successfully.

## 4. Verification and release
- Add or update focused tests for the confirmation state, RCM recommendation filtering, MRZ hand-off and the new security rules. Run the relevant test suites and the project typecheck.
- Use the running app for browser checks of sign-up/confirmation, dashboard and partner visibility, MRZ navigation and the admin retention action. Use live database checks for RLS, function privileges and cron definitions; do not treat a code read alone as verification.
- Commit the completed changes. Publish the app after the checks pass so the frontend and server changes reach visitors; the auth setting takes effect when it is changed in Cloud Auth.

## Technical details
- Email confirmation is an auth configuration change, not a new profiles table or a custom email service. The initial sender remains the default Lovable sender.
- The Screening policy change uses the existing `screening_org_entitled` helper rather than introducing a second entitlement model.
- The retention change must account for the existing `SuiteDsar` manual-run button before revoking its direct RPC access.
- The existing Vault-backed scheduled jobs provide the pattern for the cron credential migration. No secret values belong in the plan, source, logs or user-facing messages.
