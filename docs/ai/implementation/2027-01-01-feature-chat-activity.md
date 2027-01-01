---
phase: implementation
title: Extending AI Chat activity
description: Adding tool mappings, new phases, translations and stream adapters
---

# Extending AI Chat activity

## Development Setup

Run `npm ci`, then `node scripts/preview-chat-activity.mjs`. Open the generated `outputs/chat-activity.html` locally. Regenerate it after changing copy or drawings.

## Code Structure

[Public codes](../../../lib/ai-chat/activity/contract.ts) · [Event handling](../../../lib/ai-chat/activity/server.ts) · [Phrase sets](../../../lib/ai-chat/activity/copy.ts) · [React](../../../app/components/ai-chat/activity.tsx) · [SVG](../../../app/components/ai-chat/activity-icon.tsx) · [CSS](../../../app/styles/chat-activity.css)

## Implementation Notes

| Change | Edit |
| --- | --- |
| New tool | Short and unclassified work keeps the base profile. Opt in potentially sustained work in `toolActivity` at execution time. Emit only the public code. |
| Another joke | Add the key to all [catalogs](../../../locales) and append it to the phase array. Keep at least one entry. Keep the descriptive label in `activityLabels` independent of jokes. The sampler and rotation tests use the array length. |
| New phase | Add a public code and an observable start and end in the reporter. Supply a label set, drawing, motion and a [preview option](../../../scripts/preview-chat-activity.mjs). Both UI registries require every code at compile time. |
| New model using the same SDK | Reuse the reporter. Run the existing cases with and without optional events. Model selection belongs to the runtime. |
| Different streaming API | Adapt its step, text and optional reasoning boundaries to the reporter. Keep execution hooks inside the application runner. Preserve the existing public protocol. |

## Integration Points

[Service](../../../lib/ai-chat/service.ts) creates one reporter for a live attempt. [Public stream](../../../lib/ai-chat/generation/public-stream.ts) attaches it after the assistant start part and disconnects it on every terminal path. [Conversation](../../../app/components/ai-chat-conversation.tsx) binds the cue to the current user message ID, even when the SDK publishes its status before the message list. The [mobile refresh handler](../../../mobile/src/pull-to-refresh.js) checks the conversation’s busy attribute independently of the visible status. The [mobile transport](../../../mobile/src/transport.js) already forwards SSE lines.

[Chat copy](../../../app/components/ai-chat/native-copy.ts) uses the current native language for activity and `exercise.ask.*` only. Fetch the regional catalog from the registered list alongside chat detail when needed. The picker waits for the localized prompt before insertion and applies the size limit to that prompt plus the original draft. Buttons remain in the interface language.

## Error Handling

If the event is unknown, keep the current activity. If the stream disconnects, rely on existing turn recovery. Never retry a tool or a message to restore an indicator.

## Performance Considerations

The [rotation](../../../lib/ai-chat/activity/rotation.ts) lives in the open conversation. Each phase copies its phrase IDs once on first use. Incremental Fisher–Yates picks a random entry from the unused prefix and swaps it to the end of that prefix in O(1). The next cycle initially excludes the last choice in slot zero. No array shifts, retries or full reshuffles are needed. Space is linear in the number of IDs across visited phases, independent of message count.

Reading a caption never consumes it. A committed indicator advances only its own queue. The active indicator uses at most one timeout. `captionDelay` computes the remaining time from the displayed caption, with a two-second minimum for changes and a five-second rotation for continuing actions. The timer reads the latest action without storing an event list. Hidden tabs pause the clock. Reduced motion keeps real transitions and disables rotation. No polling, persistent storage or model calls are involved.

The exercise detector retains a bounded suffix. Keep the tool hook inside the serial queue. If tools become parallel, track active executions per attempt before changing the queue.

## Security Notes

Keep all emitted values in the public enumeration. Derive categories from trusted execution hooks. Never populate a label from the model, tool output or message text.
