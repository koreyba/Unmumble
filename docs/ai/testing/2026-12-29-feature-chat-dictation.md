---
phase: testing
title: AI Chat dictation — testing
description: Optional microphone input with editable transcripts and server-selected speech recognition
---

# AI Chat dictation

## On-device dictation

The [TinyASR tests](../../../tests/e2e/ai-chat-tinyasr.spec.ts) exercise both
editors with a controlled decoder. They check the three-minute cutoff, final
words after a partial transcript, cancellation, rejected sends and the
4,000-character limit. The [reading tests](../../../tests/e2e/ai-chat-reading.spec.ts)
check the jump button above single-line and multiline drafts. The
[preview test](../../../tests/preview/tinyasr.spec.ts) loads the actual models.

On 31 December 2026 a Chromium run of the packaged mobile UI used synthetic
Russian speech with TinyASR in Auto mode and a test chat. The three-minute
cutoff left 1,960 characters including the final phrase in the editor with
no message request. **Stop and send** on the next recording submitted one
text message including the existing draft. This run used a simulated audio
input and did not test native microphone permissions.

The following sections describe the historical hosted Whisper provider.

## Test Coverage Goals

Verify the capture lifecycle, editable draft, security boundary, independent throttling and the actual Cloudflare input format.

## Unit Tests

[Deployment configuration](../../../tests/deployment-config.test.mjs) pins the provider, binding and model in each environment. [Mobile bridge tests](../../../mobile/tests/bridge.test.mjs) check cancellation before native dispatch, pass a full-length payload through native fetch and discard a cancelled response. The mobile configuration test checks that native logging is disabled.

## Integration Tests

[Worker route tests](../../../tests/worker/dictation.test.ts) exercise authentication, origin, JSON bounds, PCM alignment, silence, WAV encoding, model selection, independent limiter keys and safe upstream failures. [Subscription tests](../../../tests/worker/subscriptions.test.ts) verify Core and Pro behavior in enforcement mode.

## End-to-End Tests

Run `npm run test:e2e -- tests/e2e/ai-chat-dictation.spec.ts`. Chromium records a generated tone using the real MediaRecorder and decoder. The API response is stubbed. Assertions include draft preservation, cancellation, late permission and reply, denied permission, 429s, unsupported installations, keyboard focus, and Russian and Ukrainian layouts at 320 and 360 pixels. Both the chat drawer and the feedback dialog must stop capture without submitting audio.

## Test Data

No personal recordings. Test the live adapter with synthetic speech. Use natural bilingual samples only with the speaker's agreement.

## Voice usage

[Draft tests](../../../tests/dictation-draft.test.mjs) cover corrections, removal and trimming. [Browser tests](../../../tests/e2e/ai-chat-dictation.spec.ts) send a multi-clip draft, recover it after denial and remove the dictated portions. Worker tests cover sample-based duration, per-clip pricing, unusable output, failed writes, foreign receipts, retries, UTC rollover, admin-only totals and account deletion.

For a local owner check, open two accounts in succession. Three clips totalling 60.5 seconds at $0.000453 per minute display $0.00045678, even if only two messages were sent. The empty account shows zeros. Verify both periods on desktop and at 320 px.

Local verification on 29 December 2026 passed with 825 Node tests, 167 Worker tests, 117 chat and subscription browser tests, the built privacy-page check and 15 mobile tests. One desktop touch case and two signed release checks were skipped. The built owner page matched the above fixture from 320 to 1180 px. Both editors dropped voice attribution when replacing a full draft with typed text ending in the same punctuation.

## Test Reporting & Coverage

Run `npm test`, `npm run typecheck`, `npm run lint`, `cd mobile && npm test` and the browser suite. The automated tests use no paid inference.

Initial local verification on 29 December 2026

| Scope | Result |
| --- | --- |
| Production build, type check and lint | Passed |
| Node and Worker suites | 822 and 164 passed |
| Desktop and mobile Chromium, cold Vite start | 83 passed, including all 14 dictation cases. One touch-only exercise skipped on desktop |
| Mobile unit, browser and page parity suites | 14, 18 and 32 passed. Two signed release checks skipped on debug builds |
| Built privacy page and Android debug build | Passed |

After review, all 24 dictation cases passed on desktop and mobile Chromium. The mobile unit suite passed 15 tests, with the same two signed release checks skipped. The rebuilt Android debug app had bridge logging disabled.

## Manual Testing

On 29 December 2026 the Android 16 emulator prompted for access on first use. Manual finish delivered PCM over the native HTTP bridge. Cancel produced no request. The automatic stop delivered 956,160 bytes to the local fixture. Returned text stayed editable. iOS plist validation and Swift parsing passed. A native iOS build and microphone checks remain unverified.

## Performance Testing

One separate live request through the Cloudflare adapter returned “Я хочу выучить английскую фразу, I would like to order a cup of coffee.” for a 4.52-second synthetic clip. Local Wrangler reported 1.70 seconds for the request. This sample establishes connectivity only.

## Bug Tracking

Report the platform, OS, recording duration, language pair, response status and whether typing recovered. Use synthetic reproductions and omit recording contents.
