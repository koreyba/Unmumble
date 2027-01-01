---
phase: monitoring
title: AI Chat activity diagnostics
description: Distinguishing display problems from failed generation
---

# AI Chat activity diagnostics

## Key Metrics

Compare existing generation duration, interruptions, tool failures and completion rates before and after rollout. Short operations may have no visible frame.

## Monitoring Tools

Use existing Worker events and the local [controlled browser scenarios](../../../tests/e2e/ai-chat-activity.spec.ts) to distinguish stream issues from rendering issues.

## Logging Strategy

Activities are transient. Keep message content, tool inputs, reasoning and raw stream chunks out of logs.

## Alerts & Notifications

Use the existing chat failure signals. Missing optional reasoning events are expected.

## Dashboards

The feature adds no analytics requests or dashboards. Server timings alone cannot tell whether a caption was painted.

## Incident Response

If a cue sticks, reproduce the phase transition locally. Check terminal cleanup, canonical recovery and native buffering. If generation itself regresses, follow the [rollback plan](../deployment/2027-01-01-feature-chat-activity.md).

## Health Checks

A plain message should finish without an artificial delay. An exercise should render after persistence. After Stop or a failed turn, the live cue should disappear and retry should remain available.
