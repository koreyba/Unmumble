---
phase: design
title: AI Chat activity
description: Live, localized captions and illustrations driven by observable actions
---

# What is Unmumble doing?

Run `node scripts/preview-chat-activity.mjs` and open `outputs/chat-activity.html` to try the phrases and animations offline. Choose a language and a phase. **Другая фраза** cycles through the variants of that phase. The demo lets you choose any order. The live chat follows the current request.

## Architecture Overview

```mermaid
flowchart LR
  A[Saved turn kind] --> R[Activity reporter per attempt]
  B[Executing a shared tool] --> R
  C[SDK step, reasoning boundary or text] --> R
  D[Writing the final answer to storage] --> R
  R -->|Transient phase code| S[Existing chat stream]
  S --> T[Web or mobile chat]
  T --> U[Local phrase and animated icon]
```

The [reporter](../../../lib/ai-chat/activity/server.ts) takes application events. It has no provider, model, UI or database dependency. [Generation](../../../lib/ai-chat/generation.ts) and the [stream adapter](../../../lib/ai-chat/generation/public-stream.ts) translate the existing SDK events. The [tool runner](../../../lib/ai-chat/tools.ts) reports actual work. The model never writes the status.

## Component Breakdown

| Phase | Evidence | Motion |
| --- | --- | --- |
| `waiting` | Send, start of an ordinary step, gap after a tool or reasoning | Two coral strokes move behind a profile |
| `thinking` | Optional reasoning start, until the boundary ends or text starts | Two rays brighten beside a light bulb |
| `vocabulary` | Phrase list, phrase detail or saved examples are being read | A raised page shifts in an open book |
| `progress` | Vocabulary stats, practice history, upcoming reviews or review candidates are being read | A trend line rises inside a magnifier |
| `tool` | Another shared tool is executing | A hammer taps twice above two short marks |
| `exercise` | The first code fence opens with the exact exercise marker on its own line | A bubble rises above a ripple in a flask |
| `checking` | The saved user turn submits an exercise answer | A check mark extends across the corner of a page |
| `writing` | Nonblank reply text or prose after an exercise | A pencil moves above a coral underline |
| `finishing` | The final validated answer enters the save operation | A small glint pulses beside a four-point star |

Use a 24-unit grid, a 1.5-unit rounded stroke, the interface ink color and one coral accent. The chat renders each SVG at 26 pixels. Keep the outline legible throughout the loop and the full drawing visible with reduced motion. “Scratching my head…” always uses the profile, including when it appears during `thinking`. The phase stays the same.

## Copy and timing

Use the interface language. The learner may be studying English with a Ukrainian interface. The activity text stays outside the selectable English reply.

| English | Русский | Українська |
| --- | --- | --- |
| Pondering… | Размышляю… | Міркую… |
| Scratching my head… | Чешу затылок… | Чухаю потилицю… |
| Catching a thought by the tail… | Ловлю мысль за хвост… | Ловлю думку за хвіст… |
| Connecting the dots… | Соображаю… | Зводжу все докупи… |
| Digging through your vocabulary… | Копаюсь в твоём словаре… | Нишпорю у твоєму словнику… |
| Investigating your progress… | Изучаю твои успехи… | Досліджую твої успіхи… |
| Hammering away… | Стучу молотком… | Гупаю молотком… |
| Brewing an exercise… | Колдую над упражнением… | Чаклую над вправою… |
| Mixing up some practice… | Замешиваю задание… | Замішую завдання… |
| Adding a pinch of magic… | Добавляю щепотку магии… | Додаю дрібку магії… |
| Inspecting your masterpiece… | Проверяю твой шедевр… | Перевіряю твій шедевр… |
| Putting thoughts into words… | Облекаю мысли в слова… | Втілюю думки у слова… |
| Adding the finishing touches… | Последние штрихи… | Останні штрихи… |

The [copy registry](../../../lib/ai-chat/activity/copy.ts) also gives ordinary waiting four variants, including a head scratch. Each turn starts at a stable offset. Only captions with alternatives rotate, every five seconds while the page is visible. A new phase takes effect immediately. Fast steps can pass before a frame is painted. Never hold a finished reply for an animation.

## Design Decisions

- A typical plain reply goes through `waiting → writing → finishing`. A tool can interrupt prose. After it returns, wait for the next observed action. An exercise can follow an already visible introduction.
- A request to create a quiz is insufficient evidence. Detect the [exercise marker](../../../lib/ai-chat/exercise/protocol.ts) across text chunks. Keep the existing rules for withholding source, saving, validating and running exercises.
- A tool request can fail validation, hit the budget, wait in a queue or reuse a recorded result. Report execution only inside the queued runner. While it runs the tool takes precedence. Retrieving the previous exercise from memory has no separate visible phase.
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
