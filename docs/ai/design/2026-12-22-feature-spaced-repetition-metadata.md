---
phase: design
title: Spaced repetition practice memory (Phase 1 — MCP)
description: D1 schema, ts-fsrs FSRS-6 scheduler wrapper, MCP contracts, and card lifecycle integration
---

# Spaced repetition practice memory (Phase 1 — MCP)

## Architecture Overview

```mermaid
flowchart LR
  Agent["MCP Client / AI Agent"] -->|HTTPS /mcp OAuth vocabulary| Server["lib/mcp/server.ts"]
  Server --> MemTools["lib/agent-tools/practice-memory.ts"]
  Server --> CardTools["lib/agent-tools/vocabulary.ts (get_phrase)"]
  MemTools --> Domain["lib/vocabulary/spaced-repetition.ts"]
  CardTools --> Domain
  Domain --> FSRS["ts-fsrs (FSRS-6, 90% retention)"]
  Domain --> D1[("Cloudflare D1\nphrase_practice_state\nphrase_practice_events")]
  Fork["edit-practice-phrase.ts\n(catalog fork)"] --> D1
```

- **`lib/vocabulary/spaced-repetition.ts`** owns FSRS scheduling, input normalization, session debouncing, deterministic event replay, candidate ranking, and D1 persistence.
- **`lib/agent-tools/practice-memory.ts`** registers the four new MCP tools under the existing `vocabulary` scope.
- **`lib/agent-tools/cards.ts`** attaches the compact `practice` summary to `get_phrase` responses; `list_phrases` and `search_phrases` stay unchanged to keep page payloads small.
- **`lib/vocabulary/edit-practice-phrase.ts`** transfers `phrase_practice_state` and `phrase_practice_events` when a shared catalog phrase is forked into a personal copy.

## Data Models

### `phrase_practice_state` (hot aggregate — 1 row per practiced card)

| Column | Type | Notes |
| --- | --- | --- |
| `user_id` | `TEXT NOT NULL` | FK → `users.id` ON DELETE CASCADE |
| `phrase_id` | `TEXT NOT NULL` | FK → `phrases.id` ON DELETE CASCADE |
| `practice_count` | `INTEGER NOT NULL` | Non-negative; matches count of debounced events |
| `again_count` | `INTEGER NOT NULL` | Failure count (`again`) |
| `hard_count` | `INTEGER NOT NULL` | Hard success count (`hard`) |
| `good_count` | `INTEGER NOT NULL` | Normal success count (`good`) |
| `easy_count` | `INTEGER NOT NULL` | Easy success count (`easy`) |
| `last_error_context` | `TEXT NOT NULL DEFAULT ''` | Most recent non-empty note from `again`/`hard`, ≤200 chars |
| `last_rating` | `TEXT NOT NULL` | `again \| hard \| good \| easy` |
| `last_practiced_at` | `TEXT NOT NULL` | Server ISO UTC timestamp of latest event |
| `next_review_at` | `TEXT NOT NULL` | Server ISO UTC due date computed by FSRS-6 |
| `fsrs_state` | `INTEGER NOT NULL` | Internal FSRS `State` (0–3) |
| `fsrs_stability` | `REAL NOT NULL` | Internal FSRS stability in days |
| `fsrs_difficulty` | `REAL NOT NULL` | Internal FSRS difficulty |
| `fsrs_reps` | `INTEGER NOT NULL` | Internal FSRS reps counter |
| `fsrs_lapses` | `INTEGER NOT NULL` | Internal FSRS lapses counter |
| `fsrs_scheduled_days` | `INTEGER NOT NULL` | Internal FSRS scheduled interval in days |
| `fsrs_learning_step` | `INTEGER NOT NULL` | Internal FSRS learning step |
| `fsrs_schedule_status` | `TEXT NOT NULL` | `new \| learning \| review` |
| `updated_at` | `TEXT NOT NULL` | Server ISO UTC timestamp |

- Primary key: `(user_id, phrase_id)`.
- Index: `idx_phrase_practice_state_phrase_user` on `(phrase_id, user_id)` for fast `ON DELETE CASCADE`.
- Index: `idx_phrase_practice_state_user_due` on `(user_id, next_review_at, phrase_id)`.
- Checks: valid rating/status enums, non-negative counters (`practice_count` has no `DEFAULT 0`), FSRS numeric bounds (`stability >= 0`, `difficulty BETWEEN 0 AND 10`, non-negative `reps`/`lapses`/`scheduled_days`/`learning_step`), `length(last_error_context) <= 200`.

### `phrase_practice_events` (compact append-only review log)

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `TEXT PRIMARY KEY` | `practice-<uuid>` |
| `user_id` | `TEXT NOT NULL` | FK → `users.id` ON DELETE CASCADE |
| `phrase_id` | `TEXT NOT NULL` | FK → `phrases.id` ON DELETE CASCADE |
| `rating` | `TEXT NOT NULL` | `again \| hard \| good \| easy` |
| `error_context` | `TEXT NOT NULL DEFAULT ''` | ≤200 chars; must be `''` for `good`/`easy` |
| `practiced_at` | `TEXT NOT NULL` | Server ISO UTC timestamp |

