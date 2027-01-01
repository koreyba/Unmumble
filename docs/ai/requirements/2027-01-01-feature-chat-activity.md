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

- A learner sees the assistant search saved phrases, return to preparation and start writing. Any step may be absent.
- A learner sees a flask while a new exercise takes shape and a check mark when submitting an answer.
- A learner who prefers reduced motion gets the same information with static illustrations.

## Success Criteria

Only observed actions move the indicator to another phase. Long waits can vary the wording. A plain answer works without tools or reasoning signals. Stop, failure and completion clear the activity. Reopening the chat shows only saved messages.

## Constraints & Assumptions

Keep the existing chat API, canonical recovery and native bridge. Avoid progress percentages, predictions and extra model calls. Use the interface language across web and mobile.

## Questions & Open Items

Verify the visual pacing on a streaming-capable handset before release. See the [design and copy](../design/2027-01-01-feature-chat-activity.md).
