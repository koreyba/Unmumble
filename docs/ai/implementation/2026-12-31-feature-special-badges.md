---
phase: implementation
title: Special badges implementation
description: From earning a badge to acknowledging its celebration
---

# Stage 1 implementation

[Catalogue](../requirements/2026-12-31-feature-special-badges.md) · [Storage and later stages](../design/2026-12-31-feature-special-badges.md)

## Add a badge

1. Give it a stable ID and choose manual or automatic, single or counted, visible or secret in [the registry](../../../lib/progress/special-badges.ts). Keep historical IDs stable through renames.
2. Add its [enamel pin](../../../app/progress/special-art.tsx) and the name and hint in [each locale](../../../locales/). The account panel and learner collection use the same definitions.
3. For automatic awards use trusted evidence. The [eligibility function](../../../lib/progress/special-eligibility.ts) receives the personal best, six tracks and registration time during the [existing Progress claim](../../../lib/progress/store.ts). A failed special award is retried on the next claim. No second practice-history scan is needed.
4. Exercise the [acceptance cases](../testing/2026-12-31-feature-special-badges.md) for a new award, correction, retry and delivery. A new repeatable automatic award needs a stable occurrence key before enabling it.

## Learner flow

The [client](../../../app/progress/use-special-badges.ts) posts the account ID, `action: "claim"` and supported IDs to [the badge endpoint](../../../app/api/progress/badges/route.ts). This claim leases existing reveals. It cannot grant an award. The server returns active grants, pending awards and a lease ID when applicable. It omits audit fields. A visible reveal sends `action: "ack"` with account, grant and lease IDs. The [collection](../../../app/progress/special-badges.tsx) groups active awards by ID. The [celebration panel](../../../app/progress/special-awards.tsx) handles the queue independently of the medal animations.

## Owner flow

Open **Admin → user → Special badges** and select a badge. Check the email, account ID, badge and resulting count. Enter a private reason and confirm. For a correction select the exact dated award, then **Revoke award**. **Reissue award** restores that occurrence. Retry an unconfirmed operation in the same sheet so it retains its original operation ID. The directory's badge filter lists current holders.

The [Owner UI](../../../app/admin/badges.tsx) posts to `/api/admin/badges` via the [existing Owner gate](../../../worker/subscriptions.ts). [Storage](../../../lib/progress/special-store.ts) derives the count from the journal. Both write paths use the same occurrence and correction rules. The client never sets a count.
