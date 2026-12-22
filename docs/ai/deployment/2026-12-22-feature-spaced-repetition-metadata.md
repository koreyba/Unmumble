---
phase: deployment
title: Spaced repetition practice memory (Phase 1 — MCP)
description: Migration and rollout notes for Phase 1 D1 tables and MCP tools
---

# Spaced repetition practice memory (Phase 1 — MCP)

## Rollout Checklist

1. Apply append-only Drizzle migration (`phrase_practice_state` and `phrase_practice_events`) to preview D1 before deploying the Worker.
2. Deploy preview Worker and smoke-test MCP tools (`log_practice`, `get_review_candidates`, `get_phrase`, `get_practice_history`, `delete_practice_event`) using an existing `vocabulary` connection.
3. Apply the same migration to production D1 before deploying production.

## Rollback Notes

- Schema change is strictly additive (two new tables + indexes, no edits to existing tables). Rolling back the Worker leaves existing flows intact; no destructive migration rollback is required.
