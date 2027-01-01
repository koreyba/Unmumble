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
| Another joke | Add the key to all [catalogs](../../../locales) and append it to the phase array. Keep at least one entry. The first entry is the accessible label. The sampler and rotation tests use the array length. |
| New phase | Add a public code and an observable start and end in the reporter. Supply a label set, drawing, motion and a [preview option](../../../scripts/preview-chat-activity.mjs). Both UI registries require every code at compile time. |
| New model using the same SDK | Reuse the reporter. Run the existing cases with and without optional events. Model selection belongs to the runtime. |
| Different streaming API | Adapt its step, text and optional reasoning boundaries to the reporter. Keep execution hooks inside the application runner. Preserve the existing public protocol. |

## Integration Points

[Service](../../../lib/ai-chat/service.ts) creates one reporter for a live attempt. [Public stream](../../../lib/ai-chat/generation/public-stream.ts) attaches it after the assistant start part and disconnects it on every terminal path. [Conversation](../../../app/components/ai-chat-conversation.tsx) places the cue under the active message. The [mobile transport](../../../mobile/src/transport.js) already forwards SSE lines.

## Error Handling

If the event is unknown, keep the current activity. If the stream disconnects, rely on existing turn recovery. Never retry a tool or a message to restore an indicator.

## Performance Considerations

Only the active indicator owns a timer. The exercise detector retains a bounded suffix. Keep the tool hook inside the serial queue. If tools become parallel, track active executions per attempt before changing the queue.

## Security Notes

Keep all emitted values in the public enumeration. Derive categories from trusted execution hooks. Never populate a label from the model, tool output or message text.
