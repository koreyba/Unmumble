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

The profile is the default from Send until the reply ends. A recognized action temporarily takes its place. A series of quick tool calls keeps the same profile, animation and phrase rotation. Choose exceptions by the kind of operation and its potential to take a second or two. The server reports changes as they happen. Only the client paces the captions.

| Phase | Evidence | Motion |
| --- | --- | --- |
| `waiting` | Send, gaps, unclassified work, ordinary tool calls and a stream with no activity events | The head tilts as two coral strokes scratch behind it |
| `thinking` | Optional reasoning start, until the boundary ends or text starts | The bulb lifts as two rays extend |
| `tool` | The runner starts an import with missing translations or more than one batch of valid phrases | A hammer taps twice above two short marks |
| `exercise` | The first code fence opens with the exact exercise marker on its own line | A bubble rises through the neck while the liquid rocks |
| `checking` | The saved turn is an exercise submission awaiting feedback. This is the request type, with no separate grading signal. | A check is drawn as the page lifts and settles |
| `writing` | Nonblank reply text or prose after an exercise | The pencil traces a coral underline and lifts |

Use a 24-unit grid, a 1.5-unit rounded stroke, the interface ink color and a 1.7-unit coral accent. The chat renders each SVG at 28 pixels. All six gestures loop in 1.8 seconds so each one fits inside the two-second minimum. Keep the outline legible throughout the loop and the full drawing visible with reduced motion. “Scratching my head…” always uses the profile, including when it appears during `thinking`. The phase stays the same.

## Copy and timing

