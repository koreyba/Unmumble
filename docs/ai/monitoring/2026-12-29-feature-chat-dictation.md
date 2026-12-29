---
phase: monitoring
title: AI Chat dictation — monitoring
description: Optional microphone input with editable transcripts and server-selected speech recognition
---

# AI Chat dictation

## Key Metrics

Track request counts, 429s, 5xx responses and duration for `POST /api/ai/dictation`. Review Workers AI usage for `@cf/openai/whisper` independently from chat generation costs.

## Monitoring Tools

Use existing Worker request metrics and the Workers AI usage page. Check preview and production separately.

## Logging Strategy

Use route, status, duration and aggregate usage. Never log request bodies, audio arrays, transcripts, upstream exceptions or user identifiers.

## Alerts & Notifications

No new alert channel is installed. Investigate sustained timeouts or unexpected usage before raising limits.

## Dashboards

The existing chat spend report covers OpenRouter. It excludes Workers AI dictation. The per-location limits are abuse controls and cannot guarantee a free-quota ceiling.

## Incident Response

For 503s, check the binding, model ID and rate limiters. For 429s, distinguish the account and edge guards from Workers AI quota exhaustion by checking usage. For 502s or 504s, retry manually with non-sensitive speech. Disable the provider if needed using the [rollback instructions](../deployment/2026-12-29-feature-chat-dictation.md).

## Health Checks

In preview, dictate one short phrase and cancel a second one. Expect one successful transcription request, no chat messages and the microphone indicator to clear.
