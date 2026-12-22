---
phase: planning
title: Spaced repetition practice memory (Phase 1 — MCP)
description: Ordered implementation plan for Phase 1 MCP PR and deferred Phase 2 UI tab
---

# Spaced repetition practice memory (Phase 1 — MCP)

## Milestones

- [x] Milestone 1: Align product requirements, FSRS-6 model choice, and Phase 1/2 split.
- [x] Milestone 2: Add D1 schema, migration, `ts-fsrs` wrapper, and repository logic.
- [x] Milestone 3: Register MCP tools, extend `get_phrase`, and wire catalog-fork transfer.
- [x] Milestone 4: Complete unit, D1 runtime, and MCP integration verification.
- [ ] Milestone 5 (Phase 2 — separate PR): Implement «Повторить» tab UI over `learning` and `learned`.

## Task Breakdown

### Phase 1: Foundation
- [x] Task 1.1: Install `ts-fsrs` and verify `FSRS-6` vs `FSRS-7` scheduling behavior under `enableShortTerm: false`.
  - Outcome: selected `FSRS-6` for day-level intervals (`1d/2d/3d/8d`).
- [x] Task 1.2: Initialize and populate AI DevKit docs (`requirements`, `design`, `planning`, `implementation`, `testing`, `deployment`, `monitoring`).
- [x] Task 1.3: Add `phrase_practice_state` and `phrase_practice_events` to `db/schema.ts` and add append-only migration `drizzle/0029_spaced_repetition_metadata.sql` (reverted `drizzle-kit`'s regenerated `0022` artifact because `0022..0028` are outside `_journal.json`).
  - Covers testing: schema constraints, cascade deletes, migration apply.
- [x] Task 1.4: Implement `lib/vocabulary/spaced-repetition.ts` (FSRS-6 scheduler, normalization, replay, debounce, candidate ranking, D1 read/write operations).
  - Depends on: Task 1.3.
  - Covers testing: FSRS transitions, retrievability ranking, 20-min debounce, event deletion rollback, `to_learn` exclusion.

### Phase 2: Integration
- [x] Task 2.1: Add `lib/mcp/practice-memory.ts` (`log_practice`, `get_review_candidates`, `get_practice_history`, `delete_practice_event`) and register it in `lib/mcp/server.ts`.
  - Depends on: Task 1.4.
- [x] Task 2.2: Attach compact `practice` summary to `readCard` in `lib/mcp/cards.ts` (`get_phrase`).
  - Depends on: Task 1.4.
- [x] Task 2.3: Transfer `phrase_practice_state` and `phrase_practice_events` on catalog fork in `lib/vocabulary/edit-practice-phrase.ts`.
  - Depends on: Task 1.3.
- [x] Task 2.4: Document the new MCP tools concisely in `README.md`.

### Phase 3: Verification & Review
- [x] Task 3.1: Add worker/D1/MCP tests in `tests/worker/spaced-repetition.test.ts` and update expected MCP tool count in `tests/worker/mcp.test.ts` (`14` → `18`).
- [x] Task 3.2: Run `npm run typecheck`, `npm run lint`, and `npm test` (`build` + 849 node tests + 80 worker tests).
- [x] Task 3.3: Update `implementation` and `testing` docs with final evidence.

## Dependencies

- `ts-fsrs@6.0.1` (MIT) added to `package.json`.
- Drizzle migration must be applied in preview/production before serving the updated Worker.

## Risks & Mitigation

- **Risk:** `FSRS-7` fast trace causing sub-day intervals in MCP chat usage → **Mitigation:** explicitly pin `version: "FSRS-6"` and `enableShortTerm: false` with tests asserting day-level `dueAt`.
- **Risk:** Duplicate logs in one conversation inflating intervals → **Mitigation:** 20-minute session debounce preserving the first event timestamp in that window.
- **Risk:** State drift after deletion/update → **Mitigation:** deterministic replay from `phrase_practice_events`.
- **Risk:** Cross-user data leakage or logging against removed (`pick`) cards → **Mitigation:** user-scoped joins requiring active `phrase_progress.status` on every operation and covered by isolation tests.
- **Risk:** Over-fetching in `get_review_candidates` for very large lists → **Mitigation:** indexed `phrase_practice_state` lookup and compact candidate limit (`1..20`); refine SQL pushdown later if accounts grow past thousands of `learning`/`learned` cards.