- Index: `idx_phrase_practice_events_phrase_user` on `(phrase_id, user_id)` for fast `ON DELETE CASCADE`.
- Index: `idx_phrase_practice_events_user_phrase_time` on `(user_id, phrase_id, practiced_at DESC, id DESC)`.
- Checks: valid rating enum, `length(error_context) <= 200`, `(rating IN ('again', 'hard') OR error_context = '')`.

### Hot/Cold Read Strategy

All daily reads (`get_phrase`, `get_review_candidates`) touch only `phrase_practice_state` (O(1) per card, indexed by `(user_id, next_review_at)`), minimizing D1 `rows read`. `phrase_practice_events` is read only for `get_practice_history`, debounce/replay on `log_practice`, and rollback on `delete_practice_event`.

## API Design (MCP Tools)

All new tools are registered under the existing `vocabulary` OAuth scope.

### 1. `log_practice`
- Input: `{ entries: [{ phraseId, rating: "again" | "hard" | "good" | "easy", errorContext?: string | null }] }` (`1..20` entries).
- Annotations: `readOnlyHint: false, destructiveHint: false, openWorldHint: false`.
- Validation: `errorContext` allows up to 1000 raw characters in Zod so `cleanErrorContext` can normalize NFC/whitespace/invisible chars and reject `>200` Unicode code points (or non-empty notes on `good`/`easy`) per entry without aborting valid siblings. Requires active saved phrase (`to_learn`, `learning_now`, `learnt`, `learned`).
- Behavior: processes entries sequentially (with in-memory caching across repeated `phraseId`s in one batch) and guards writes with snapshot checks + `WHERE changes() = 1` (retrying up to 2 times on concurrent writes). If the latest stored event is `< 20 minutes` before server `now` (or slightly ahead due to backward clock skew), updates that event's `rating` and `errorContext` (preserving its `practiced_at` and keeping an existing note on `again`/`hard` if `errorContext` is omitted) and replays events. Otherwise steps FSRS incrementally in O(1) when state matches event count (falling back to full replay only to self-heal mismatch).
- Output: `{ recorded, updated, failed, results: [{ index, phraseId, ok, debounced?, eventId?, practice?, error? }] }` (`isError` remains `false` for per-entry failures).

### 2. `get_review_candidates`
- Input: `{ limit?: 1..20 (default 10), category?: "learning" | "learned", includeLearned?: boolean (default true), includeNew?: boolean (default true) }`. Rejects `{ category: "learned", includeLearned: false }`.
- Annotations: `readOnlyHint: true, openWorldHint: false`.
- Scope rule: **`to_learn` is never queried or returned.** Queries drive from `phrase_practice_state` (`idx_phrase_practice_state_user_due`, `next_review_at <= now`) plus a separate bounded `NOT EXISTS` query for unpracticed eligible cards in one `db.batch`.
  - When `category` is omitted: returns due `learning` cards → due `learned` cards (when `includeLearned` is true) → unpracticed `learning` cards (when `includeNew` is true).
  - When `category === "learning"`: returns due `learning` cards → unpracticed `learning` cards (when `includeNew` is true).
  - When `category === "learned"`: returns due `learned` cards → unpracticed `learned` cards (when `includeNew` is true).
- Ranking within due buckets: lowest FSRS `retrievability` first, tie-broken by `last_rating = 'again' DESC`, binary `next_review_at ASC`, binary `phrase_id ASC`. Unpracticed cards sort by `julianday(progress.updated_at) ASC, p.id ASC`.
- Output: `{ evaluatedAt, candidates: [{ phraseId, text, sourceType, category, translation, context, reason, practice }], counts: { dueLearning, dueLearned, newLearning, newLearned? } }` (`counts` are pre-`limit` totals; unqueried buckets report `0`; `newLearned` is returned when `category === "learned"`).

### 3. `get_practice_history`
- Input: `{ phraseId, limit?: 1..20 (default 10), cursor?: { phraseId, practicedAt, eventId } }` where `practicedAt` must be a canonical UTC ISO millisecond timestamp.
- Annotations: `readOnlyHint: true, openWorldHint: false`.
- Returns newest-first compact records `{ entries: [{ eventId, rating, errorContext, practicedAt }], nextCursor, hasMore }`. Rejects missing/unowned/removed phrases and mismatched cursors.

### 4. `delete_practice_event`
- Input: `{ phraseId, eventId }`.
- Annotations: `readOnlyHint: false, destructiveHint: true, openWorldHint: false`.
- Reads ordered events first, computes remaining state, and executes `DELETE FROM phrase_practice_events ... AND <event-snapshot-guard> AND EXISTS (ACTIVE_PHRASE_EXISTS_SQL)` + guarded `DELETE`/`UPSERT phrase_practice_state WHERE changes() = 1` atomically in `db.batch` (with bounded retry). Deleting the final event resets `practice` to `null`.