Use the account’s current native language for activity captions, accessible descriptions and editable exercise requests. Keep controls and picker labels in the interface language. Preserve the learner’s draft verbatim. Existing conversations keep their original explanation language. The caption stays outside the selectable English reply. The [103 approved lines](#approved-copy) are grouped by their actual action in the [copy registry](../../../lib/ai-chat/activity/copy.ts). Other released languages use the same IDs in their own catalogs.

Each open conversation has six independent shuffled lists. Only a caption that reaches the screen consumes an entry. Before the native catalog is ready or when starting in the background, defer the first draw until the current action can be displayed. Returning to a phase takes the next unused line, including on the next turn. Exhausting a list reshuffles it without repeating the last line at the boundary. Opening another chat or reloading starts fresh. Nothing is written to storage.

Keep each displayed caption and its icon together for at least two visible seconds during a live turn. Only the latest activity matters. If several changes arrive in that window, show the current one at the deadline. Returning to the displayed action cancels a pending change without restarting the clock. After the minimum, a new activity appears immediately.

A continuing phase advances every five visible seconds. Each new caption has its own two-second minimum. A single option stays put. Reduced motion stops automatic rotation. After a successful reply, keep the visible caption and its animated icon for two more seconds. Discard pending changes and stop rotating. The reply, ready status and composer are available immediately. Stop, failure or a new turn clears the old indicator at once.

For example, the hammer appears at 0 s, followed by signals for waiting at 0.3 s, writing at 1.1 s and an exercise at 1.7 s. At 2 s the flask replaces the hammer. If exercise generation continues, the next exercise caption appears at 7 s.

## What stays on the base animation

- Short reads of cards, examples, the catalog, statistics, review candidates, schedules, history and the previous exercise.
- Ordinary saves, updates, moves, removals, practice logging and building a listening link. New tools default to the profile too.
- An [import](../../../lib/agent-tools/import.ts) with up to ten valid, already translated rows. Missing translations can involve an external request. More than ten rows require multiple saves. The hammer signifies import work, with no claim that translation occurred or that a write succeeded.
- The final database write has no separate cue. The current reply remains visible until completion. The book, magnifier and sparkle are retained as unused drawings with localized copy.

For example, listing cards, reading stats, importing 11 cards, reading examples and responding gives `waiting → tool → waiting → writing`. The UI may skip brief phases in that stream.

## Design Decisions

- A typical plain reply goes through `waiting → writing`. A tool can interrupt prose. After it returns, wait for the next observed action. An exercise can follow an already visible introduction.
- A request to create a quiz is insufficient evidence. Detect the [exercise marker](../../../lib/ai-chat/exercise/protocol.ts) across text chunks. Keep the existing rules for withholding source, saving, validating and running exercises.
- A tool request can fail validation, hit the budget, wait in a queue or reuse a recorded result. Classify work inside the queued runner. Only an eligible import takes precedence. Keep inputs on the server.
- A model without reasoning events stays in preparation until another event arrives. A model without tools can still produce text and exercises. The existing model allowlist and tool capability requirements remain in effect.

## Data Models and API

The existing chat list GET returns the account’s current `nativeLanguage` independently of dictation. The [chat copy hook](../../../app/components/ai-chat/native-copy.ts) resolves regional tags against the shipped catalogs. It reuses the active interface catalog or bundled English. Other supported languages need at most one static catalog load for the current preference while the workspace stays open. Mobile bundles these files. Unsupported languages, unavailable catalogs and missing keys fall back to the interface.

A live message POST uses the existing SSE connection. The server signals changes in transient AI SDK data parts with the [public code](../../../lib/ai-chat/activity/contract.ts) as its only payload.

```json
{"type":"data-activity","data":"exercise","transient":true}
```

When the consumer is slow, keep only the latest pending hint. Response chunks stay ordered and complete. The client ignores unknown codes. Activities have no message ID, durable history, prompt entry or replay. The connection scopes each event to its current attempt. The [transport](../../../app/components/ai-chat/use-turn-transport.ts) clears local state on finish and error. Cancellation suppresses the cue immediately. A reopened pending chat shows the existing waiting UI until canonical recovery.

## Non-Functional Requirements

The transient part carries no reasoning content, tool identifiers, inputs, outputs, provider fields or exercise source. Consecutive identical codes are suppressed. A disconnected listener cannot fail a tool. Cycling through captions requires no inference, polling, storage writes or network requests.

The caption stays under the latest reply. The existing live region announces a single stable label per phase. Rotating variants are decorative. Reduced motion stops both illustration loops and automatic caption rotation. See the [extension guide](../implementation/2027-01-01-feature-chat-activity.md) and [checks](../testing/2027-01-01-feature-chat-activity.md).

## Approved copy

| № | Action | Українська | Русский | English |
| --- | --- | --- | --- | --- |
| 1 | `waiting` | Працюю на благо людства… | Работаю на благо человечества… | Working for the good of humanity… |
| 2 | `waiting` | Ой, щось буде… | Ой, что сейчас будет… | Oh, this is gonna be good… |
| 3 | `waiting` | Як заваримо кашу! | Сейчас такую кашу заварим! | Let’s stir up some trouble! |
| 4 | `waiting` | Роблю серйозне обличчя… | Делаю серьёзное лицо… | Putting on my serious face… |
| 5 | `waiting` | Так, без паніки. Це я собі… | Так, без паники. Это я себе… | Don’t panic. That was for me… |
| 6 | `waiting` | Усе під контролем. Майже… | Всё под контролем. Почти… | Everything’s under control. Mostly… |
| 7 | `waiting` | Тримай мій чай! | Подержи мой чай! | Hold my tea! |
| 8 | `waiting` | Закочую віртуальні рукави… | Засучиваю виртуальные рукава… | Rolling up my virtual sleeves… |
| 9 | `waiting` | Вмикаю режим генія… | Включаю режим гения… | Activating genius mode… |
| 10 | `waiting` | Так, коте, злізь із клавіатури… | Так, кот, слезь с клавиатуры… | Okay, kitty. Off the keyboard… |
| 11 | `waiting` | Зараз буде фокус! | А сейчас будет фокус! | And now, for my next trick! |
| 12 | `waiting` | Десь тут була моя геніальність… | Где-то тут была моя гениальность… | I left my genius around here somewhere… |
| 13 | `waiting` | Скасовую обідню перерву… | Отменяю обеденный перерыв… | There goes my lunch break… |
| 14 | `waiting` | Ще трохи — і я собою пишатимусь! | Ещё чуть-чуть — и я буду собой гордиться! | I’m this close to being proud of myself! |
| 15 | `waiting` | Рятую світ по одному запиту… | Спасаю мир. Запрос за запросом… | Saving the world, one prompt at a time… |
| 16 | `thinking` | Чухаю потилицю… | Чешу затылок… | Scratching my head… |
| 17 | `thinking` | Ловлю думку за хвіст… | Ловлю мысль за хвост… | Catching a thought by the tail… |
| 18 | `thinking` | Підкуповую музу печивом… | Подкупаю музу печеньками… | Bribing my muse with cookies… |
| 19 | `thinking` | Зважую всі «за» і одне «ой»… | Взвешиваю все «за» и одно «ой»… | Weighing all the pros and one “uh-oh”… |
| 20 | `thinking` | Насуплю брови. Так краще думається… | Нахмурю брови. Так лучше думается… | Furrowing my brow. Helps me think… |
| 21 | `thinking` | Пірнаю в роздуми. Бульк! | Ныряю в раздумья. Бульк! | Diving deep into thought. Bloop! |
| 22 | `thinking` | Ліва півкуля просить слова… | Левое полушарие просит слова… | My left brain would like a word… |
| 23 | `thinking` | Торгуюся зі здоровим глуздом… | Торгуюсь со здравым смыслом… | Haggling with common sense… |
| 24 | `thinking` | Позичаю у сови трохи мудрості… | Беру у совы немного мудрости взаймы… | Borrowing a little wisdom from an owl… |
| 25 | `thinking` | Думаю аж до хрускоту… | Думаю, аж извилины хрустят… | Thinking so hard my brain’s creaking… |
| 26 | `thinking` | Так-так-так… Ні-ні-ні… | Так-так-так… Нет-нет-нет… | Yes, yes, yes… No, no, no… |
| 27 | `thinking` | Десь тут промайнула геніальна думка… | Где-то тут мелькнула гениальная мысль… | A brilliant idea just zipped past… |
| 28 | `thinking` | Скликаю консиліум нейронів… | Созываю консилиум нейронов… | Calling an emergency meeting of my neurons… |
| 29 | `thinking` | Занурююся в роздуми. Дна не видно… | Погружаюсь в раздумья. Дна не видно… | Deep in thought. Still can’t see the bottom… |
| 30 | `thinking` | Перевіряю, чи логіка вдома… | Проверяю, дома ли логика… | Knock, knock. Is logic home? |
| 31 | `thinking` | О, здається, щось накльовується! | О, кажется, что-то наклёвывается! | Ooh, I think I’ve got a bite! |
| 32 | `tool` | Гупаю молотком… | Стучу молотком… | Hammering away… |
| 33 | `tool` | Викликаю посіпак… | Вызываю миньонов… | Summoning the minions… |
| 34 | `tool` | Так, хто взяв мою викрутку? | Так, кто взял мою отвёртку? | Okay, who took my screwdriver? |
| 35 | `tool` | Підкручую гайки. Ніжно… | Подкручиваю гайки. Нежно… | Tightening the bolts. Gently… |
| 36 | `tool` | Кую слова, поки гарячі… | Кую слова, пока горячие… | Forging words while they’re hot… |
| 37 | `tool` | Надягаю каску про всяк випадок… | Надеваю каску. На всякий случай… | Hard hat on. Just in case… |
| 38 | `tool` | Змащую механізм кавою… | Смазываю механизм кофе… | Oiling the gears with coffee… |
| 39 | `tool` | Скотч є. Можна починати! | Скотч есть. Можно начинать! | Got the duct tape. Let’s do this! |
| 40 | `tool` | Обережно, летять іскри! | Осторожно, искры летят! | Watch out for flying sparks! |
| 41 | `tool` | Шукаю кнопку «Зробити красиво»… | Ищу кнопку «Сделать красиво»… | Looking for the “Make it pretty” button… |
| 42 | `tool` | Паяльник гріється. Я теж… | Паяльник греется. Я тоже… | The soldering iron’s warming up. So am I… |
| 43 | `tool` | Так, де мій ключ на тринадцять? | Так, где мой ключ на тринадцать? | Now where’s my 10 mm socket? |
| 44 | `tool` | Прикручую слова до словника… | Прикручиваю слова к словарю… | Bolting words onto your dictionary… |
| 45 | `tool` | Розкладаю слова по шухлядках… | Раскладываю слова по полочкам… | Tucking words into little drawers… |
| 46 | `tool` | Викликаю бригаду фахівців… | Вызываю бригаду специалистов… | Calling in the pros… |
| 47 | `tool` | Відкриваю таємну скриньку з інструментами… | Открываю секретный ящик с инструментами… | Cracking open the secret toolbox… |
| 48 | `tool` | Зараз буде трохи шумно… | Сейчас будет немного шумно… | It’s about to get a little loud… |
| 49 | `tool` | Інструкція? Яка ще інструкція? | Инструкция? Какая ещё инструкция? | Instructions? What instructions? |
| 50 | `tool` | Тримай ліхтарик, будь ласка… | Подержи фонарик, пожалуйста… | Hold the flashlight for me, would you? |
| 51 | `exercise` | Чаклую над вправою… | Колдую над упражнением… | Conjuring up an exercise… |
| 52 | `exercise` | Займаюся алхімією… | Занимаюсь алхимией… | Dabbling in alchemy… |
| 53 | `exercise` | Змішую завдання… | Смешиваю задания… | Mixing up a batch of questions… |
| 54 | `exercise` | Додаю дрібку магії… | Добавляю щепотку магии… | Adding a pinch of magic… |
| 55 | `exercise` | Мариную дієслова… | Мариную глаголы… | Marinating the verbs… |
| 56 | `exercise` | Додаю складнощів за смаком… | Добавляю сложностей по вкусу… | Adding difficulty to taste… |
| 57 | `exercise` | Трохи підступу… Ой, забагато! | Щепотка коварства… Ой, перебор! | A dash of mischief… Oops, too much! |
| 58 | `exercise` | Приручаю неправильні дієслова… | Приручаю неправильные глаголы… | Taming the irregular verbs… |
| 59 | `exercise` | Ой, щось зашипіло… | Ой, что-то зашипело… | Uh-oh. Something’s hissing… |
| 60 | `exercise` | Не заглядай у казан! | Не заглядывай в котёл! | No peeking in the cauldron! |
| 61 | `exercise` | Готую контрольну. Жартую! | Готовлю контрольную. Шучу! | Pop quiz! Just kidding! |
| 62 | `exercise` | Замовляю натхнення з доставкою… | Заказываю вдохновение с доставкой… | Ordering inspiration for delivery… |
| 63 | `exercise` | Помішую за годинниковою стрілкою… | Помешиваю по часовой стрелке… | Stirring clockwise… |
| 64 | `exercise` | Вправа вже в духовці… | Упражнение уже в духовке… | The exercise is in the oven… |
| 65 | `exercise` | Так, дракона з останнього завдання прибираю… | Так, дракона из последнего задания убираю… | Okay, no dragon in the last question… |
| 66 | `exercise` | Викликаю дух учителя англійської… | Вызываю дух учителя английского… | Summoning the spirit of my English teacher… |
| 67 | `exercise` | Перевіряю, чи не пригоріло… | Проверяю, не пригорело ли… | Checking for burnt edges… |
| 68 | `exercise` | Рецепт секретний. Навіть для мене… | Рецепт секретный. Даже для меня… | The recipe’s a secret. Even to me… |
| 69 | `checking` | Перевіряю твій шедевр… | Проверяю твой шедевр… | Inspecting your masterpiece… |
| 70 | `checking` | Протираю окуляри… | Протираю очки… | Polishing my glasses… |
| 71 | `checking` | Так, де моя червона ручка? | Так, где моя красная ручка? | Now, where’s my red pen? |
| 72 | `checking` | Вмикаю режим детектива… | Включаю режим детектива… | Switching to detective mode… |
| 73 | `checking` | Допитую кожне слово окремо… | Допрашиваю каждое слово по отдельности… | Interrogating each word separately… |
| 74 | `checking` | Звіряю показання дієслів… | Сверяю показания глаголов… | Checking if the verbs’ stories match… |
| 75 | `checking` | Журі радиться. Журі — це я… | Жюри совещается. Жюри — это я… | The jury’s deliberating. I’m the jury… |
| 76 | `checking` | Зазирну в шпаргалку. Мені можна! | Загляну в шпаргалку. Мне можно! | Just checking my cheat sheet. I’m allowed! |
| 77 | `checking` | Одна кома просить адвоката… | Одна запятая требует адвоката… | One of the commas wants a lawyer… |
| 78 | `checking` | Дивлюся одним оком. Тепер другим… | Смотрю одним глазом. Теперь другим… | Checking with one eye. Now the other… |
| 79 | `checking` | Перечитую з розумним виглядом… | Перечитываю с умным видом… | Reading it again, trying to look clever… |
| 80 | `checking` | Дістаю лупу… | Достаю лупу… | Out comes the magnifying glass… |
| 81 | `checking` | Скликаю незалежну комісію… | Созываю независимую комиссию… | Convening an independent panel… |
| 82 | `checking` | Про всяк випадок перевіряю й себе… | На всякий случай проверяю и себя… | Double-checking myself too. Just in case… |
| 83 | `checking` | Гортаю підручник під партою… | Листаю учебник под партой… | Flipping through the textbook under my desk… |
| 84 | `checking` | Полірую печатку «Перевірено»… | Начищаю штамп «Проверено»… | Polishing my stamp of approval… |
| 85 | `checking` | Ваша честь, я ще читаю! | Ваша честь, я ещё читаю! | Your Honor, I’m still reading! |
| 86 | `writing` | Втілюю думки у слова… | Облекаю мысли в слова… | Putting thoughts into words… |
| 87 | `writing` | Пишу найкращим почерком… | Пишу своим лучшим почерком… | Using my very best handwriting… |
| 88 | `writing` | Вмочую перо в пікселі… | Обмакиваю перо в пиксели… | Dipping my quill in pixels… |
| 89 | `writing` | Перекладаю з роботячої на людську… | Перевожу с роботского на человеческий… | Translating from Robot to Human… |
| 90 | `writing` | Пишу, аж клавіші димлять… | Печатаю, аж клавиши дымятся… | Typing so fast the keys are smoking… |
| 91 | `writing` | ПИШУ… Ой, Caps Lock! | ПИШУ… Ой, Caps Lock! | TYPING… Oops, Caps Lock! |
| 92 | `writing` | Умовляю слова стати в речення… | Уговариваю слова сложиться в предложение… | Coaxing the words into a sentence… |
| 93 | `writing` | Вичавлюю воду з тексту… | Выжимаю воду из текста… | Squeezing the fluff out of my answer… |
| 94 | `writing` | Так, як би це сказати по-людськи? | Так, как бы это сказать по-человечески? | Now, how would a human say this? |
| 95 | `writing` | Слово за слово — і вже роман… | Слово за слово — и уже роман… | One word leads to another, and suddenly it’s a novel… |
| 96 | `writing` | Внутрішній поет, сядь. Ми прозою! | Внутренний поэт, сядь. Мы прозой! | Sit down, inner poet. We’re doing prose! |
| 97 | `writing` | Розставляю коми. Одна втекла… | Расставляю запятые. Одна сбежала… | Putting commas in place. One got away… |
| 98 | `writing` | Хтоз’ївпробіли? | Ктосъелпробелы? | Whoateallthespaces? |
| 99 | `writing` | Пишу дрібніше, щоб усе влізло… | Пишу помельче, чтобы всё влезло… | Writing smaller so it all fits… |
| 100 | `writing` | Жонглюю словами… | Жонглирую словами… | Juggling words… |
| 101 | `writing` | Скорочую передмову до передмови… | Сокращаю предисловие к предисловию… | Trimming the intro to the intro… |
| 102 | `writing` | Причісую текст перед виходом… | Причёсываю текст перед выходом… | Combing my draft’s hair before it goes out… |
| 103 | `writing` | Так, пафос викреслюємо… | Так, пафос вычёркиваем… | Okay, let’s dial down the drama… |
