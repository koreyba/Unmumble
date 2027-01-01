---
phase: planning
title: AI Chat activity delivery
description: Scope and verification for the shared web and mobile screen
---

# AI Chat activity delivery

## Milestones

Deliver the [public event and illustrations](../design/2027-01-01-feature-chat-activity.md) together. Verify mixed client versions before distribution.

## Task Breakdown

- [x] Observe model-independent events and actual tool execution.
- [x] Add localized captions, motion, accessible announcements and an offline sampler.
- [x] Exercise the SDK, Worker route, canonical history and browser controls locally.
- [ ] Check a hosted preview and streaming handset during release verification.

## Dependencies

AI SDK data parts, the existing chat stream, interface catalogs and shared mobile screen.

## Timeline & Estimates

One shared web change. Streaming-capable mobile builds can receive the UI through the existing signed update channel.

## Risks & Mitigation

Short operations can finish between paints. Let them pass without adding latency. During disconnection suppress stale activity and retain canonical recovery.

## Resources Needed

For [release checks](../deployment/2027-01-01-feature-chat-activity.md), use a test account with saved vocabulary and a handset supporting chat streaming.
