# Interactive chat exercises

The shared web and mobile chat can display one interactive attachment at the end of an assistant message. This module owns the format, execution policy, and feedback boundary. The vocabulary and listening tools have no role in rendering it. No database migration or remote code host is required.

## Message lifecycle

1. The tutor writes a short task in ordinary Markdown, then a single final code fence with the language name `unmumble-v1`. Its body is a JSON activity or a custom HTML fragment up to 12,000 UTF-16 code units. The existing text stream and database preserve it verbatim. For JSON templates only, any follow-up paragraph outside the single fence joins the task text. Ordinary HTML and HTML code samples still use the standard Markdown policy.
2. `history.ts` indexes only complete assistant messages from the saved chat. User messages, vocabulary openings, live deltas and failed attempts cannot start an exercise. The existing list preview drops fenced code. Older clients may show source code.
3. `chat-exercise.tsx` activates a single exercise, defaulting to the newest. Built-in templates use local React state. Only custom HTML starts a worker. Restart, switching exercises, leaving the conversation, or reloading discards inputs and runtime state. A saved exercise can be reopened. An explicitly submitted answer and the tutor's reply stay in chat history.
4. `exercise.worker.ts` parses the fragment and evaluates the script in a separate QuickJS WebAssembly instance. `browser.ts` creates elements in a contained shadow tree and applies changes. Only button clicks dispatch an action. Changes to a field invalidate an outstanding answer preview.
5. The learner reviews the exact proposed text outside the generated surface and chooses whether to send it. The chat preserves any existing draft. The feedback turn carries an `exercise-v1:<source message id>:<uuid>` client message ID across retries. The server uses the saved turn, locates the task in the same owner's recent canonical history and passes untrusted data to the tutor with an empty tool set. If the task is outside that window, the submitted text must carry enough context by itself. A prefix can only reduce permissions. It supplies no authorization.

## Composing an exercise

A learner can ask for ideas, start from any of the six editable requests, describe an activity from scratch or revise the last one. Use the existing JSON controls for common interactions. Custom HTML and isolated JavaScript remain available for other behavior.

A single block can contain one template, an ordered group of fields, or a flat list of both. Each section owns its progress, paging and review. For example, combine a gap question with a separate reflection.

```json
{
  "sections": [
    {
      "template": "gap-input",
      "maxAttempts": 3,
      "items": [{
        "prompt": "She ___ at him yesterday.",
        "answer": "glared",
        "fields": [
          {"type": "reveal", "label": "Перевод", "text": "Вчера она сердито посмотрела на него."},
          {"type": "text", "when": "wrong", "text": "Обрати внимание на yesterday."},
          {"type": "text", "when": 3, "text": "Добавь d к glare."}
        ]
      }]
    },
    {
      "title": "Your turn",
      "fields": [
        {"type": "input", "label": "Write your own example."},
        {"type": "scale", "label": "Confidence", "max": 5}
      ]
    }
  ]
}
```

- A template's `fields` repeat under each item. Item-specific fields follow them. For simple disclosures use `"fields":{"Pronunciation":"/ɡleə/","Meaning":"a strong, unpleasant light"}`. Each label opens its text on demand.
- Use `text`, `reveal`, `input`, `choice` or `scale` in display order. Inputs and choices support an optional answer for local checking. Choices use 2–10 distinct options. Scales stay local. Labels allow 180 characters, text 600 and short answers 96. See [field definitions](templates/fields.ts).
- Each section has one **Check** button per page by default. It becomes available when all visible graded questions have answers. Free writing and ratings are optional. Editing an answer clears its result. Checking again grades only the changed answers and any newly visible questions. Review and send are separate actions.
- If the learner asks for immediate feedback, add `"immediateFeedback":true` to the relevant template or field group. In this mode a choice, a translation or a completed sentence gets feedback immediately. Text inputs show the result as the learner types and count a miss only when the learner leaves an incorrect answer in the field.
- `when` defaults to always. Use `wrong`, `correct`, `checked` or a positive miss count. The condition tracks the parent question for graded templates, or the preceding keyed control in a free layout. A gap's optional `maxAttempts` locks that row after the given number of misses. Retrying resets just that row.
- The review contains the visible questions and learner responses on the current page of the selected section. Changing a response closes its preview. The validator budgets for the longest possible replies and limits previews to 1,500 characters.
- Unknown metadata such as an extra top-level `answer` is discarded. Only declared fields enter the renderer. Invalid keys used for grading, malformed controls, unsupported templates and embedded programs are rejected. A format error has its own message.
- The six templates and composed example in [the catalog](templates/catalog.ts) demonstrate the contract to the model. New combinations of existing controls need no code change.

