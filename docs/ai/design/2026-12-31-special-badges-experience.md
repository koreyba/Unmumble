---
phase: design
title: Special badges — collection and celebrations
description: Learner and Owner interactions on web and mobile
---

# Special badges experience

[Requirements and catalogue](../requirements/2026-12-31-feature-special-badges.md) · [Technical design](2026-12-31-feature-special-badges.md)

## A small collection on Progress

The six [achievement rings](../../../app/progress/rewards.tsx), stars and XP stay unchanged. Directly below them, [Special badges](../../../app/progress/special-badges.tsx) shows the number of distinct badges held, up to three recent pins and **View all**. With none earned, the learner sees **Explore badges** and one attainable learning goal.

- **View all** opens a responsive grid in the [shared sheet](../../../app/components/ui/bottom-sheet.tsx). Earned badges come first. Locked public badges show a muted illustration. Hovering, keyboard focus or a press reveals its full colour. The detail view also shows the full-colour pin. The lock remains visible throughout. Undiscovered secrets are absent from the grid, totals and accessibility tree.
- Tap any pin for its illustration, name, earning rule and award dates. Manual awards explain who grants them. **Back to collection** restores the grid position and selected tile. Escape or Close returns focus to the opener.
- Bug Hunter and Co-Creator show a lower-right counter from ×1 onward. There is one tile per badge. A screen reader announces ×5 as “Times earned · 5”. Weekly Champion and Podium will follow this pattern in stage 3.

## Celebrate each award

The next visible, online, signed-in [Progress refresh](../../../app/progress/use-progress.ts) shows a compact, dismissible [panel](../../../app/progress/special-awards.tsx) below the page title. Manual grants and awards earned while away qualify. The panel takes no focus. It pauses behind an open sheet or in a background tab. It never interrupts practice or sends notifications.

| Occasion | What the learner sees |
| --- | --- |
| First award | “You earned Beta Tester!” The badge lifts into place, catches a glint and settles with small sparks. |
| Repeat | “You earned Bug Hunter again!” The same badge shines and its new count pops into place. |
| Several awards | Reveal each in order, including repeated increments. A summary with one tappable pin per badge remains until dismissed. |

Each animation takes about 600 ms. **View badge** opens that award directly. For example, two accepted reports during an absence produce Bug Hunter ×1, then ×2. Tapping the summary pin opens a single detail with both dates.

Acknowledge each visible reveal independently of taps or animation completion. Keep unseen grants pending after interruption or early dismissal. Refresh ownership on return, suppress withdrawn grants and clear the panel on account change. Revisiting a badge never triggers a new award.

Use the [UI kit](../../ui-kit.md) in both themes and [Progress motion](../../../app/progress/motion.css). Reduced motion shows static art and the final count. Announce results politely once per batch. Keep decorative sparks silent, translated names readable at 320 px and touch targets at least 44 px.

## Owner controls on the web

1. **Grant** — Open a learner from the [directory](../../../app/admin/page.tsx). Choose **Add badge** in [Special badges](../../../app/admin/badges.tsx). The [Progress picker](../../../app/progress/special-gallery.tsx) shows every released badge in colour, including automatic and secret ones. A check marks a one-time award the learner already has and prevents another grant. Counted badges show their current total. Confirm the selected badge with the editable private reason prefilled.
2. **Revoke** — The account displays all owned badges together. Click one to see its history and, for counted badges, **Award again**. Select the mistaken occurrence by date and source. Preview the resulting count. Removing the last occurrence removes ownership. Open a fully revoked badge via **Add badge** to reissue it with a fresh celebration.
3. **View holders** — Filter the directory by badge. Each current holder appears once with count and latest award date. Return to the same directory page from the account.

For changes, confirm the account, badge, resulting count and private reason. Disable resubmission while saving. On conflict, refresh before confirming again. No count editor, badge creation, image upload or availability controls.
