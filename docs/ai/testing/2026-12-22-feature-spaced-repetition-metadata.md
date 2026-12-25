---
phase: testing
title: Spaced repetition practice memory (Phase 1 — MCP)
description: Test strategy and checklist for FSRS-6 scheduling, D1 persistence, lifecycle hooks, and MCP tools
---

# Spaced repetition practice memory (Phase 1 — MCP)

## Test Coverage Goals

- Unit + D1/Worker runtime tests covering every branch of `lib/vocabulary/spaced-repetition.ts` and `lib/agent-tools/practice-memory.ts`.
- End-to-end MCP tool invocation via `WebStandardStreamableHTTPServerTransport` against real Miniflare D1 with all Drizzle migrations applied.
- Regression checks across the existing test suite (`npm run typecheck`, `npm run lint`, `npm run build`, `node --test tests/*.test.mjs`, `npm run test:worker`).

## Unit Tests

### FSRS-6 Scheduler & Normalization (`lib/vocabulary/spaced-repetition.ts`)
- [x] Initial review of a brand-new card produces day-level intervals (`again` = 1d, `hard` = 2d, `good` = 3d, `easy` = 8d) with `desiredRetention = 0.9` and no sub-day minute steps.
- [x] Multi-step replay produces increasing intervals on repeated `good`/`easy` and drops stability / increments lapses on `again` after `review`.
- [x] `estimateRetrievability` decays monotonically over time and returns `null` when never practiced.
- [x] `cleanErrorContext` normalizes NFC/whitespace, accepts up to 200 chars on `again`/`hard`, rejects >200 chars, and rejects non-empty notes on `good`/`easy`.
- [x] `presentPracticeSummary` derives `successCount = hard + good + easy`, `failureCount = again`, and omits raw internal FSRS fields.

## Integration Tests (`tests/worker/spaced-repetition.test.ts`)

- [x] `log_practice` batch records valid entries, rejects invalid ratings / notes on `good`/`easy` / missing / `pick` / cross-user phrases per index without aborting valid rows.
- [x] `log_practice` never changes `phrase_progress.status` (`to_learn`, `learning_now`, `learnt`, `learned`).
- [x] 20-minute session debounce updates the latest event in place (including duplicate `phraseId`s in the same batch), preserves `practicedAt`, does not inflate `practiceCount`, and recomputes FSRS state cleanly.
- [x] After >20 minutes, a new event row is inserted and advances FSRS state and `practiceCount`.
- [x] `lastErrorContext` carries the most recent non-empty note from `again`/`hard` across subsequent `good`/`easy` reviews.
- [x] `get_review_candidates` never returns `to_learn` or removed (`pick`) cards.
- [x] `get_review_candidates` prioritizes due `learning` cards by lowest retrievability, then due `learned` cards, then unpracticed `learning` cards (respecting `category`, `includeLearned`, `includeNew`, and `limit`).
- [x] `get_phrase` returns compact `practice` summary (or `null` when unpracticed) without exposing raw FSRS fields.
- [x] `get_practice_history` paginates newest-first with cursor validation and rejects mismatched cursors or foreign/removed phrases.
- [x] `delete_practice_event` removes the targeted event, replays remaining events accurately (including restoring an earlier `lastErrorContext`), and removes `phrase_practice_state` when deleting the last remaining event.
- [x] Different translations of the same spelling (`phraseId`s) maintain independent practice histories and schedules.
- [x] Deleting a custom phrase cascades deletion of `phrase_practice_state` and `phrase_practice_events`.
- [x] Forking (renaming) a catalog phrase transfers both `phrase_practice_state` and `phrase_practice_events` to the new personal `phraseId`.
- [x] Cross-user isolation: Alice cannot read, log, or delete Bob's practice state or events.

## End-to-End Tests

- [x] Full MCP OAuth/tool test suite (`tests/worker/mcp.test.ts`) passes without regression (29/29, tool count updated 14 → 18).

## Test Data

- Miniflare D1 initialized via `applyD1Migrations` from `drizzle/`.
- Seeded users (`alice`, `bob`), catalog rows (`a01` etc.), and custom cards covering `to_learn`, `learning_now`, `learnt`, `learned`, `pick`, and multi-translation pairs.

## Test Reporting & Coverage

- Latest run (`npm run typecheck && npm run lint && npm test`):
  - `npm run typecheck`: passed (exit 0).
  - `npm run lint`: passed (exit 0).
  - `npm run build`: passed.
  - `node --test tests/*.test.mjs`: 849 passed, 0 failed.
  - `npm run test:worker`: 12/12 files passed, 81/81 tests passed (including `tests/worker/spaced-repetition.test.ts` 7/7 and `tests/worker/mcp.test.ts` 29/29 with full `worker.fetch("/mcp")` round-trip).
- Verified in `tests/worker/spaced-repetition.test.ts`: continuous UTC-midnight parity, backward clock skew, invisible/bidi/ZWJ/code-point `errorContext` validation, debounced note preservation/explicit clearing, `changes() = 1` rejection guard on removed (`pick`) catalog phrase, incremental vs full replay parity, concurrent `Promise.all` logging, `EXPLAIN QUERY PLAN` usage of `idx_phrase_practice_state_user_due`, future-due exclusion, `counts` (`newLearned` & `includeLearned: false` conflict), strict ISO-ms cursor rejection, multi-event rollback reverting `lastErrorContext`, SQLite `CHECK` constraints, user/phrase `ON DELETE CASCADE`, and catalog-fork isolation leaving Bob's rows intact.
- `ai-devkit lint --feature spaced-repetition-metadata`: all 7 phase docs `[OK]` (git branch name mismatch `[MISS]` because existing worktree branch is `spaced_repetition_metadata`).

## Manual Testing

- Verify in a connected MCP client after deploying preview that `log_practice`, `get_review_candidates`, `get_phrase`, `get_practice_history`, and `delete_practice_event` work smoothly without reconnecting OAuth.

## Performance Testing

- Not required for Phase 1; verify indexed due lookup query shape stays bounded.

## Bug Tracking

- Track any follow-up gaps in the implementation doc before PR review.
