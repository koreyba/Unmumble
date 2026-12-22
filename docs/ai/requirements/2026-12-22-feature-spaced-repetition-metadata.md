---
phase: requirements
title: Spaced repetition practice memory (Phase 1 — MCP)
description: Per-card FSRS practice memory, compact review history, and review recommendations over MCP
---

# Spaced repetition practice memory (Phase 1 — MCP)

## Problem Statement

Unmumble currently stores vocabulary cards, translations, examples, and manual categories (`to_learn`, `learning`, `learned`), but `phrase_progress` keeps no practice history or forgetting-curve state. Learners practicing primarily through MCP with an AI assistant lose continuity between sessions: the agent cannot tell which words are overdue, which ones repeatedly fail, or what specific mistake happened last time.

Unmumble should not duplicate flashcard exercises that an agent already generates better in conversation. Instead, it should act as the persistent memory and scheduling layer.

## Goals & Objectives

- **Primary goals (Phase 1 — this PR):**
  - Store per-card spaced-repetition practice metadata in D1 keyed by `(user_id, phrase_id)` so different translations/meanings of the same spelling track independently.
  - Record standard 4-grade FSRS ratings (`again`, `hard`, `good`, `easy`) where `again` counts as failure and `hard`/`good`/`easy` count as success.
  - Keep a short free-text `errorContext` (up to 200 characters) filled by the agent only on `again` or `hard`.
  - Store a compact append-only review history per attempt (timestamp, rating, optional `errorContext` for `again`/`hard`) with no chat transcripts, enabling mistake-pattern inspection, deleting mistaken agent logs with full FSRS recalculation, and future FSRS weight optimization.
  - Schedule recommendations server-side using `ts-fsrs` (`FSRS-6`, default weights, 90% desired retention, day-level intervals without sub-day minute timers).
  - Expose MCP tools for logging reviews (single or batch), fetching prioritized review candidates, reading a compact summary in `get_phrase`, reading paginated history, and deleting a mistaken event.
  - Draw review candidates strictly from **`learning`** (`learning_now`) and **`learned`** (`learnt`/`learned`) — **never from `to_learn`**.
- **Secondary / Phase 2 (documented, not built in this PR):**
  - Add a **Review / «Повторить»** tab on the site as an automatic view over `learning_now` and `learned` (excluding `to_learn`) with three sections: **Пора сегодня** (due today), **Проблемные** (frequent `again`/`hard`), and **Скоро** (collapsed upcoming list), supporting manual translation reveal, 4-grade self-rating, listening links, and history/rollback.
- **Non-goals (explicitly out of scope for Phase 1):**
  - Any UI changes, dashboards, charts, or subtitle highlighting.
  - Personal FSRS weight optimization (400+ reviews).
  - Separate practice modes (reading/recall/production/listening), topic tags, confused-word links, or personal anchor sentences.
  - Changes to the built-in site AI chat (`ai_chats`).
  - Storing conversation transcripts or automatic history pruning/roll-up jobs.
  - Automatic movement between `to_learn`, `learning`, and `learned`.

## User Stories & Use Cases

- As a learner practicing via MCP, I want the agent to log each practiced card with one of four FSRS ratings and a brief mistake note on `again`/`hard`, so I do not have to click flashcard buttons or repeat my weak spots every session.
- As a learner starting a review session, I want the agent to request the most urgent cards from `learning` and due `learned` cards (never `to_learn`) with a clear reason (`recent_again`, `due`, `due_learned`, `new`) and compact practice summary.
- As a learner inspecting a card, I want `get_phrase` to show total practices, success/failure and per-rating counts, last mistake note, last practice date, next review date, and current recall probability (`retrievability`).
- As a learner catching an inaccurate agent assessment, I want to delete that specific history entry so counts, last error note, and FSRS scheduling recompute accurately.
- As a learner renaming a catalog phrase into a personal copy, I want my practice summary and history to move with the card.
- Edge cases:
  - Repeated logs for the same card inside a short session window (20 minutes) must collapse into the latest session attempt instead of inflating counters or FSRS stability.
  - Logging for `good`/`easy` with a non-empty `errorContext` is rejected so mistake notes stay strictly tied to `again`/`hard`.
  - Removing a custom card deletes its practice state and history via cascade; removing a catalog card (`status = 'pick'`) excludes it from reads, candidates, and writes until re-added.

## Success Criteria

- Migrations apply cleanly to local D1 and Cloudflare Workers Vitest runtime.
- `ts-fsrs` (`FSRS-6`, default weights, `desiredRetention = 0.9`, `enableShortTerm = false`) produces deterministic day-level schedules (`again` = 1d, `hard` = 2d, `good` = 3d, `easy` = 8d on a fresh card) with zero sub-day timers.
- `get_review_candidates` never returns `to_learn` or removed (`pick`) cards, ranks due `learning` cards by lowest retrievability first, includes due `learned` cards, and only falls back to unpracticed `learning` cards when requested (`includeNew`, default `true`).
- Debouncing within 20 minutes updates the latest event in place and recomputes state without incrementing `practiceCount`.
- Deleting any event from history accurately replays remaining events and either updates `phrase_practice_state` or removes it when no events remain.
- `get_phrase` exposes compact `practice` metadata (or `null` when never practiced) without leaking internal FSRS tuning fields.
- Manual vocabulary categories remain unchanged by all practice-memory tools.
- Catalog-to-custom rename forks transfer both `phrase_practice_state` and `phrase_practice_events`.
- `npm run typecheck`, `npm run lint`, `npm run build`, `node --test tests/*.test.mjs`, and `npm run test:worker` all pass.

## Constraints & Assumptions

- Runtime: Cloudflare Workers + D1 SQLite via Drizzle ORM append-only migrations.
- Existing `vocabulary` OAuth scope covers the new MCP tools so connected clients work immediately without re-consenting (separate opt-in scope deferred unless requested).
- Only the server assigns timestamps and computes FSRS state; MCP callers supply only `phraseId`, `rating`, and optional `errorContext`.
- Assumption: `phraseId` uniquely represents a card and its active translation; in-place edits of a single card's spelling/wording keep its practice memory, while adding a new translation creates a separate card with its own memory.

## Questions & Open Items

- Resolved: use all 4 FSRS ratings (`again`, `hard`, `good`, `easy`), keep compact per-attempt history for rollback and future optimization, exclude `to_learn` from review candidates, and expose Phase 2 UI as an automatic «Повторить» tab over `learning` and `learned`.
- Deferred to Phase 2: exact thresholds for the UI «Проблемные» section, UI layout, and copy localization.
- Deferred beyond Phase 2: separate OAuth scope (if ever needed), FSRS weight optimization endpoint, and tiered archival of old error notes.
