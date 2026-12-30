---
phase: design
title: AI Chat dictation — design
description: Optional microphone input with editable transcripts and server-selected speech recognition
---

# AI Chat dictation

> Historical design for the hosted Whisper provider. See the [current TinyASR flow](../../../README.md#ai-chat-dictation) and [deployment guide](../deployment/2026-12-29-feature-chat-dictation.md) for on-device dictation.

## Architecture Overview

```mermaid
flowchart LR
  Mic[Compact or expanded editor] --> Capture[MediaRecorder]
  Capture --> PCM[16 kHz mono PCM]
  PCM --> API[Authenticated dictation route]
  API --> Guard[Plan, origin, size and rate checks]
  Guard --> Adapter[DictationProvider]
  Adapter --> CF[Cloudflare Workers AI]
  CF --> Draft[Editable draft]
  Draft -->|User presses Send| Chat[Existing AI chat flow]
```

## Data Models

The device converts its native recording format to signed 16-bit little-endian mono PCM. One second occupies 32,000 bytes. The cap is 960,000 bytes or 1,280,000 base64 characters. This lets the Worker verify the duration without decoding a caller-supplied media container. The native transport already handles JSON.

## API Design

- `GET /api/ai/chats` includes the server-selected `dictationProvider` display name or null. Older servers omit it.
- `POST /api/ai/dictation` takes exactly `{"audio":"<base64 PCM>"}`. It returns editable text and an optional `voiceMessageId` with `Cache-Control: no-store`. No chat ID, language, prompt or model is accepted.
- The Worker checks the session and existing hosted AI entitlement. The route checks origin, media type, rate, byte count and PCM sample alignment. Neither D1 chat writes nor chat turn reservations occur.

## Component Breakdown

[Recorder](../../../lib/dictation/recorder.ts) owns the microphone and the recording deadline. [useDictation](../../../app/components/use-dictation.ts) controls one operation per composer, including late permissions and cancellation. The [route](../../../app/api/ai/dictation/route.ts) hands validated PCM to [DictationProvider](../../../lib/dictation/provider.ts). The [Whisper adapter](../../../lib/dictation/cloudflare-whisper.ts) wraps it in WAV and sends a byte array through the [Workers AI binding](https://developers.cloudflare.com/workers-ai/models/whisper/).

## Design Decisions

[Usage accounting](../../../lib/dictation/usage.ts) stores a random receipt, account ID, UTC month, 16 kHz sample count and rate per completed inference, including unusable output. Rejected requests and upstream failures have no confirmed usage. A failed metrics write leaves the transcript usable without a receipt.

The editor tracks dictated ranges in memory. The last retained clip supplies the existing `clientMessageId` when the user sends the draft. The first accepted chat turn marks that account’s receipt once, in the same D1 batch, with the send month and final Unicode code point count. Several clips can contribute to one message. No recording or transcript is copied into usage records. Removing a chat preserves the cost totals. Deleting the account removes the records.

The server permits only registered provider and model pairs. To add another batch model, implement `transcribe(pcm, signal)`, return the provider's display name, register its exact ID in the resolver, and add an adapter contract test. Keep credentials and format conversion server-side. Update the privacy disclosure and Wrangler configuration before enabling it. An unknown pair disables dictation. Streaming would require an additional transport.

## Non-Functional Requirements

Request microphone access only after a tap. Release tracks on stop, cancellation, failure or page exit. Cap provider work with a 20-second abort signal. Ignore late replies even when the native HTTP call cannot be interrupted. Keep audio and transcripts out of application logs, persistent storage and the chat generation pipeline until the user sends the edited text.
