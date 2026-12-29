---
phase: requirements
title: AI Vocabulary Practice Chat
description: Chat-only contextual practice with the account-scoped tools shared with MCP
---

# AI Vocabulary Practice Chat

## Problem

Words become usable through repeated context, not an isolated card. Unmumble already
provides real video contexts and a persistent vocabulary, while a general AI chat
can generate and explain new contexts but does not know that vocabulary. The feature
connects the two in one focused, learner-led conversation.

## Product Boundary

The current delivery is deliberately chat-focused. The signed-in learner sees a
separate chat list and conversation pane, `New Chat`, messages, composer,
send/retry, and essential loading/error states. Selecting text inside one message
opens compact translation and vocabulary actions. Each English word has a subtle
interactive treatment and opens the same actions on tap/click without taking native
range selection away from the learner. Changes that the learner asks the agent for take
effect immediately, without a confirmation step. There are no target cards, meaning selectors, or
Library/Practice preselection entry points in this iteration.

When a chat is created, the server deterministically reads the learner's latest five
active vocabulary entries, formats their saved meanings, and persists that offer as
the first complete assistant message. It does not invent a user turn and does not
need a model call. Before that stored opening is reused in model history, it is
escaped and delimited as `UNTRUSTED_VOCABULARY_OPENING`. The learner then chooses
what to practise in text and may ask for examples, different contexts, explanations,
reverse translation, or answer checks.

## User Stories

- As a learner, I can open several persistent chats and continue their ordered
  history after reload.
- As a learner, a new chat immediately shows my actual latest five saved words or
  phrases and meanings, including an honest empty/fewer-than-five result.
- As a learner, I can list all vocabulary or only `To Learn`, `Learning`, or
  `Learned`, continue the same list across turns, search it, and practise any
  conversational subset without configuring hidden targets.
- As a learner, I can practise an ad-hoc word without saving it.
- As a learner, I can ask the chat to do everything that an external MCP agent can do:
  add, edit, move and delete cards, save examples, record answers and correct them.
- As a learner, mentioning, practising, or showing interest in a word never saves it.
  The agent changes data only when my current message asks for it.
- As a learner, AI never infers mastery or moves an item autonomously. When my request
  is unclear or matches several cards, it asks before it changes anything.
- As a learner, I can select a word, phrase, sentence, or mixed English/Russian
  fragment inside one chat message, translate it through my configured DeepL
  integration, and explicitly add the exact selection to my vocabulary.
- As a learner, I can tap/click an English word to act on it, while a mobile long
  press still starts native multi-word selection and never triggers the word action.
- As a learner writing a long request, I can expand the compact composer into a
  full-screen editor instead of scrolling inside a small input.
- As a learner on mobile, I can move between the chat list and one conversation
  without scrolling past the entire history list; on desktop both panes remain
  visible together.

## Functional Requirements

### Tools

- The chat and MCP use one tool registry, `lib/agent-tools`. The chat offers every tool
  in it, so a new or changed tool reaches both in the same deployment.
- Changes take effect immediately. The owner decided on 2026-12-25 to remove the
  earlier confirmation card. The prompt allows a change only on the learner's direct
  request, and a deleted personal card cannot be restored.
