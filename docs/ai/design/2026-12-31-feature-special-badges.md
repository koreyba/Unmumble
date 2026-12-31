---
phase: design
title: Special badges — technical design
description: Durable grants, owner corrections and private award celebrations
---

# Special badges

**Stage 1 implemented. Stages 2 and 3 proposed.** [Rules and catalogue](../requirements/2026-12-31-feature-special-badges.md) · [Experience](2026-12-31-special-badges-experience.md) · [Plan](../planning/2026-12-31-feature-special-badges.md) · [Tests](../testing/2026-12-31-feature-special-badges.md)

## Ownership

The [catalogue](../../../lib/progress/special-badges.ts) defines stable IDs, visibility and counting mode. Localized copy, artwork and eligibility rules ship with the application. The Owner can grant any enabled badge. Beta Tester needs no availability window. Grants last until correction or account deletion. They confer no access, XP or leaderboard points.

The [D1 event journal](../../../drizzle/0044_special_badges.sql) sits alongside [Progress](../../../lib/progress/store.ts). The six medal tracks, saved stars and existing API responses stay intact. Every first Review rating still schedules tomorrow. Derive ownership and display counts from active grants grouped by account and badge.

| Badge | Occurrence key within an account and badge | Display |
| --- | --- | --- |
| All single awards | One permanent key shared by automatic and manual grants | One tile |
| Bug Hunter, Co-Creator | Owner operation ID per confirmed contribution | One tile with ×1 onward |
| Podium, Weekly Champion | Monday UTC of the closed week, shared by both sources | One tile with ×1 onward |

### [One write path](../../../lib/progress/special-store.ts)

1. Validate the account ID and creation timestamp against the current user row at write time. Require a unique operation ID for each Owner command. Bind it to the actor, action, target and payload. Identical retries return the recorded result. Reject changed payloads.
2. Insert one private `badge.awarded.v1` row per grant. Its `event_id` is the `grantId`. The row also holds the occurrence key and any Owner audit details. A conditional insert and unique constraints prevent concurrent duplicate grants. Check the command receipt in the same D1 batch. A failed batch leaves the occurrence retryable.
3. Revoke a specific `grantId` once. Record the correction and `badge.revoked.v1` event atomically, retaining the original occurrence key. Suppress undelivered celebrations. Revoking one of five wins leaves ×4. At zero the account leaves the holders list. Replaying a trigger cannot restore the award.
4. An explicit Owner reissue references the revoked grant and creates a fresh grant and celebration for that occurrence. Allow only one replacement per revoked grant and one active grant per occurrence. A genuinely new winning week has its own key.

## Private delivery

Each event stores the account, badge, server UTC timestamp, resulting count and ordered sequence. A revocation has its own event ID and references the original grant. Only delivery fields change. Exclude private actor details and reasons from learner and notification payloads. A future notification consumer can read committed events in order, deduplicate by event ID and recheck active status before sending. Give it a separate delivery cursor. This release sends no notifications.

- The [learner endpoint](../../../app/api/progress/badges/route.ts) uses [Progress write checks](../../../app/api/progress/write.ts) and private, uncached responses. Return only active grants the client supports. Unsupported awards stay pending for compatible clients.
- On a visible signed-in Progress visit, reconcile eligible history. Claim up to ten pending awards in sequence under a 60-second exclusive account lease across tabs and devices. A single transaction claims the batch and reads the collection. Recalculate reveal counts from active grants so corrections take effect on refresh. Reject acknowledgements of revoked awards.
- Acknowledge each visible reveal separately by account, lease and grant ID, including static reduced-motion feedback. Retry acknowledgements idempotently. Never acknowledge a preload. Expiry recovers interrupted displays. A crash between reveal and acknowledgement can replay that reveal.
- Clear pending UI and ignore late responses on account change. Exclude guests and shared demos. Cascade account deletion through grants, events, evidence and deliveries. Guard delayed work against recreated accounts. Deploy additive migrations before handlers. Older clients can continue to use Progress. If badge requests fail, keep learning and existing Progress available.

## Owner controls

The web [account panel](../../../app/admin/account.tsx) uses `/api/admin/badges` with the server-side [Owner gate](../../../worker/subscriptions.ts). Require same-origin JSON writes with a confirmed account, reason and operation ID. Show active counts, individual occurrences and correction history. Show 20 distinct holders per page, ordered by latest award and account ID. Restrict holder lists and audit data to the Owner. Secret names and art ship in the client. The learner interface and API omit unearned secrets.

## Evidence by delivery stage

### 1 · Manual awards and saved history

The Owner issues six contribution badges. The [eligibility check](../../../lib/progress/special-eligibility.ts) runs after the normal Progress claim. Best practice streaks of 30 and 100 days unlock Unstoppable and Centurion. Explorer needs a saved star on each track. Happy Anniversary uses the first signed-in Progress visit on or after the local anniversary of registration, clamping 29 February to 28 February. Skip full history scans during display acknowledgements.

### 2 · Practice windows and First Voice

Use the same local practice days as the streak for Comeback. A Review rating, playback or a saved learner chat message qualifies. For time windows, capture the accepted action's server timestamp and validated local time zone. [Playback](../../../app/api/progress/playback/route.ts) stores dates only. Extend [trainer](../../../public/trainer.html) reporting so replay across a window boundary can qualify while daily scoring stays deduplicated.

[Draft spans](../../../lib/dictation/draft.ts) currently live on the client. Send bounded surviving dictation ranges with the final message. Validate against the [saved user turn](../../../lib/ai-chat/repository.ts) and check only those ranges for two English words. Treat this as a client-assisted signal. A message ID prefix alone proves too little.

For transient evidence persist a minimal eligibility marker with the accepted action. Retry award processing independently of the learner flow. Keep raw audio, transcripts and message copies out of badge storage. Skip historical awards where evidence is missing.

### 3 · English Only and weekly results

Process saved learner turns once in conversation order. Use a deterministic language check and retain a short per-chat run, normalized duplicate fingerprints and last processed turn. Count ten distinct English messages of at least three words in one chat. Exclude exercises. Ignore short English replies and reset on clear non-English or mixed-language turns.

The live leaderboard returns a subset and membership can change. Record membership transitions and scoring changes alongside source writes. Freeze full results as of Monday 00:00 UTC for the preceding half-open week. Count each card once per UTC day for members eligible at cutoff. Require ten positive scorers. Use competition ranks with ties. Rank one earns both badges and ranks two and three earn Podium.

Add a scheduled Worker to finalize closed weeks, resume incomplete runs and issue grants from immutable results. Retain minimal account references, scores and ranks without aliases. Discard temporary scoring history once results are durable. Later edits or membership changes leave closed results intact. Begin with the first fully observed week.
