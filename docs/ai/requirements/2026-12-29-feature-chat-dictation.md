---
phase: requirements
title: AI Chat dictation — requirements
description: Optional microphone input with editable transcripts and server-selected speech recognition
---

# AI Chat dictation

> Historical design for the hosted Whisper provider. See the [current TinyASR flow](../../../README.md#ai-chat-dictation) and [deployment guide](../deployment/2026-12-29-feature-chat-dictation.md) for on-device dictation.

## Problem Statement

Learners switch languages while asking a question. They need a way to dictate a short message, correct it and decide when to send it.

## Goals & Objectives

Offer optional voice input in both AI Chat editors on web and supported mobile builds. Start with Cloudflare Workers AI. Keep provider choice on the server.

## User Stories & Use Cases

- A learner writes an introduction and dictates an English example. Append the transcript, keeping the introduction intact.
- A learner changes their mind. Cancel during recording to discard the clip locally. Cancel later to discard the result.
- A learner declines microphone access or hits a limit. Keep the existing draft editable.

## Success Criteria

One finished clip creates at most one inference request and zero chat messages. The user can edit the result and send it normally. Hiding the page, switching chats or replacing the draft prevents stale results. A missing binding or unsupported device leaves typing available.

## Constraints & Assumptions

A clip lasts up to 30 seconds. Text and audio have separate lifecycles. Use automatic language detection. Mixed-language quality depends on the utterance. Three-language speech was unreliable in initial manual trials.

## Questions & Open Items

Evaluate Soniox separately if mixed-language accuracy becomes inadequate. This release has no secondary provider or automatic failover.
