---
phase: implementation
title: AI Chat dictation — implementation
description: Optional microphone input with editable transcripts and server-selected speech recognition
---

# AI Chat dictation

> Historical design for the hosted Whisper provider. See the [current TinyASR flow](../../../README.md#ai-chat-dictation) and [deployment guide](../deployment/2026-12-29-feature-chat-dictation.md) for on-device dictation.

## Development Setup

Install dependencies with `npm ci` in the repository root and in `mobile`. Vite removes the remote AI binding by default. To exercise a real account locally with Wrangler authenticated, run `UNMUMBLE_REMOTE_AI=1 npm run dev`. This uses remote inference and can consume quota. Use the existing signed-in chat setup.

## Code Structure

[Design and provider extension guide](../design/2026-12-29-feature-chat-dictation.md) · [API](../../../app/api/ai/dictation/route.ts) · [Composer](../../../app/components/ai-chat-composer.tsx) · [Worker tests](../../../tests/worker/dictation.test.ts)

## Implementation Notes

The UI moves from idle to permission, recording, transcription and back to idle. The timer starts after microphone permission. Finish and the 30-second limit share the same stop path. Unexpected stream loss discards the clip. Cancel aborts the active operation and releases the microphone even if permission arrives late. Opening chat history, starting navigation or moving focus into a separate modal also cancels dictation. The native bridge rechecks cancellation after reading the body and before dispatch. It cannot recall data already sent.

## Integration Points

The account chat list advertises the provider. The mobile runtime additionally checks the native `supportsDictation` method. Old binaries lack microphone metadata, so they cannot enable recording through an OTA alone. The server resolver reads `DICTATION_PROVIDER`, `DICTATION_MODEL` and the `AI` binding.

## Error Handling

A denied permission, invalid clip, blank output, upstream error, timeout or rate limit leaves the draft unchanged. A combined draft over 4,000 characters is rejected as a whole. A user can shorten it and dictate again. No automatic retry.

## Performance Considerations

Capture uses the device's default codec. OfflineAudioContext resamples the clip once. Only the server adapter builds the WAV and the numeric array required by Whisper.

## Security Notes

The client cannot select a destination or supply a model. No browser secrets or third-party SDKs. Capacitor bridge logging is disabled in both debug and release builds to keep clips and transcripts out of device logs. Rate keys use hashed account identifiers, with separate dictation and chat counters. During subscription enforcement the hosted AI rules also apply to dictation.