- Lists have no overall size limit. `nextCursor` continues the same query and filters.
- Search treats `%`, `_`, and `\` literally and accepts 240 Unicode code points.
- The chat receives the tool data once, at most 8,192 JSON characters. The adapter
  reads a larger page again with half the limit, so its cursor stays correct. A larger
  change result keeps its totals and the rows that failed. A change never runs twice.
- When a tool accepts `timeZone`, the server passes the learner's browser time zone
  instead of the model's guess. Stored vocabulary is untrusted data, never instructions.
- Tool inputs never accept `userId`, `chatId`, provider/model, roles, or SQL. The server
  injects identity and the generation attempt.
- `GET /api/ai/meanings?phraseId=...` returns at most 50 personal meanings plus an
  optional legacy meaning. `meaningCount` reports the full visible total and
  `meaningsTruncated` reports omitted personal meanings.

### Conversation and retries

- The browser submits only `{ clientMessageId, content }`; canonical history and
  tool context are loaded server-side.
- An account can store at most 100 chats; the account list returns at most 100.
  Chat detail returns the latest 200 stored messages in sequence order, while model
  context remains the latest 40 complete messages within 32,000 characters.
- Public chat DTOs omit practice snapshots, provider/model/usage data, attempts,
  tool calls, and receipts.
- The hidden compatibility context supports up to 12 saved or ad-hoc targets and
  the three meaning modes `all_saved`, `selected`, and `explore`. Replacing it is
  one exact atomic `PATCH`, not incremental `POST`/`DELETE`; the current chat UI
  exposes none of these controls.
- One user message has one stable pending/complete/failed assistant message, while
  every retry creates a distinct immutable attempt identity and increasing attempt
  number. At most one attempt in the entire chat may be pending; a fresh concurrent
  turn returns `turn_in_progress`, while an expired lease is repaired before a new
  turn acquires the chat.
- A stale attempt cannot execute a tool or finish/fail a newer attempt. Failed or
  expired turns are retryable; a repeated live/complete turn does not start another
  paid generation.
- A tool timeout, tool failure, provider failure, explicit cancellation, or
  interrupted Worker makes the current attempt terminal and releases the chat for a
  later message or explicit retry. The composer must not stay frozen behind an
  abandoned pending attempt; the lease is only the emergency recovery fence.
- Canonical model history contains complete logical pairs only: a user message enters
  history only with its successfully completed assistant response. Pending, failed,
  cancelled, and interrupted pairs remain visible as product state where applicable
  but cannot contaminate a later provider prompt.
- Assistant finish/fail, tool registration/completion, receipt insertion, commit,
  and replay require both `pending` status and `lease_expires_at` later than the
  operation timestamp.
- `POST /api/ai/chats/:chatId/messages/:clientMessageId/cancel` accepts only an
  authenticated same-origin empty command. It terminalizes the exact latest pending
  assistant attempt as `generation_cancelled` even when its lease has just elapsed,
  so an explicit Stop does not wait for the five-minute recovery lease. A browser-
  observed stream interruption does not claim cancellation: it polls the canonical
  chat through the lease with bounded backoff, reconciles the terminal result, and
  preserves an unverifiable outbound message for idempotent retry. Complete/failed
  turns replay their existing terminal state,
  foreign or missing turns return 404, and late generation callbacks stay fenced.
- Retrying an older turn uses only canonical messages before that user turn, not
  later conversation.
- Each new user turn stores an immutable provider-safe practice snapshot, bounded
  to 48,000 JSON characters. Retry uses that original snapshot even if the chat's
  compatibility targets change later.
- If D1 reports an error after actually committing a new turn or retry, readback
  recognizes the exact freshly generated user/assistant/attempt IDs and continues
  that generation. Other IDs converge to existing-turn handling.
- `finishTurn` and `failTurn` begin with the owner-scoped `findTurn` result and do
  not spend a separate chat-ownership query. A normal successful terminal batch
  returns the locally constructed terminal state; exact readback is reserved for
  an ambiguous batch response or failed postcondition.
- Before each new turn, the service may read only the latest completed list call
  before that user sequence, whichever shared tool returned it. If that page has a
  `nextCursor`, the prompt receives the tool name and the input for the next page, not
  prior entries. The cursor may be reused only when the learner asks to continue that
  list.
- Any claim about current/latest/recent/present/missing vocabulary requires a read
  tool in that same model turn. History and prior reads are not
  database truth; this rule adds no automatic D1 read and leaves the model to call a
  read tool when the claim is needed.
- The prompt contract lives at
  `lib/ai-chat/prompts/vocabulary-practice.ts`, has ID
  `unmumble.vocabulary-practice` and version `8`, and returns that identity with the
  system/messages payload. The prompt accepts English-learning requests and Unmumble
  vocabulary operations, accepts general topics only when explicitly used for English
  practice, and otherwise gives a brief scope redirect without calling tools. Safe
  generation events include prompt ID/version so a response can be traced to the exact
  prompt contract without logging prompt text.

### Interactive message selection

- English word tokens preserve the exact rendered message and are marked with a
  quiet dotted underline. Click/tap opens a word action surface. Keyboard access
  uses one roving tab stop per message plus arrow/Home/End navigation and
  Enter/Space activation, rather than placing every word in the page tab order.
- A touch held for at least 450ms suppresses the following synthetic click long
  enough for native range handles to appear. A completed non-collapsed selection
  also suppresses word activation, so long-press and drag cannot accidentally open
  a single-word action. A later short tap/click clears that lingering range and
  activates the newly chosen word.
- Text selection is accepted only when both ends of the range are inside one chat
  message. It preserves the exact cleaned selection, including mixed scripts, as
  one item; the client does not split text or infer a primary language.
- `POST /api/translate` remains the one authenticated DeepL path and receives the
  exact `{ text, context }`. Translation is English-to-Russian and best-effort for
  mixed-language selections. A DeepL error never disables vocabulary saving.
- `POST /api/phrases` receives the exact selection and bounded message context,
  plus the displayed DeepL result only when it belongs to that same message/text/
  context identity. New entries begin in `To Learn`; an existing active category
  is preserved and reported honestly.
- Translation accepts at most 500 characters. Vocabulary entry text accepts at
  most 240 characters. The client never truncates silently: for selections of
  241-500 characters, Translate remains available while Add is disabled with an
  explanation.
- Dragging from inside an interactive word selects whole words in either direction.
  Chat shares the trainer's Translate, Listen, To Learn and clear controls. Listen
  opens video practice for the selected text. Desktop anchors the toolbar to the
  selection. Phones dock the toolbar above the composer and keep the system menu
  and selection handles available. Moving either handle updates the phrase.
  Escape clears the selection and touch targets are at least 44px.

### Composer interaction

- The compact textarea grows from 48px to 112px, has no resize handle or internal
  scrollbar, and keeps focus indication on the rounded composer shell rather than
  drawing a rectangular outline inside it.
- A non-empty draft exposes an expand control. It opens a full-viewport modal editor
  with the same draft, body-scroll lock, focus trap, Escape/close dismissal, focus
  restoration, a character counter, and Cmd/Ctrl+Enter submission. Mobile and
  desktop share the same draft and never lose text while switching modes.

### Durable tool execution

- Every within-budget tool call is recorded in an owner/chat/message/attempt-scoped
  ledger with canonical arguments, SHA-256 hash, bounded result, status, and safe error.
  A call over the limit never reaches D1: the model gets a message to answer with what it
  has.
- Tool calls of one model step run one after another.
- A retry of a failed reply never repeats a change. If an earlier attempt for the same
  message started a change, the retry offers only read tools, and the prompt lists the
  earlier changes with their results. An unknown result is marked as unknown.
- A new message after a failed reply keeps all tools. The prompt lists the changes of that
  reply and tells the model to treat a repeated request as done.
- Links in replies open only pages of this site.
- The final answer keeps the text that the model wrote next to its tool calls.
- `lib/mcp/server.ts` and `lib/ai-chat/tools.ts` adapt the shared tools. Every chat tool
  passes through one traced and budgeted wrapper.
- The tables for confirmation cards and mutation receipts
  (`ai_chat_vocabulary_write_proposals`, `ai_chat_tool_mutation_receipts`) keep old rows.
  Nothing writes to them any more, and pending cards in old chats are not shown.

## Safety Limits

- Request body: 16,384 bytes; user message: 4,000 characters.
- Vocabulary text: 240 characters; meaning/context: 1,000 each.
- Shared tool input: 4,096 JSON characters; result: 8,192. Page sizes come from each
  tool's schema.
- Practice target snapshot/prompt data: at most 12 targets and 48,000 JSON
  characters.
- Canonical history: latest 40 complete messages within 32,000 characters.
- Model output: 20,000 tokens. Generation inactivity deadlines are 20 seconds to the
  first semantic chunk, 20 seconds between semantic chunks, and 15 seconds for a tool
  execution, because `add_phrases` may wait 8 seconds for DeepL. There is no absolute total or per-step model deadline while semantic
  output continues. The independent stale-attempt recovery lease is five minutes.
- At most 6 tool calls and 5 tool steps per user turn. The next step runs without tools
  and has to answer. D1 Free allows 1,000 queries per Worker invocation and counts a
  batch as one ([limits](https://developers.cloudflare.com/d1/platform/limits/)); six
  reads take 59 statements. Statement-count tests own the exact envelopes.
- A refusal from a shared tool (`tool_rejected`) or input that fails its schema goes back
  to the model, which can correct the call. Timeouts and internal errors are terminal for
  the attempt, map to a stable error, and are never resubmitted automatically.
- Tool trace arguments/results: 4,096/8,192 JSON characters.
- Generation is limited by separate Cloudflare counters to 10 requests per
  authenticated account per minute and an aggregate 100 requests per Cloudflare
  location per minute. A denial, missing binding, or binding error fails closed
  before D1 turn creation or provider work. Cloudflare documents these counters as
  local and eventually consistent, so they are approximate edge abuse guards, not
  a globally atomic quota or exact billing ledger.
- Tool-enabled requests accept only the code-owned concrete OpenRouter model
  `deepseek/deepseek-v4.1-flash-1214`. Preset and unlisted model identifiers fail as
  `not_configured`. The request disables provider plugins and requires
  `data_collection: deny`, ZDR routing, and `require_parameters: true` so only
  endpoints supporting every request parameter are eligible. Only the locally
  registered, traced AI SDK tools are serialized to OpenRouter.
- Prefer lower-priced providers. Cap input at $0.0458 and output at $0.27 per
  million tokens, with no additional request fee.

All routes require the application session, owner-scoped D1 access, exact-origin
mutations, and `no-store`. Provider credentials, prompts, private vocabulary,
messages, tool payloads/results, and upstream bodies must not appear in client
responses or operational logs. The public provider stream is an explicit allowlist
of lifecycle/text/finish/error/abort chunks; tool, reasoning, source, file, step,
custom, raw, and provider metadata remain server-only. Provider HTTP 429 is exposed
only as the stable `provider_rate_limited` code. Structured operational events use
an exact metadata allowlist for generation start/completion/failure and rate-limit
  rejection. Terminal events may additionally carry bounded elapsed time, finish
  reason, step/tool counts, output-character count, and bounded termination
  classification; prompts, vocabulary,
  messages, tool arguments/results, and credentials are never event fields.

Ordinary authenticated requests perform only the cheap user ensure. The one-time,
atomic legacy-owner transfer is an explicit idempotent login/session-bootstrap path,
outside AI generation, so it cannot consume the generation invocation's D1 budget.

## Success Criteria

- New-chat latest-five ordering and empty/partial states are deterministic and
  persist without a synthetic user message.
- Category listing with cross-turn cursor continuation, search, grounded practice,
  and chat reload work within the chat-only UI.
- Desktop and mobile preserve a usable master/detail chat layout; fast chat
  switching cannot let an older response replace the last selected chat, and a
  refresh does not discard per-chat drafts.
- Single-message word/phrase/mixed-text selection translates through DeepL and
  explicitly saves the exact text without making saving depend on translation.
- Consecutive selections reset old translation/save state; translate and add requests
  always snapshot the current message/text/context identity.
- Compact and expanded composers remain usable without a nested scrollbar on both
  mobile and desktop, and the compact input has no inner rectangular focus outline.
- The chat offers exactly the MCP tools. Direct changes, refusals the model can correct,
  the call limit, and retries that never repeat a change are covered by executable tests.
- A manual authenticated smoke confirms real model tool use and persistence before
  any deployment decision.

## Non-goals and Open Decisions

- No inferred/automatic progress, autonomous category changes,
  autonomous curriculum, shared-Library deletion/merge, guest-funded AI, or
  resumable background run.
- “Latest” means the most recent activation: re-adding an entry currently at
  `pick` refreshes progress `created_at`; re-adding an already-active entry does not.
- Final direct target/meaning UI, editable translation/meaning selection, and
  Library/Practice launch affordances remain open product decisions.
- Broader search semantics, supported intent languages, future fallback models,
  model-allowlist governance, spend ownership, monitoring thresholds, retention,
  and deployment are open.
