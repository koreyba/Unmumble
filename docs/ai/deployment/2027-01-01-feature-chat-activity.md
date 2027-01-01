---
phase: deployment
title: AI Chat activity rollout
description: Compatibility with existing chat streams and signed updates
---

# AI Chat activity rollout

## Deployment configuration

Use the existing Worker and shared web bundle. There are no new environment variables, migrations, model settings or native permissions. Mobile shells that forward [chat events](../../../mobile/README.md#ai-chat-streaming) can receive the shared UI via signed OTA. Older shells buffer the whole reply, so only a local waiting cue is available during the request.

## Verification

Run the [checks](../testing/2027-01-01-feature-chat-activity.md). On preview, try an ordinary question, a lookup, a multi-batch import on a test account, a new exercise and a submitted answer. Confirm the profile stays through quick lookups and returns after the import. Stop during generation and reopen the chat. Repeat on a streaming phone. Confirm one POST per send and no captions in history.

## Rollback Plan

Restore the preceding Worker or shared UI through the normal release process. The older SDK client ignores transient data. A new client receiving a stream without activity keeps the base profile. No stored records need conversion.
