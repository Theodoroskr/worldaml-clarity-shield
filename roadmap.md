# Roadmap

## Business sign-in destination
- [x] Route active Suite clients to Suite after sign-in, preserving safe specific-page destinations
- [x] Keep businesses without Suite access on the Business dashboard and add Billing & Account in Suite
- [x] Verify 17 sign-in/session tests and browser navigation for simulated active Suite, Business-only and specific-page sessions; Billing & Account works expanded and collapsed

## Screening write lockdown
- [x] Make matches, sources, match details and policy versions server-written only
- [x] Restrict monitoring alerts to active Screening access and immutable, database-stamped review acknowledgements
- [x] Restrict policy changes to organisation admins and record version history automatically
- [x] Retained live regression checks pass; ordinary-member restrictions and loss-of-access checks pass; all temporary rows rolled back
- [~] Signed-in browser reached the existing “No Suite access” gate for the owner; in-console alert review cannot be exercised with this account (no real monitoring alerts exist)

## Certificate pricing
- [x] Add secure €4.99 free-course PDF checkout, preserving all 1,803 existing awards and included certificates
- [x] Verify 55 focused tests, active Stripe prices, real PDF downloads for old/new token formats and simulated paid/unpaid/mobile controls; no real payment was charged

## Spam enquiry cleanup
- [x] Delete the 299 confirmed orphaned spam alerts, leaving genuine leads and other notifications alone
- [x] Reject the reported spam identities and prevent test-mode filtering bypasses
- [x] Fail safely when form rate-limit checks are unavailable
- [x] Verify 30 focused tests, live rejections, admin notification refresh, and public-form retry; protections deployed

## Academy workshop upgrade
- [x] Expand three €29 courses to 75-minute practical workshops and extend their quizzes
- [x] Consolidate Beneficial Ownership while preserving historical awards and learner records
- [x] Add role-based bundles and free-course upgrade recommendations with existing discounts
- [x] Verify content, unchanged prices, certificate history, cart and redirects (37 focused tests; desktop/mobile and signed-in workshop checks passed)

## Go-live preparation (1 Jan 2027)
- [x] Require email confirmation for new sign-ups; existing accounts unchanged
- [x] Keep RCM out of launch recommendations and partner product lists
- [x] Keep MRZ customer names out of Screening URLs
- [x] Require Screening entitlement for Screening writes
- [x] Restrict retention sweeps to privileged callers and preserve the admin action
- [~] Move seven legacy scheduled jobs to managed Vault-backed schedules (blocked: legacy jobs cannot be changed by the scheduling tools; direct cron SQL is blocked)

## Dashboard sign-in crash
- [x] Separate the shared authentication context from the live-updating provider; authentication regression tests, signed-in Business dashboard, Team navigation, reload, and two live provider updates passed.

## HostingB2B demo
- [x] Invited George Sarris to HostingB2B’s 14-day Screening trial with 10 searches and 5 monitored entities; saved subscription verified, ends 26 December 2026.

- [x] Wire real quote requests + billing into the business account (quote offer → Stripe checkout → provisioned access)
- [x] Add a link from WorldAML Screening back to WorldAML Business (sidebar tab / button)

## WorldAML Suite modules (plan steps)
- [x] Fix Suite Screening opening the basic page instead of the merged Screening console; signed-in console and existing Cases tab verified
- [x] 1. Real screening engine in Suite (mock removed, fail-closed, CI guard test)
- [x] 2. One Suite access rule (useAccess = usePortalAccess)
- [x] 3. Screening module added + backfilled (41 companies) + auto-sync from purchases
- [~] 4. Settings > Modules for client Suite admins (done); sidebar/route gating by module, move /screening into Suite, WorldAML admin module panel — next
- [ ] 5. One team, one audit trail
- [ ] 6. Free trial "Start free trial" click
- [ ] 7. One match-review queue
- [ ] 8. Automatic screening in client workflow
- [ ] 9. Branded onboarding forms + personal URLs
- [ ] 10. Rename to "WorldAML Suite" (confirm spelling) + tidy

## Suite security (plan 2026-10-03)
- [x] Live Suite audit + go-live badge (Admin → Security), append-only audit trails, anon locked out of Suite tables, 30-min idle sign-out
- [x] Two-company separation test run (client user saw 0 rows of other companies on all 54 tables)
- [x] Extra encryption for ID/passport, DOB, tax, bank fields + masking (reveal logged, admins + permitted members only)
- [ ] Two-step sign-in: required for WorldAML admins (3 without), optional per-company requirement
- [x] Nightly audit (02:00 UTC) + admin email when badge turns red
- [ ] Shared company check in every Suite server function

## Search traffic plan (7 Nov 2026)
- [x] 1. Pages Google can't see: full sitemap, own title per page, public course overviews
- [x] 2. Academy page 1 for "aml courses online", "aml certification", "aml training"
- [x] 3. Sanctions lists page title + intro
- [~] 4. Free sanctions check onto page 1 (copy + links done; blocked: tool searches 30 sample entries, needs real list data — owner decision)
- [ ] 5. Class Central + G2 listings (drafts ready; owner must send/submit)

## Blog & feed (11 Nov 2026)
- [x] Full article text in the RSS feed (for Make auto-posting)
- [x] 8 new articles scheduled Tue/Fri, 13 Nov – 8 Dec 2026 (next batch needed before 8 Dec)
- [ ] Soft 404 fix: unknown addresses return the homepage head with 200

## Screening limits & extra packs (2 Jan 2027)
- [x] Business Admin > Screening Product: edit each client's package limits, add or withdraw a free extra allowance
- [x] Suite Settings > Modules: usage, and card purchase of extra packs (100 searches €150, 500 searches €700, 100 monitored €120; valid to plan year end)
- [ ] A real paid pack purchase end to end (needs a real card payment by a paying client)

## Customer Risk Assessments (2 Jan 2027)
- [x] Protect approved ratings from older recalculation; live rolled-back regression covers profile/Mastercard flags, preserved score details and unapproved scoring; 24 focused tests pass; recalculation card feedback checked in browser with simulated response
- [x] Assess individuals and companies: questionnaire, live screening result, country risk, owners' screening roll-up, score and recommended rating
- [x] Submit, review (approve / override with reason / reject / send back), locked decision record, customer rating and next review date set on approval
- [x] Automatic "needs reassessment" flag after monitoring changes or new/confirmed matches
- [x] Verified with 21 rule tests and a full click-through on a temporary test company (individual customer)
- [ ] Not yet built: editing the rating rules per client in the app, file upload inside the assessment, IDV/company-registry checks, linking each owner to a full Screening case
- [ ] Not exercised live: a company assessment with owners, a non-admin reviewer, and a real screening run started from the assessment

## Module-based Suite dashboard (2 Jan 2027)
- [x] Filter every dashboard section and read by usable modules
- [x] Seven focused tests and browser checks passed for Screening-only, KYC-only, both, neither and mobile, with simulated module/data responses; no live client module settings changed

## Suite module access review (2 Jan 2027)
- [x] KYC / KYB records gated in the database by the member's usable module; shared records left open to Screening members
- [x] Transaction alert rules moved to KYC / KYB; unlisted Suite pages default to KYC / KYB; cross-module shortcuts hidden
- [x] Live rolled-back access test, 4 route tests and browser checks (simulated member access) passed
- [ ] Not changed: team roles (viewer, analyst) still see the same pages inside a permitted module; the Audit Trail lists events from every module
