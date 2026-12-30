---
phase: planning
title: AI Chat dictation — planning
description: Optional microphone input with editable transcripts and server-selected speech recognition
---

# AI Chat dictation

> Historical design for the hosted Whisper provider. See the [current TinyASR flow](../../../README.md#ai-chat-dictation) and [deployment guide](../deployment/2026-12-29-feature-chat-dictation.md) for on-device dictation.

## Milestones

1. Establish an authenticated, bounded transcription route with a swappable adapter.
2. Connect both editors, mobile permissions and localized states.
3. Exercise cancellation, length boundaries, Android transport and a bilingual Cloudflare sample.

## Task Breakdown

- [x] Apply AI Chat access checks and separate rate keys.
- [x] Add the Cloudflare adapter and explicit environment configuration.
- [x] Integrate the microphone, timer, error recovery and draft review.
- [x] Document activation, privacy and rollback.

## Dependencies

Workers AI binding, session middleware, existing rate limiters, MediaRecorder, Web Audio and the Capacitor bridge.

## Timeline & Estimates

The feature branch contains the web and native changes together. Web activation can precede mobile distribution. Existing binaries remain usable during the transition.

## Risks & Mitigation

Automatic detection can translate or drop a language switch. Require review before sending. Avoid duplicate inference by disabling retries and permitting a single active capture.

## Resources Needed

Preview account with chat access, an Android handset or emulator and an iOS device for the native release check.
