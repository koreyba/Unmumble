---
phase: implementation
title: Unmumble MCP implementation
description: Remote vocabulary and practice tools
---

# Unmumble MCP implementation

The Worker routes OAuth and MCP separately from the browser API. Consent binds the connection to the signed-in subject. Each call looks up the current learner in D1. No new D1 schema.

The base tools live in `lib/agent-tools` and use the shared vocabulary domain. `lib/mcp/server.ts` publishes them to MCP clients, and the AI chat publishes the same definitions to its own model (see the AI chat design). Changing a description or schema changes both. The optional `examples` grant adds three tools for the learner's saved clips. Imports validate each row, reuse existing translations and group up to 50 distinct missing texts per DeepL request. D1 writes use at most ten distinct phrases per group. Existing state survives repeated imports. Practice returns an encoded URL and a static MCP Apps resource that hosts the regular trainer.

## Catalog, filters and saved examples

`list_phrases` and `search_phrases` accept Practice queue ordering and local time groups. A cursor includes the filter set and calendar boundaries. Changing filters or passing midnight requires restarting the query. Existing default lists retain creation order. `list_catalog` includes the caller's progress and only active catalog analyses. `add_catalog_phrase` resolves the selected ID directly, including when a personal phrase has the same text.

The OAuth server advertises `examples` as optional and shows its permissions on the consent page when requested. Existing vocabulary grants stay valid. `save_example` requires an active card. The first save keeps its metadata on repeat calls. Deletion checks the learner, current phrase and example ID.

Both the direct link and widget receive the same trainer URL. A saved launch validates the example on the server and checks the signed-in browser's own card before loading a provider. The URL carries IDs and playback choices. Captions, attribution and access tokens stay out of it.

## Listening and translation selection

`start_practice` includes `play=1` for both text and saved phrase IDs. The direct link and embedded trainer use the same URL. The tool does not write vocabulary.

On a listening request, the trainer waits for the widget and clip. If native autoplay leaves the clip idle, the trainer tries `play()` up to three times. It waits during buffering and cancels pending attempts on playback, manual Play or Pause, errors or a source switch. If the browser requires a gesture for sound, Play remains available. Restoring a saved full video keeps its separate playback rules.

`get_phrase` returns `activeVersion` for `hide_translation` and a `version` per meaning for `select_meaning` and `delete_meaning`. Each version covers the learner, phrase, progress, active selection and meaning count. Per-meaning versions also cover the target text and context. Each command returns an updated card. Fetch the relevant page again before changing a meaning outside the returned page.

Selection writes only `practice_meaning_id`. An explicit personal ID takes precedence over a custom phrase's older translation. A blank selection hides the translation and suppresses automatic translation. Deleting the active meaning leaves a blank selection. Deleting any other meaning preserves the current selection. The queue timestamp is unchanged.

## Saved vocabulary

When `update_phrases` receives `text`, it uses the Practice edit transaction. Catalog edits and combined edits require a fresh `activeVersion` from `get_phrase`. Older clients can still rename a personal phrase with just its ID and text. Omit `meaningId` in this mode. Omitted translation and context keep their current values.

The first write checks the same selection snapshot used for the version. A change to catalog wording creates a private phrase and moves only this learner's progress, meanings, examples, saved video links and practice chat references. The shared phrase stays available. A hidden translation stays hidden on a text-only edit. The response includes the resulting card and its current `phraseId`.

- `get_phrase` returns up to 20 meanings per call. A legacy meaning appears once at the start. The next cursor identifies the first unread personal meaning by phrase, creation time and ID. The active Practice selection is returned on every page, including a null `activeMeaningId` after a clear.
- `get_vocabulary_stats` groups active progress only. Both stored learned statuses map to `learned`. The Practice source filter groups preset entries under `catalog`.
- `search_phrases` binds the cursor to its normalized query and category. Exact phrases precede exact translations, followed by partial hits. Within each group, newer entries come first.
- The optional top-level `add_phrases.category` applies only to new or previously removed entries. If omitted it defaults to `to_learn`.

## Context and meaning selection

`add_phrases` groups missing translations by context, then by normalized English text. A single import waits up to eight seconds for at most ten DeepL requests. Unfinished translations return `translationPending`. A manual clear blocks automatic translation, including results that arrive while the learner clears the card.

Each personal meaning stores one context. A different translation can have its own context. For an existing translation, imports can fill an empty context. A conflict preserves the saved context and returns `context_conflict` on that row. A context that could not be stored returns `context_not_saved`. Use `update_phrases` with a meaning ID to deliberately replace a saved context.

`list_phrases` accepts queries up to 240 Unicode code points, for MCP clients and the AI chat. It uses literal substring matching for phrases and translations. The repository ranks exact personal translation matches before partial matches when selecting the seven personal meanings to return. The list order and total meaning count are unchanged.
