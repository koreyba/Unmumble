---
phase: deployment
title: AI Chat dictation — deployment
description: Optional microphone input with editable transcripts and server-selected speech recognition
---

# AI Chat dictation

## Infrastructure

Each deployed Worker needs its own Workers AI binding called `AI` and the existing chat rate limiters. Vite development deliberately omits the remote binding unless `UNMUMBLE_REMOTE_AI=1` is set.

## Deployment Pipeline

Run the standard web build and preview tests. Build the Capacitor assets and native apps using the [mobile guide](../../../mobile/README.md). Local checks do not publish artifacts.

## Environment Configuration

Keep `wrangler.jsonc` (including `env.preview`), `wrangler.preview.jsonc` and `wrangler.production.jsonc` aligned. Set `DICTATION_PROVIDER=cloudflare` and `DICTATION_MODEL=@cf/openai/whisper`. Regenerate Worker types after changing bindings.

## Deployment Steps

1. Deploy the Worker to preview. Verify chat access, a mixed-language clip, cancel before upload, and normal text input with the binding disabled.
2. Check Android and iOS permission prompts on the native builds. Confirm microphone release on leaving the app. Review the [mobile data inventory](../../../mobile/play/data-safety.md) for the store submission.
3. Ship the Worker and native apps through their normal release workflows. An OTA alone cannot add native microphone permission.

## Database Migrations

Apply [0037_dictation_usage.sql](../../../drizzle/0037_dictation_usage.sql) before rolling out the Worker. Preview applies pending migrations automatically. Apply production migrations explicitly before merging. Existing accounts start at zero. Older clients contribute clip usage but cannot attribute sent messages until updated. Preserve the table on rollback.

## Secrets Management

The Workers AI binding authenticates inference. No OpenAI key or public API token is needed.

## Rollback Plan

Set `DICTATION_PROVIDER` to `off` and redeploy. The route returns 503 and the next chat list refresh removes the microphone. Existing text chat continues to work.