## Adding a built-in interaction

The composer menu inserts an editable request before the existing draft. A learner can also describe the exercise in chat. The model generates the content for the selected format. For example, the following is a complete template body.

```json
{"template":"gap-input","items":[{"prompt":"Let's ___ a break.","answer":"take","accept":["have"]}]}
```

1. Register a stable ID in [the shared contract](templates/contract.ts) and add a description and valid example to [the server catalog](templates/catalog.ts). The menu imports just the IDs. The validator and tutor share field limits from the contract.
2. Register an item schema that validates required data and strips unknown metadata in [the data model](templates/model.ts). Template names are checked against own keys. Invalid JSON objects and arrays fail closed. Render model values as text, never as markup, props, styles or action names.
3. Add a component in [chat-exercises](../../../app/components/chat-exercises/) and register it in [session.tsx](../../../app/components/chat-exercises/session.tsx). The session owns numbering, grading, progress, pagination and feedback previews. The three gap formats share `gap-list.tsx`. Pass edits to `row.answer(value)` and display `row.mark` when available.
4. Add `exercise.<id>` and `exercise.ask.<id>` to every locale. Update prompt provenance, template examples, unit tests and desktop and mobile browser tests.

Item counts come from the payload. Matching uses groups of at most five pairs with drag or two activations. Gap formats show up to ten rows at once. Long prompts reduce page size to keep the current page’s answer preview within 1,500 characters. A page change retains answers but clears its preview. Local checking uses the exercise key. Feedback sends only the visible preview after confirmation. The tutor evaluates that response independently.

The visible preview and saved submission keep the numbered text. For template feedback the server labels each submitted row as `question` and `learnerAnswer` so the tutor can tell the given meaning from the English response. The labels come from the preview alone. Custom activities, missing source messages and ambiguous separators keep their original text as `answer`. All fields are untrusted.

Ordinary chat history includes only the task text from past activities. History omits source, keys and old placeholder labels. When blocks have been removed, a short reminder after the current request tells the tutor to include the full block for new interactive tasks. It stays out of feedback turns and the saved conversation. The saved chat still contains the original activity for reopening and restyling.

On an ordinary turn, `read_last_exercise` lets the model request the most recent saved source for a revision. It takes no identifiers, resolves style updates within the owner's recent canonical history (up to 40 messages), counts toward the call limit and returns untrusted data once. The result stays out of persistent tool traces and the UI stream. Further tools are unavailable for that reply. The tutor emits a complete new attachment, preserving the original in chat. Feedback turns never receive this tool.

### Flashcards

Use one entry per word or phrase. The prompt and answer are required. The transcription and short English example can be omitted for simpler cards. Prefer short phrases. Each field can hold up to 180 characters. Longer phrases use a smaller heading to keep the full text readable on phones.

```json
{"template":"flashcards","items":[{"prompt":"departure","transcription":"/dɪˈpɑːtʃə/","answer":"отправление","example":"Our departure was delayed."}]}
```

Each page shows a single card. Tap, click, Space or Enter flips it. Only the current face is exposed to assistive technology. Both faces share one grid cell to avoid a height change. The host provides a 3D transition when motion is enabled. The last card has only a Previous button for navigation. Moving between cards and restarting always restore the front. Flips stay local and never submit answers, claim a score or change vocabulary progress.

### Sentence building

The tutor supplies one item per sentence. The learner sees the prompt and a shuffled bank of English words or chunks. Keep `parts` in the intended order and final punctuation in `end`. Each optional alternative must use the same chunks with identical counts after the same case, whitespace and apostrophe normalization used in grading. Use two to sixteen chunks of up to 48 characters each. Every order allows 180 characters including spaces and excluding the final punctuation.

```json
{"template":"build-sentence","items":[{"prompt":"Я ещё не закончил работу.","parts":["I","haven't","finished","work","yet"],"end":".","accept":[["I","haven't","yet","finished","work"]],"hint":"Поставь отрицание после подлежащего."}]}
```

Each sentence has its own page. The session keeps the ordering as indices, so identical words are separate pieces. Only a complete sentence produces a reviewable answer. Changing the order or removing a piece invalidates the preview. The app supplies all drag, tap and keyboard behavior.

## Appearance

The site UI kit supplies cards, buttons, chips and fields. Custom activities import the same trusted `public/ui.css` through `surface.css?inline` inside the shadow root. The host chooses the classes for controls. Generated class names stay in the CSS matcher. Light and dark themes inherit the current chat palette. By default the tutor omits custom styling.

On request a template can include an optional top-level `theme` with a six-digit hex `accent`, integer `fontSize` (14–22 px) or integer `radius` (0–28 px). Only these controls are mapped to local CSS variables. Grading, review and submission stay under host control.

