---
phase: implementation
title: Spaced repetition practice memory (Phase 1 — MCP)
description: Technical implementation notes, changed files, edge cases, and verification
---

# Spaced repetition practice memory (Phase 1 — MCP)

## Development Setup

- Node.js >= 22.13, `npm install ts-fsrs` (`6.0.1`).
- Generate Drizzle migration via `npm run db:generate`.
- Run Worker/D1 tests via `npm run test:worker` (applies all `drizzle/*.sql` migrations automatically).

## Code Structure

- `db/schema.ts` — adds `phrasePracticeState` and `phrasePracticeEvents`.
- `drizzle/0029_*.sql` — generated append-only SQLite/D1 migration.
- `lib/vocabulary/spaced-repetition.ts` — FSRS-6 scheduling wrapper, validation helpers, event replay, and D1 repository functions.
- `lib/agent-tools/practice-memory.ts` — MCP tools (`log_practice`, `get_review_candidates`, `get_practice_history`, `delete_practice_event`).
- `lib/mcp/server.ts` — registers the shared tools from `lib/agent-tools`.
- `lib/agent-tools/cards.ts` — enriches `readCard` (`get_phrase`) with compact `practice` summary.
- `lib/vocabulary/edit-practice-phrase.ts` — copies/moves practice state and events when forking a shared catalog phrase.
- `tests/worker/spaced-repetition.test.ts` — unit, D1 lifecycle, isolation, and MCP protocol tests.

## Implementation Notes

### Core Details
- `drizzle/0029_spaced_repetition_metadata.sql` adds only `phrase_practice_events`, `phrase_practice_state`, and their two indexes. Note: `drizzle/meta/_journal.json` ends at `0021`, while `0022..0028` are standalone append-only SQL migrations, so `drizzle-kit`'s regenerated `0022` artifact was reverted and only the two new tables/indexes were emitted as `0029`.
- `lib/vocabulary/spaced-repetition.ts` builds `FSRS-6` with `defineScheduler({ model: FSRS6Model, chrono: continuousDateChrono })` (`desiredRetention: 0.9`, `enableShortTerm: false`, continuous 24h elapsed days, integer scheduled days). It strips C0/C1/DEL/invisible/bidi/BOM characters (preserving ZWJ), enforces `<=200` Unicode code points and `again`/`hard`-only notes, guards concurrent writes with event snapshots + `WHERE changes() = 1` + bounded retries, preserves existing notes on debounced `again`/`hard` updates when `errorContext` is omitted, uses O(1) incremental FSRS stepping on normal appends (falling back to full replay for debounce/delete/drift), handles backward clock skew without throwing, and drives due lookups from `idx_phrase_practice_state_user_due`.
- `get_review_candidates` rejects `{ category: "learned", includeLearned: false }` and returns `counts.newLearned` when `category === "learned"`.
- `lib/agent-tools/cards.ts` runs `readPhraseDetail` and `getPracticeSummary` concurrently via `Promise.all` (returning `null` when unpracticed and hiding raw FSRS internal fields).
- `lib/agent-tools/vocabulary.ts` updates `get_phrase`'s tool description to mention `practice`.
- `lib/mcp/oauth.ts` updates consent copy to mention recording practice history under the existing `vocabulary` scope.
- `lib/vocabulary/edit-practice-phrase.ts` transfers both `phrase_practice_state` and `phrase_practice_events` when forking a shared catalog phrase to a personal copy.
- `tests/worker/mcp.test.ts` updated expected MCP tool count from `14` to `18` and exercises `get_review_candidates`, `log_practice`, `get_practice_history`, and `delete_practice_event` through the real `worker.fetch("/mcp")` route.
- `README.md` documents the four new tools and the updated `get_phrase` output.

### Deviations & Follow-ups
- Added `counts.newLearned` conditionally when `category === "learned"` and updated `drizzle/0029_spaced_repetition_metadata.sql` with `phrase_id`-leading cascade indexes and FSRS numeric bounds `CHECK` constraints after the 3-role review.
- Hardened `getPracticeSummary` with `ACTIVE_PHRASE_EXISTS_SQL` so future callers (Phase 2 UI) never expose stale practice state for removed (`pick`) catalog phrases.
- `ai-devkit lint --feature spaced-repetition-metadata` passed all 7 doc checks; its branch check reported `[MISS]` only because the pre-existing worktree branch is named `spaced_repetition_metadata` rather than `feature-spaced-repetition-metadata`.

### Patterns & Best Practices
- Reuses existing `fail()` / `result()` helpers from `lib/agent-tools/result.ts`.
- Uses `zod` strict objects matching `lib/agent-tools/vocabulary.ts` and `lib/agent-tools/examples.ts`.
- Enforces `length <= 200` and empty `error_context` on `good`/`easy` both in Zod validation and SQLite `CHECK` constraints.

## Integration Points

- MCP endpoint `/mcp` under existing `vocabulary` OAuth scope.
- D1 database `DB` (`phrase_progress`, `phrases`, `phrase_practice_state`, `phrase_practice_events`).
- Catalog-to-custom fork path in `editPracticePhrase`.

## Error Handling

- Invalid ratings, >200-char notes, or notes supplied on `good`/`easy` return structured MCP errors (`isError: true`).
- Missing, unowned, or removed (`pick`) phrases fail per entry in `log_practice` (so valid rows in the same batch still commit) and fail whole calls in `get_practice_history` / `delete_practice_event`.
- Cursor mismatch in `get_practice_history` returns an explicit restart-list error.

## Performance Considerations

- Hot summary reads hit `phrase_practice_state` primary key or `idx_phrase_practice_state_user_due`.
- `phrase_practice_events` is queried only per card with an indexed `LIMIT` or during replay on write/delete.

## Security Notes

- Every read/write filters by authenticated `user_id` and active phrase visibility (`source_type = 'preset' OR owner_id = user_id`).
- Server assigns all timestamps and event IDs; clients cannot forge dates, intervals, or internal FSRS state.
