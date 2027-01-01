---
phase: testing
title: AI Chat activity checks
description: Coverage for live events, localization and interruption
---

# AI Chat activity checks

## Test Coverage Goals

Check the same reply with different provider capabilities and chunk boundaries. Confirm that activity never alters the saved response.

## Unit Tests

`node --test tests/ai-chat-rotation.test.mjs` checks the 103 distinct captions in every locale, independent queues over multiple turns, complete cycles, single choices, repeated React effects and constant random draw counts across list sizes.

`node --test tests/ai-chat-activity.test.mjs tests/ai-chat-service.test.mjs` covers SDK V3 and V4 doubles, the installed OpenRouter adapter with local SSE fixtures, optional reasoning boundaries, quick and multi-batch imports, marker splits after a tool, late reasoning boundaries, a paused consumer, fallback and cancellation. The fixtures cannot tell us whether any particular live request will emit reasoning.

## Integration Tests

`npm run test:worker -- tests/worker/ai-chat-tools.test.ts` runs the authenticated message route with local D1 and a simulated provider. Lookups and practice logging keep one base event. An eleven-card import interrupts it and returns to the profile. Check the exact SSE events, recorded tool count, saved content, feedback and buffered path.

## End-to-End Tests

`npm run test:e2e -- tests/e2e/ai-chat-activity.spec.ts tests/e2e/ai-chat-reading.spec.ts tests/e2e/ai-chat-recovery.spec.ts` runs the shared UI in desktop and mobile Chromium. It checks three consecutive sends, the 1999/2000 and 4999/5000 ms boundaries, rapid changes, return to the same activity, native captions and exercise drafts with a different interface and chat language, hidden tabs, delayed or partial catalogs, visible motion, reduced motion, accessible labels, an unknown phase, text before an exercise, Stop, errors, recovery and scrolling.

## Test Data

Use synthetic phrase cards and isolated test chats. No model credentials are required.

## Test Reporting & Coverage

Run `npm test`, `npm run typecheck`, `npm run lint` and `npm test --prefix mobile`. Signed release checks require release artifacts. Browser emulation covers the shared screen. Run `node --test --test-name-pattern='pull to refresh' mobile/tests/browser.mjs` after packaging. A swipe can reload the chat only after the active reply ends. Native transport still needs a device check.

## Manual Testing

Open the [sampler](../../../scripts/preview-chat-activity.mjs) output at a narrow width. Switch between Russian, Ukrainian and English. In the actual app, set the interface to English and native language to Ukrainian, then open a previous chat. Check that Exercises stays in English and inserts Ukrainian text above the draft. Verify a legible label and matching illustration in both themes. Confirm a screen reader announces a phase once even when the phrase changes.

## Performance Testing

Keep a long reply open. Scroll up, let another phase arrive and confirm the reading position stays put. Check a quick reply finishes immediately.

## Bug Tracking

Report the client version, locale, motion setting and synthetic sequence that reproduces the issue. Omit real chat content and raw provider events.