For a style-only follow-up send a single object such as `{"restyle":{"accent":"#2563eb","radius":8}}` in the same versioned fence. The client resolves this against the previous saved template in this conversation. It preserves the questions, creates a separate attempt and never replays custom HTML. An empty `restyle` restores the default appearance. A missing previous template fails closed.

HTML defaults to site colors and typography even if the model repeats CSS from a prior turn. Only flex layout, display and gap are applied by default. For an explicit design request the tutor starts the fragment with `<!--custom-style-->` to opt into the safe CSS subset. This marker is a presentation hint. It grants no additional script or browser privileges. Replacement content always inherits the initial mode.

## Custom HTML authoring contract

The current model instructions live in `instructions.ts`. Static markup can use plain text and native elements such as `details`. Interactive markup needs one top-level script defining synchronous `act(id, fields)`. Give each button and field a unique ID starting with a Latin letter. Use labels for fields. Every click supplies the button ID and the current field values as strings. Checkboxes use `"true"` or `"false"`. Script variables can carry state between clicks.

| Return key | Meaning |
| --- | --- |
| `text` | Map existing element IDs to plain text. Replaces child nodes. |
| `hidden`, `disabled` | Map existing IDs to booleans. |
| `html` | Replace the whole fragment, including styles. The same allowlist applies. Additional scripts are rejected. |
| `answer` | Propose up to 1,500 characters for tutor feedback. Include the relevant question and the learner's response. |

These keys are optional. The program can return an empty object. Only use `text` for learner input. Attachments have no access to the page DOM, network, storage, navigation, native bridge, timers, module imports, other chat messages or the send action. A text response from the tutor remains available even when a client cannot load the runtime.

## Safety and maintenance

- The worker isolates scheduling. QuickJS is the script boundary. No guest values become browser code, callbacks, or guest-defined object handles in the host. A VM has a 4 MiB heap budget, a 256 KiB stack limit and a 100 ms interrupt deadline per evaluation. An independent host watchdog terminates the worker after 12 s for startup or 1 s for an action. Budgets cover the guest, not the entire browser process.
- The HTML parser runs without a browser DOM. It rejects unsupported elements, duplicate IDs, event attributes, links, media, embedded frames, and markup beyond 300 nodes or 16 levels below the fragment root. Simple CSS rules select a single tag, class or ID per selector. Only individual allowed declarations are applied. Unknown properties, functions, external references, complex selectors and positioning are discarded. The shadow tree isolates styles. It never evaluates scripts.
- A failure removes the generated surface and leaves the chat, report action and restart available. Never fall back to HTML injection or browser evaluation. Do not log guest source, exception text, field values, or answers.
- Isolation cannot guarantee a good question or truthful feedback. Generated text can still be misleading. Keep the personal-data reminder, host-owned preview and separate send action visible. Treat output as untrusted even after a student submits it. Exercise results do not update spaced repetition.
- Extend the existing protocol only for compatible changes. For breaking changes, introduce a new fence version and keep the old reader for saved messages. Update the allowlists, prompt, tests and prompt version together. Review pinned parser and VM dependencies for security fixes. Future templates should use the same path.

## Verification

Run the following from the project root with the usual dependencies installed. Use a free Playwright port or stop an unrelated preview before running the browser suite.

```sh
npm run typecheck
npm run lint
npm test
npm run test:e2e -- tests/e2e/ai-chat-exercise.spec.ts tests/e2e/ai-chat-recovery.spec.ts
(cd mobile && npm ci && npm test)
```

The exercise unit tests run the real interpreter. Worker tests use the real message route and local D1 with a simulated provider. Browser tests use a mocked signed-in session and real rendering, worker execution and feedback transport. For a live model check, ask for a short interactive English question, submit an answer, refresh, then ask for another topic. Verify that only the approved submission reaches the tutor.

## Optional English speech

Clients advertising `supportsChatAudio: true` after a local capability check get the voice
catalogue and the signed-in learner's current voice and pace in the ordinary
prompt. A single top-level `audio` slot in the final JSON block may accompany
`sections` or stand alone. It holds a bounded English passage, an ordered demo
selection or a reset prompt. The schema accepts no URL, file or write request.
The shortened history lists distinct demo IDs in display order and their pace.
Demos and reset prompts leave the previous passage available via `read_last_exercise`.
A standalone passage keeps the current exercise open. Style changes still target
the latest exercise.

The learner starts the model download, playback and preference changes. Once
the model is ready, a fresh passage generates automatically on the device.
Downloading from a passage also starts that recording when the download finishes.
Reopening chat or restyling an exercise never starts synthesis. Clips stay on the device.
