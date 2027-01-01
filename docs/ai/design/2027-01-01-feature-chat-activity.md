---
phase: design
title: AI Chat activity
description: Live, localized captions and illustrations driven by observable actions
---

# What is Unmumble doing?

Run `node scripts/preview-chat-activity.mjs` and open `outputs/chat-activity.html` to try the phrases and animations offline. Choose a language and a phase. The numbered button cycles through that phase's phrases. The demo lets you choose any order. The live chat follows the current request.

## Architecture Overview

```mermaid
flowchart LR
  A[Saved turn kind] --> R[Activity reporter per attempt]
  B[Executing a shared tool] --> R
  C[SDK step, reasoning boundary or text] --> R
  R -->|Transient phase code| S[Existing chat stream]
  S --> T[Web or mobile chat]
  T --> U[Local phrase and animated icon]
```

The [reporter](../../../lib/ai-chat/activity/server.ts) takes application events. It has no provider, model, UI or database dependency. [Generation](../../../lib/ai-chat/generation.ts) and the [stream adapter](../../../lib/ai-chat/generation/public-stream.ts) translate the existing SDK events. The [tool runner](../../../lib/ai-chat/tools.ts) reports actual work. The model never writes the status.

## Visible actions

The profile is the default from Send until the reply ends. A recognized action temporarily takes its place. A series of quick tool calls keeps the same profile, animation and phrase rotation. Choose exceptions by the kind of operation and its potential to take a second or two. There is no stopwatch, minimum display time or latency guarantee.

| Phase | Evidence | Motion |
| --- | --- | --- |
| `waiting` | Send, gaps, unclassified work, ordinary tool calls and a stream with no activity events | Two coral strokes move behind a profile |
| `thinking` | Optional reasoning start, until the boundary ends or text starts | Two rays brighten beside a light bulb |
| `tool` | The runner starts an import with missing translations or more than one batch of valid phrases | A hammer taps twice above two short marks |
| `exercise` | The first code fence opens with the exact exercise marker on its own line | A bubble rises above a ripple in a flask |
| `checking` | The saved turn is an exercise submission awaiting feedback. This is the request type, with no separate grading signal. | A check mark extends across the corner of a page |
| `writing` | Nonblank reply text or prose after an exercise | A pencil moves above a coral underline |

Use a 24-unit grid, a 1.5-unit rounded stroke, the interface ink color and one coral accent. The chat renders each SVG at 26 pixels. Keep the outline legible throughout the loop and the full drawing visible with reduced motion. “Scratching my head…” always uses the profile, including when it appears during `thinking`. The phase stays the same.

## Copy and timing

Use the interface language. The learner may be studying English with a Ukrainian interface. The activity text stays outside the selectable English reply.

| Phase | English | Русский | Українська |
| --- | --- | --- | --- |
| `waiting` | Preparing a response… | Готовим ответ… | Готуємо відповідь… |
| `waiting` | Scratching my head… | Чешу затылок… | Чухаю потилицю… |
| `waiting` | Warming up my neurons… | Разминаю извилины… | Розминаю звивини… |
| `waiting` | Getting the gears turning… | Запускаю шестерёнки… | Запускаю шестерні… |
| `waiting` | Working for the good of humanity… | Работаю на благо человечества… | Працюю на благо людства… |
| `thinking` | Pondering… | Размышляю… | Міркую… |
| `thinking` | Scratching my head… | Чешу затылок… | Чухаю потилицю… |
| `thinking` | Catching a thought by the tail… | Ловлю мысль за хвост… | Ловлю думку за хвіст… |
| `thinking` | Connecting the dots… | Соображаю… | Зводжу все докупи… |
| `tool` | Hammering away… | Стучу молотком… | Гупаю молотком… |
| `exercise` | Brewing an exercise… | Колдую над упражнением… | Чаклую над вправою… |
| `exercise` | Mixing up some practice… | Замешиваю задание… | Замішую завдання… |
| `exercise` | Adding a pinch of magic… | Добавляю щепотку магии… | Додаю дрібку магії… |
| `checking` | Inspecting your masterpiece… | Проверяю твой шедевр… | Перевіряю твій шедевр… |
| `writing` | Putting thoughts into words… | Облекаю мысли в слова… | Втілюю думки у слова… |

Each action has one or more entries in the [copy registry](../../../lib/ai-chat/activity/copy.ts). The random turn UUID chooses a stable starting phrase. A single phrase stays put. Alternatives rotate in order every five seconds while the page is visible. The first entry supplies the stable accessible label. A new phase takes effect immediately. Never hold a finished reply for an animation.

## What stays on the base animation

- Short reads of cards, examples, the catalog, statistics, review candidates, schedules, history and the previous exercise.
- Ordinary saves, updates, moves, removals, practice logging and building a listening link. New tools default to the profile too.
- An [import](../../../lib/agent-tools/import.ts) with up to ten valid, already translated rows. Missing translations can involve an external request. More than ten rows require multiple saves. The hammer signifies import work, with no claim that translation occurred or that a write succeeded.
- The final database write has no separate cue. The current reply remains visible until completion. The book, magnifier and sparkle are retained as unused drawings with localized copy.

For example, listing cards, reading stats, importing 11 cards, reading examples and responding gives `waiting → tool → waiting → writing`. Only the import interrupts the profile before the response begins.

## Design Decisions

- A typical plain reply goes through `waiting → writing`. A tool can interrupt prose. After it returns, wait for the next observed action. An exercise can follow an already visible introduction.
- A request to create a quiz is insufficient evidence. Detect the [exercise marker](../../../lib/ai-chat/exercise/protocol.ts) across text chunks. Keep the existing rules for withholding source, saving, validating and running exercises.
- A tool request can fail validation, hit the budget, wait in a queue or reuse a recorded result. Classify work inside the queued runner. Only an eligible import takes precedence. Keep inputs on the server.
- A model without reasoning events stays in preparation until another event arrives. A model without tools can still produce text and exercises. The existing model allowlist and tool capability requirements remain in effect.

## Data Models and API

A live message POST uses the existing SSE connection. Each change adds one transient AI SDK data part with the [public code](../../../lib/ai-chat/activity/contract.ts) as its only payload.

```json
{"type":"data-activity","data":"exercise","transient":true}
```

The client ignores unknown codes. Activities have no message ID, durable history, prompt entry or replay. The connection scopes each event to its current attempt. The [transport](../../../app/components/ai-chat/use-turn-transport.ts) clears local state on finish and error. Cancellation suppresses the cue immediately. A reopened pending chat shows the existing waiting UI until canonical recovery.

## Non-Functional Requirements

The transient part carries no reasoning content, tool identifiers, inputs, outputs, provider fields or exercise source. Consecutive identical codes are suppressed. A disconnected listener cannot fail a tool. No extra inference, polling, writes or asset requests are needed.

The caption stays under the latest reply. The existing live region announces a single stable label per phase. Rotating variants are decorative. Reduced motion stops both illustration loops and automatic caption rotation. See the [extension guide](../implementation/2027-01-01-feature-chat-activity.md) and [checks](../testing/2027-01-01-feature-chat-activity.md).
