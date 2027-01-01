---
phase: requirements
title: AI Chat activity requirements
description: Make pauses understandable during replies and exercises
---

# AI Chat activity

## Problem Statement

After an introduction appears, an interactive exercise may still take several seconds to arrive. The learner needs a visible sign that work continues.

## Goals & Objectives

Show one localized line with a small animated illustration beside the current reply. Use affectionate first-person phrasing. Keep humor about the assistant's work and avoid jokes about a learner's mistakes.

## User Stories & Use Cases

- A learner sees the same animated profile throughout short lookups. A larger vocabulary import gets a temporary cue, then the profile returns until the next visible action.
- A learner sees a flask while a new exercise takes shape and a check mark when submitting an answer.
- A learner who prefers reduced motion gets the same information with static illustrations.

## Success Criteria

Only observed actions move the indicator to another phase. Select actions that can plausibly last a second or two by operation type. Never delay a reply or time individual operations to decide which caption to show. Each phase has one or more phrases. A plain answer works without tools or reasoning signals. Keep the last displayed caption and icon for two seconds after a successful reply. Stop, failure or a new turn clears them immediately. Reopening the chat shows only saved messages.

## Constraints & Assumptions

Keep the existing chat API, canonical recovery and native bridge. Avoid progress percentages, predictions and extra model calls. Use the account’s native language for captions and exercise drafts across web and mobile, falling back to the interface when a catalog is unavailable. Keep each caption readable for two seconds during a live turn and rotate at five seconds. Never queue obsolete phases.

## Questions & Open Items

Verify the visual pacing on a streaming-capable handset before release. See the [design and copy](../design/2027-01-01-feature-chat-activity.md).
