---
phase: requirements
title: Special badges and permanent collections
description: Catalogue, earning rules, repeat awards and Owner corrections
---

# Special badges

[Experience](../design/2026-12-31-special-badges-experience.md) · [Technical design](../design/2026-12-31-feature-special-badges.md) · [Delivery plan](../planning/2026-12-31-feature-special-badges.md) · [Implementation](../implementation/2026-12-31-feature-special-badges.md) · [Acceptance](../testing/2026-12-31-feature-special-badges.md) · [Release](../deployment/2026-12-31-feature-special-badges.md) · [Monitoring](../monitoring/2026-12-31-feature-special-badges.md)

The six continuous medal tracks answer “How much have I practised?” This collection recognises distinct moments that learners can remember, from testing the beta to reaching a hundred practice days.

## Collection rules

- A signed-in learner has one tile per badge. A single award is permanent. A repeatable badge displays ×1 from the first grant, then ×2, ×3 and so on. Five weekly wins will show one Weekly Champion tile marked ×5.
- Every new award gets a visual celebration on Progress, including repeats and manual grants. A learner returning after time away can see missed awards in order. With reduced motion the same result appears statically.
- Public badges explain how to earn them before they unlock. Secrets appear only after discovery. A collection is private. Special badges carry no XP, access privileges or leaderboard points.
- The Owner can grant **any released badge**, correct one mistaken award and see each current holder once. Removing one of five valid grants leaves ×4. Correcting the last removes ownership. Only deliberate reissue can restore a revoked occurrence.
- No expiry, availability switch or date editor. Beta Tester is manually awarded whenever the Owner chooses. A holiday time window describes the qualifying action. Once awarded, both stay in the collection.
- Names, rules and artwork ship with the application. No creation form, image uploads or count editor. Keep award events usable by a future notification feature. No notifications in this scope.

## Stage 1 · Simple · Included in this PR

| Badge | How to earn it | Display |
| --- | --- | --- |
| Beta Tester | Owner recognises participation in beta testing. Joining a group alone does not grant it. | Once |
| Early Adopter | Owner recognises an early user of Unmumble. | Once |
| Bug Hunter | Owner confirms a distinct reported bug. | Count each confirmed bug |
| Co-Creator | Owner recognises a suggestion that shipped. | Count each implemented suggestion |
| Supporter | Owner recognises support for the project. | Once |
| Ambassador | Owner recognises introducing Unmumble to a new audience. | Once |
| Unstoppable | Reach a best practice streak of 30 local days. | Once |
| Centurion | Reach a best practice streak of 100 local days. | Once |
| Happy Anniversary | Open Progress on or after the first local anniversary of registration. Use 28 February for a leap-day registration. | Secret, once |
| Explorer | Earn at least one star on **each** of the six tracks — cards added, later reviews, Learned, phrases heard, saved videos played and words used in chat. | Secret, once |

Credit existing evidence on the next signed-in Progress claim. A personal best counts even after a break. Retained stars count even after content removal. Use existing practice days from playback, a sent learner message or a Review rating. Opening the app and saving a card alone do not extend a streak. Keep every first Review rating due tomorrow.

## Stage 2 · Medium · Proposed rules

| Badge | How to earn it | Display |
| --- | --- | --- |
| Night Owl | Practise from 00:00 until 04:00. | Secret, once |
| Early Bird | Practise from 05:00 until 07:00. | Secret, once |
| Holiday Spirit | Practise from 22:00 on 31 December until 06:00 on 1 January. | Secret, once |
| Comeback | After a practice day and at least seven full inactive days, practise on three consecutive days. | Secret, once |
| First Voice | Send a message retaining at least two dictated English words. Typing them, cancelling or replacing the dictation does not count. | Once |

Use local time at the action, including the start and excluding the end. One action can qualify for several badges. Never infer an hour from a date or speech from a message prefix.

## Stage 3 · Complex · Proposed rules

| Badge | How to earn it | Display |
| --- | --- | --- |
| English Only | Send ten distinct, consecutive English turns of at least three words in one free chat. | Once |
| Weekly Champion | Finish a closed leaderboard week in first place. | Count qualifying weeks |
| Podium | Finish in the top three of a closed week. First also earns Weekly Champion. | Count qualifying weeks |

Ignore assistant turns, exercises, repeated text, retries, links alone, emoji and short English replies. A clear non-English or mixed-language reply resets the run. Keep a separate run per chat.

Close weeks Monday 00:00 UTC. Require at least ten opted-in participants with positive scores. Equal scores share a place, so ranks 1, 1, 3, 3 earn four Podium awards. Use the complete final standings. An Owner correction and automatic settlement must agree on the same week. Review these proposed thresholds against real usage before introducing the later stages.
