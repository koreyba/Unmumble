---
phase: monitoring
title: Spaced repetition practice memory (Phase 1 — MCP)
description: Signals to watch after enabling Phase 1 practice memory in MCP
---

# Spaced repetition practice memory (Phase 1 — MCP)

## Key Signals

- D1 `rows read` / `rows written` delta after MCP sessions start logging reviews.
- Rate of `log_practice` per-entry errors (especially `errorContext` on `good`/`easy` or stale/removed `phraseId`s).
- Frequency of `delete_practice_event` calls (indicates whether agent grading guidelines need tightening).
- Growth of `phrase_practice_events` row count (to evaluate whether archival/roll-up is ever needed).
