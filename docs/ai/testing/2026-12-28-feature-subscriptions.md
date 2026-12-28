---
phase: testing
title: Unmumble subscriptions — testing
description: Provider-independent plans, access, quotas and owner support for Unmumble
---

# Subscriptions

## Test Coverage Goals

Verify plan boundaries, owner isolation, quota races, simulation and data retention with synthetic accounts.

## Unit Tests

[Trainer harness](../../../tests/subscription-trainer.test.mjs) verifies denial and autoplay suppression. [AI service](../../../tests/ai-chat-service.test.mjs) verifies failure cleanup and a late completion after cancellation from another tab. The Worker suite simulates a lost reset response, duplicate submissions, stale periods and missing reply cleanup. Check that committed replies remain counted after chat deletion.

## Integration Tests

[Subscriptions](../../../tests/worker/subscriptions.test.ts) uses migrated D1 to cover directory pagination and search, duplicate emails, owner-only events, environment-specific owner checks, plan selection, gifts, overlapping sources, ordered revisions, grace, exact expiry, calendar rollover, concurrent reservations, resets, deletion, overrides, key selection and vocabulary export. [MCP](../../../tests/worker/mcp.test.ts) checks both consent and a previously issued token.

## End-to-End Tests

[Browser tests](../../../tests/e2e/subscriptions.spec.ts) check the link to plan comparison, absence of both management links and simulation controls in Settings, hidden subscriptions with no usage request, the Pro notice for locked chat and visible video history. Guest preview tests cover the existing entry points. Run on desktop and mobile Chromium.

The default-plan regressions cover new and existing accounts, guest rejection, owner isolation, quota overrides, lower paid and gift plans, expiry and rollback. The automated Settings check covers the included Pro label. The built Worker walkthrough covers the separate price comparison. [Chat recovery](../../../tests/e2e/ai-chat-recovery.spec.ts) covers Stop after downgrade, hidden Retry and immediate draft recovery on 403 or 429. [Review](../../../tests/e2e/repeat-tab.spec.ts) checks the localized lock after a rating is denied.

## Test Data

Use local sessions and synthetic user identifiers only. No charges or external provider calls are required.

## Test Reporting & Coverage

Local results on the feature branch on 2026-12-28

| Check | Result |
| --- | --- |
| npm run build, npm run test:ci, npm run test:worker | Build succeeded. 792 Node and 156 Worker tests passed |
| npm run typecheck and npm run lint | Both passed without errors or warnings |
| npm run test:preview -- --workers=2 | 26 passed |
| Targeted subscription, chat recovery and Review browser tests on desktop and mobile | 46 passed |
| CI=true npm run test:e2e -- --workers=3 --reporter=list | 342 passed. Two touch-only cases skipped on desktop and passed on mobile Chromium |
| npm test in mobile | Mobile web build succeeded. 12 passed. Signed OTA archive and APK release checks skipped |
| npm run test:pages --prefix mobile | 32 passed. Both languages verified web authentication and the native home fallback for /admin and /plans |
| npx ai-devkit@latest lint --feature subscriptions | 16 checks passed |

No live payment provider, actual billable API calls, live YouGlish playback, native device release or production deployment were tested.

## Manual Testing

Ran a built local Worker with real D1 storage, two synthetic sessions and Chromium. An ordinary account received 403 for /admin. The owner searched by email, granted unlimited-duration Pro, set and restored a personal allowance, then revoked Pro. The learner started simulated Core, canceled and expired it. The review queue switched from 200 to 403. A saved word moved on Free retained its context and status in the downloaded JSON. Test accounts were removed and D1 foreign key checks returned no issues.

On the revised UI, checked a fresh local learner and an owner against the built Worker in Chromium. Verified the Settings link, plan confirmation, immediate upgrade, deferred downgrade, cancellation and keeping the active plan. Verified partial search, saved query on return, browser history navigation, gifts, revocation, per-account allowance edits, restore, failed payment, recovery, refund and expiry. The learner returned to Free. Tested mobile width and both color schemes. Removed only the temporary QA learner and verified foreign keys.

A separate local Worker verified the Preview combination of visible customer UI and disabled billing. All three paid plans were readable without purchase actions. With both flags off and a synthetic owner fingerprint, Settings contained no subscription or management links, /plans returned 404 and the owner could still open /admin and list accounts.

Verified the owner-only AI cost display on a local Worker with production flags and synthetic identities. Confirmed month rollover, stored history, partial coverage, zero cost, small values, isolation across accounts and unchanged spend after quota reset. Verified the hidden customer UI, 404 on the plan page and customer summary and 403 on owner resources for ordinary users. The local owner could open the directory and inspect monthly and historical amounts. Verified that the chat stream and regular chat, subscription, session and vocabulary export responses exclude costs, including for the owner. Checked recovery after the last account disappears from the current directory page. In the built owner UI, dropped two reset requests and verified the retry reused the same period and operation ID. The D1 tests also cover resetting during generation and delivering a completion twice.

## Review coverage

- Architecture. Reviewed D1 access resolution, per-account usage, background translation, streamed AI failure recovery and lifecycle transitions. Verified replay after a limit reduction, daily rollover and per-account cleanup.
- Security. Verified owner isolation with the customer UI off, stale account rejection without a write, and stored simulation isolation outside loopback. The trainer requires a positive allowance response when limits apply.
- QA. Exercised international search, duplicate emails, stale responses in the player, plan changes and owner actions on a local Worker with synthetic accounts.

## Performance Testing

Race reservations at the last available unit and verify that counters never exceed the configured cap in enforcement mode.

## Bug Tracking

Resolve regressions before enabling enforcement. Track live-provider validation separately.
