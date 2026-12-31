---
phase: planning
title: Special badges delivery plan
description: Three levels of difficulty across five reviewable changes
---

# Delivery plan

[Catalogue and rules](../requirements/2026-12-31-feature-special-badges.md) · [Acceptance scenarios](../testing/2026-12-31-feature-special-badges.md)

The first change includes documentation and a usable collection. Keep later releases separate where the evidence, privacy questions and failure modes change.

| Stage | PR | Scope | Ready when |
| --- | --- | --- | --- |
| Simple | 1 · This PR | Six contribution badges, two streaks, Happy Anniversary and Explorer. Journal, Owner controls, artwork, translations and celebrations. | The Owner can grant, correct and list. A returning learner sees earned badges once per occurrence. Existing scores and scheduling remain unchanged. |
| Medium | 2 · Local practice | Night Owl, Early Bird, Holiday Spirit and Comeback. Capture local event evidence for repeated playback, chat and Review. | Time-window edges, zone changes, missed days and retries are tested. No activity is inferred from a page visit. |
| Medium | 3 · Dictation | First Voice. Preserve the provenance of dictated words through edits and submission. | Only qualifying English dictation that survives into a saved message counts. No stored audio is needed. |
| Complex | 4 · Conversation | English Only. Track qualifying user turns per chat. | Language, duplicate and reset rules pass a multilingual fixture set. Client retries never double-count. |
| Complex | 5 · Competition | Weekly Champion and Podium. Finalise closed UTC weeks from complete standings. | Ties, eligibility at cutoff, opt-outs, corrections and resumed settlement produce deterministic counts. |

PRs 2–5 reuse the first release's correction and delivery flow. The weekly pair ships together because both rely on one final result. Introduce a badge in the catalogue only when its rules, artwork, Owner actions, translations and tests are ready. Verify the [migration and release sequence](../deployment/2026-12-31-feature-special-badges.md) for each change.

Notifications remain a separate product decision. Future delivery can consume the existing award events independently of whether a celebration was shown.