### 5. `get_phrase` (extended)
- Adds `practice`: `null` or `{ practiceCount, successCount, failureCount, ratings: { again, hard, good, easy }, lastRating, lastErrorContext, lastPracticedAt, nextReviewAt, retrievability }`.
- Internal FSRS columns (`stability`, `difficulty`, `reps`, `lapses`, `learningStep`, `scheduledDays`, `state`) are not exposed.

### 6. `get_upcoming_reviews`
- Input: `{ fromDay?: 1..365 (default 1), toDay?: 1..365 (default fromDay + 6), category?: "learning" | "learned" (default "learning"), timeZone?, limit?: 1..20 (default 20), cursor?: { nextReviewAt, phraseId } }`. Days count from today in `timeZone` (1 is tomorrow). Rejects a reversed range and a range over 90 days: `days` ignores `limit`, so a longer one can exceed the 8,192-character result limit of the AI chat.
- Annotations: `readOnlyHint: true, openWorldHint: false`.
- Planning only. It lists practiced cards of one category by the local day they become due. Cards already due today are only counted in `dueToday`, because `get_review_candidates` returns them. A card practiced today counts for tomorrow at the earliest.
- Output: `{ evaluatedAt, timeZone, dueToday, days: [{ day, date, total, learning, learned }], cards: [{ phraseId, text, category, translation, date, nextReviewAt, lastRating }], nextCursor, hasMore }`. `days` covers the whole range on every page and omits dates without reviews.

## Component Breakdown

- `db/schema.ts` + generated Drizzle migration `drizzle/0029_*.sql`
- `lib/vocabulary/spaced-repetition.ts` — FSRS-6 wrapper, normalization, replay, D1 queries/writes
- `lib/agent-tools/practice-memory.ts` — MCP tool definitions and Zod validation
- `lib/agent-tools/cards.ts` — attach `practice` to `readCard`
- `lib/agent-tools/index.ts` — add `practiceMemoryTools`
- `lib/vocabulary/edit-practice-phrase.ts` — transfer practice tables during catalog fork
- `tests/worker/spaced-repetition.test.ts` — unit & D1/MCP integration tests

## Design Decisions

1. **`FSRS-6` with continuous elapsed 24h days (via `defineScheduler` + `FSRS6Model`):** verified empirically that `FSRS-7` retains an intrinsic fast trace with sub-day intervals, and `DefaultScheduler({ version: "FSRS-6" })` defaults to UTC calendar-day `elapsedDays` (causing an 8.9× stability cliff when crossing UTC midnight after 25m and mismatching `estimateRetrievability`). Building `FSRS-6` with continuous 24h elapsed days and integer scheduled day intervals keeps schedules clean (`1d / 2d / 3d / 8d` on a new card) and eliminates midnight cliffs.
2. **Event replay as single source of truth for state updates:** replaying a single card's compact event log in chronological order `(practiced_at ASC, id ASC)` guarantees zero drift between `phrase_practice_events` and `phrase_practice_state` across normal inserts, 20-minute debounce updates, and event deletions.
3. **20-minute session debounce window updates the latest event in place:** prevents multiple mentions in one conversation from artificially multiplying `practiceCount` or FSRS stability while keeping the latest assessment and error note. Preserving `practiced_at` prevents sliding-window abuse.
4. **Error context retention:** `last_error_context` stores the latest non-empty note from `again` or `hard` across remaining events so the agent still remembers the last pitfall during follow-up reviews; deleting the event that carried it recomputes `last_error_context` from earlier remaining events (or `""`).
5. **Existing `vocabulary` OAuth scope:** avoids breaking existing connected MCP clients; adding a separate consent scope can be revisited if finer-grained permissioning is needed.
6. **Card-level scope (`phraseId`):** aligns with Unmumble's independent Practice card model (different translations already get separate `phraseId`s).

## Non-Functional Requirements

- **Performance / D1 quota:** `idx_phrase_practice_state_user_due` keeps due lookups bounded without scanning events; `get_review_candidates` loads candidate rows with a single SQL join and ranks in memory within the user's `learning`/`learned` set.
- **Security & privacy:** every query scopes strictly to `user_id = subject` and active phrase visibility (`source_type = 'preset' OR owner_id = subject`). No raw chat transcripts are stored. Server generates all IDs and timestamps.
- **Reliability:** atomic `D1.batch` writes where feasible; foreign keys with `ON DELETE CASCADE` clean up deleted custom phrases and users.

## Update (2026-12-25): Learned words are out of review

- Review, `get_review_candidates` and `get_upcoming_reviews` cover `learning` only. `includeLearned` now defaults to `false`; `category: "learned"` still works on request in both tools.
- FSRS never stops scheduling a card, so "learned" needs a threshold: the next interval reaches 90 days (`LEARNED_INTERVAL_DAYS`). On-time Good answers give intervals of 1, 3, 14, 57 and 196 days, so the fifth practice crosses it.
- `users.auto_move_to_learned` (on by default for new accounts) lets that moment move a `learning_now` card to `learnt`. The move happens in the same D1 batch as the practice, from the site and from MCP.
- The move sets `phrase_progress.updated_at` to the event's `practiced_at`. Correcting, undoing or deleting that practice returns the card only while the two match, so a manual move is never reverted.
