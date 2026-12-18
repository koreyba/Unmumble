---
phase: testing
title: Unmumble MCP testing
description: Remote vocabulary and practice tools
---

# Unmumble MCP testing

Worker integration tests in tests/worker/mcp.test.ts cover the OAuth challenge, registration, login redirect, consent, denial, code exchange and initialization.

The official SDK client connects to the Worker through a local fetch adapter. Worker tests cover account isolation, stale consent, partial imports, category preservation, translation fallback, mocked DeepL and practice URLs. The Playwright widget test uses a simulated chat host and YouGlish adapter on desktop and mobile. Verify live playback separately in each client.

## Local evidence

On 2026-12-14, all 768 Node tests, 14 Worker tests and 64 Playwright cases passed. Type checking, ESLint, the production build and Wrangler's production dry run passed. The built preview Worker returned the OAuth challenge and protected resource metadata locally.

With the real YouGlish widget, the trainer showed captions in both a simulated chat and a standalone tab. The YouTube playhead stayed at zero in local headless Chrome. One Chromium run reported YouGlish error 1. Playback and sign-in from Claude, ChatGPT and Muse remain unverified. The local OAuth suite uses a test account session in place of live Google sign-in.

## Import and search regression coverage

- `tests/worker/mcp.test.ts` exercises two senses of one word in one or two imports, repeated imports, explicit clears before and during translation, and editing a search hit beyond the first seven meanings.
- `tests/worker/mcp-import.test.ts` covers the request limit, provider failure, partial results and context conflicts.
- `tests/worker/import-targets.test.ts` checks user isolation, preset and custom phrase precedence, unsaved entries and 100-row reads.
- `tests/vocabulary-domain.test.mjs` covers exact and partial translation ranking, literal wildcard characters and unchanged list order.
- `tests/worker/mcp.test.ts` checks the advertised 240-character limit, long literal searches in English and Cyrillic with emoji, and rejection of 241 characters.

## Saved vocabulary regression coverage

- `tests/worker/phrase-detail.test.ts` compares the active translation with Practice, including after clearing, and covers legacy meanings, the 51st meaning, analysis, learner isolation and example counts.
- `tests/ai-chat-repository.test.mjs` exercises search ranking, timestamp ties, category filters and counts across current and legacy statuses.
- `tests/worker/mcp-import.test.ts` covers re-adding removed entries and preserving changes made between planning and saving.
- `tests/worker/mcp.test.ts` verifies twelve tools with the SDK, a single 100-phrase import to Learned, mixed imports, scoped reads and cursor validation through MCP.
- `tests/worker/meaning-selection.test.ts` covers shared and personal translations, including old custom cards, stale requests, concurrent edits and preservation of the Practice queue.
- `tests/worker/mcp.test.ts` checks the 51st meaning, hide and restore, explicit deletion and a listening request followed by a separate save.
- `tests/worker/mcp.test.ts` edits a shared phrase through two OAuth clients. It checks learner isolation, the returned ID, category, queue timestamps, meanings, examples, videos and chat links. Separate cases cover hidden and shared default translations.
- `tests/worker/meaning-selection.test.ts` rejects a stale context between read and write, checks combined edits on older cards and prevents duplicate translations.
- `tests/e2e/mcp-practice.spec.ts` uses a simulated chat and player to check playback requests, direct links and an unchanged guest vocabulary.
- `tests/e2e/listening-autoplay.spec.ts` checks an ignored first command, buffering followed by a cued video, manual pause and a provider requiring a user gesture. Verify real media separately by watching the playhead or captions advance before touching the page.
