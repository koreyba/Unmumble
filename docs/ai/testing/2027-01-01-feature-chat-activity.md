---
phase: testing
title: AI Chat activity checks
description: Coverage for live events, localization and interruption
---

# AI Chat activity checks

## Test Coverage Goals

Check the same reply with different provider capabilities and chunk boundaries. Confirm that activity never alters the saved response.

## Unit Tests

`node --test tests/ai-chat-activity.test.mjs tests/ai-chat-service.test.mjs` covers SDK V3 and V4 doubles, the installed OpenRouter adapter with local SSE fixtures, optional reasoning boundaries, quick and multi-batch imports, marker splits, fallback and cancellation. The fixtures cannot tell us whether any particular live request will emit reasoning.

## Integration Tests

`npm run test:worker -- tests/worker/ai-chat-tools.test.ts` runs the authenticated message route with local D1 and a simulated provider. Lookups and practice logging keep one base event. An eleven-card import interrupts it and returns to the profile. Check the exact SSE events, recorded tool count, saved content, feedback and buffered path.

## End-to-End Tests

`npm run test:e2e -- tests/e2e/ai-chat-activity.spec.ts tests/e2e/ai-chat-reading.spec.ts` runs the shared UI in desktop and mobile Chromium. It exercises rotation, reduced motion, an unknown phase, text before an exercise, Stop, errors and scrolling.

## Test Data

Use synthetic phrase cards and isolated test chats. No model credentials are required.

## Test Reporting & Coverage

Run `npm test`, `npm run typecheck`, `npm run lint` and `npm test --prefix mobile`. Signed release checks require release artifacts. Browser emulation covers the shared screen. Native transport still needs a device check.

## Manual Testing

Open the [sampler](../../../scripts/preview-chat-activity.mjs) output at a narrow width. Switch between Russian, Ukrainian and English. Verify a legible label and matching illustration in both themes. Confirm a screen reader announces a phase once even when the phrase changes.

## Performance Testing

Keep a long reply open. Scroll up, let another phase arrive and confirm the reading position stays put. Check a quick reply finishes immediately.

## Bug Tracking

Report the client version, locale, motion setting and synthetic sequence that reproduces the issue. Omit real chat content and raw provider events.
