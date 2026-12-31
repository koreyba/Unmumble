---
phase: testing
title: Special badges — acceptance and regression tests
description: Acceptance checks for eligibility, owner actions, celebrations and account isolation
---

# Special badges

Stage 1 has automated coverage. Stages 2 and 3 describe future acceptance criteria. Use synthetic accounts and a migrated local D1 database. Repeat the shared checks at each stage.

[Catalog and rules](../requirements/2026-12-31-feature-special-badges.md) · [Technical design](../design/2026-12-31-feature-special-badges.md) · [Experience](../design/2026-12-31-special-badges-experience.md)

## Running stage 1 checks

- Run `node --test tests/special-badges.test.mjs` for catalogue membership, anniversary boundaries and distinct tracks.
- Run `npm run test:worker` for the [journal](../../../tests/worker/special-store.test.ts), [account-bound delivery](../../../tests/worker/special-progress.test.ts), [Owner API](../../../tests/worker/subscriptions.test.ts) and [account deletion](../../../tests/worker/delete-account.test.ts).
- Run `npm run test:e2e -- special-badges.spec.ts admin-badges.spec.ts progress.spec.ts` on desktop and narrow Chromium. The [learner flow](../../../tests/e2e/special-badges.spec.ts) uses synthetic responses. The [Owner fixture](../../../tests/e2e/admin-badges.spec.ts) mounts the actual account panel in isolation. Worker tests cover the access gate.
- Run `npm test --prefix mobile` then `node --test mobile/tests/browser.mjs` to check the packaged screen, including two award dates on one tile at 320 px. Run `npm run i18n:check` for catalogue and placeholder parity.

## Stage 1 · Ten badges and the collection

| Scenario | Expected result |
| --- | --- |
| Grant Beta Tester, Early Adopter, Supporter and Ambassador twice each. Grant Beta Tester after the beta ends. | One active award and celebration per badge. No date gate or expiry. |
| Grant Bug Hunter and Co-Creator twice each. Revoke one occurrence, then the last. | One tile each, ×1 → ×2 → ×1. At zero, ownership ends and the holder leaves the list. |
| Combine Review ratings, playback and sent chat across local dates. Test best streaks of 29, 30, 99 and 100 days. | Unstoppable unlocks at 30, Centurion at 100. Past records count. Visits, card saves and repeated actions on one day cannot extend a streak. |
| Visit Progress before the first local account anniversary, on it and a year later. | Happy Anniversary appears on the first eligible signed-in visit only. For 29 February registrations, test 28 February the following year. |
| Earn stars on five distinct medal tracks, then the sixth. Repeat with historical stars after removing a card. | Explorer requires a star in each track. Six stars on one track do not qualify. |

## Stage 2 · Five badges from practice and speech

- Check Night Owl (00:00–04:00), Early Bird (05:00–07:00) and Holiday Spirit (31 December 22:00–1 January 06:00) just before, at and after each boundary. Include the start and exclude the end in local event time. At 01:00 on 1 January both applicable badges unlock. Date-only records cannot establish an hour.
- Play one phrase at 04:59 and replay it at 05:00. Early Bird unlocks while the practice day counts once. Repeated local hours during daylight-saving changes and subsequent zone changes cannot duplicate an award.
- For Comeback, start with a practice day. Six inactive days are insufficient. After seven full empty days, award only on the third consecutive practice day. Exclude new users with no prior practice.
- First Voice unlocks when a sent message retains two dictated English words. Exclude one word, English only in typed text, removed dictation, cancellation, failed saves and legacy message markers without evidence.

## Stage 3 · Three badges from chat and weekly results

- For English Only, nine qualifying turns in one chat plus one elsewhere earn nothing. The tenth in the original chat succeeds. Short English replies under three words, repeated normalized text, links alone, emoji, retries, exercises and assistant turns cannot advance the count. Clear non-English or mixed-language replies reset it.
- Nine positive scorers plus a zero-score member earn no weekly awards. With ten opted-in scorers, ranks 1, 1, 3, 3, 5 give both leaders Weekly Champion and all four top-three learners Podium, including ties outside the visible leaderboard.
- Test ratings immediately before and at Monday 00:00 UTC. The latter belongs to the new week. Race manual and automatic grants for one learner, badge and week. Retry interrupted settlement. Expect one occurrence. Opt-outs and edits after cutoff leave settled results intact. A second winning week increments both counters.

## Shared checks

### Owner and persistence

- Grant Beta Tester and then Early Adopter to the same account. Verify both tiles after closing the picker. Add the remaining eight badges. Compare all grant IDs after each write via Owner detail and learner Progress against the same migrated D1. Revoke Early Adopter and verify the other nine IDs survive on both sides.
- In the picker, check that previously awarded one-time badges are disabled and repeatable badges remain selectable. Cancel via Escape, check focus returns and confirm no write. Accept the default reason for a grant. Edit it for another. Select one dated repeat to revoke and restore it from history.

- Grant and revoke any enabled badge through the web Owner panel. Include automatic and secret badges. Browse holders across pages with duplicate emails. Verify account ID, count and private audit reason. Ordinary users, guests, shared demos and stale sessions cannot administer badges or browse holders.
- Retry a lost response with the same operation ID. Reject a changed payload. Concurrent duplicates produce one grant and one private `badge.awarded.v1` event keyed by `grantId`. A failed transaction produces neither. Revoke one occurrence twice. Expect one `badge.revoked.v1` referencing the grant. Other grants survive. Replaying a revoked trigger cannot restore it. An explicit Owner reissue creates one fresh grant.
- Delete and recreate the account. No ownership, pending reveal or delayed award transfers. Badge records and events contain no raw chat text, audio or transcript. Learner responses omit owner notes, holder identities and unearned secrets. Acknowledging a reveal leaves the award event available for a future consumer. No notifications are sent.

### Learner experience

- Keep Progress open during an Owner grant. Reopen the gallery, refocus the window, restore the page or reconnect. Check that the collection refreshes without reclaiming XP or interrupting an active celebration. Delay one request, grant another badge and open the gallery before the response arrives. One follow-up read must include both badges. Temporary network failure preserves the open collection. A session mismatch removes it.

- Open Progress after a first grant and a counted repeat. Both show the award animation. The repeat animates the count on one tile. Queue multiple awards, dismiss midway and return. Only revealed awards are acknowledged. Withdrawn grants stay silent. Switching accounts clears pending UI.
- Race two tabs and another device. Only one holds the display lease. Recover unacknowledged grants after expiry. Retrying acknowledgement, refreshing and reopening the collection cannot replay acknowledged celebrations.
- Check keyboard focus, one polite announcement per batch, reduced motion with equivalent static feedback, both themes, all locales and 320 px layouts on web and packaged mobile.

### Existing behavior

Keep [Progress](../../../tests/worker/progress.test.ts), [owner access](../../../tests/worker/subscriptions.test.ts), [Review](../../../tests/worker/spaced-repetition.test.ts) and [browser journeys](../../../tests/e2e/progress.spec.ts) green. Compare identical practice histories with and without special badges. The six medals, XP, daily goal, recall, weekly scores and practice streak must match. Every first rating still schedules tomorrow. Older clients leave unknown grants pending. A badge service failure cannot block practice, playback or chat.
