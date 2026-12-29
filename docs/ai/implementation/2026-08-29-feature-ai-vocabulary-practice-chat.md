---
phase: implementation
title: AI Vocabulary Practice Chat Implementation
description: Implemented chat tools, attempts, and ledger
---

# AI Vocabulary Practice Chat Implementation

## Built-in chat exercises

The [exercise module](../../../lib/ai-chat/exercise/README.md) defines the saved attachment, model instructions and host feedback boundary. The composer opens a shared bottom sheet to insert an editable request. Each format has a separate component in `app/components/chat-exercises/`. Sentence building and translation matching share pointer capture and keyboard activation through `use-chip-drag.ts`. JSON exercises run locally using the app's own controls. Only custom HTML exercises start the isolated worker. The same canonical message, read-only and retry rules apply to both paths.

## Implemented Files

- `app/components/ai-practice-chat.tsx`, `ai-chat-workspace.tsx`, and
  `ai-chat-conversation.tsx`: the account shell, chat-list/navigation state, and
  active conversation are separate boundaries. The workspace owns URL-backed
  selection, per-chat drafts, last-request-wins switching, and single-flight chat
  creation; the conversation owns transcript follow/jump and the selection UI.
- `app/components/use-ai-chat-turn-controller.ts` and `lib/ai-chat/client-http.ts`:
  one client turn controller owns transport, optimistic `clientMessageId`
  reconciliation, send/retry/stop, cancellation, interrupted-stream recovery, and
  stable public HTTP errors. After fast probes, interrupted-stream recovery polls
  canonical state with 5-to-15-second bounded backoff through the five-minute lease,
  using detail-only refreshes instead of reloading the chat list on every probe,
  aborting on chat change/unmount, and preserving unverifiable outbound text for the
  same idempotent retry. Stop has an explicit cancelling phase that blocks a
  racing send until the server decision returns; a pre-accept failure restores only
  its outbound text and never overwrites a newer draft.
- `app/components/ai-chat-composer.tsx`: compact and full-screen composition share
  one controlled draft while the component owns caret/focus restoration, body-scroll
  lock, focus containment, keyboard submission, and send/stop controls.
- `app/components/ai-chat-selection-actions.tsx`,
  `app/components/interactive-english-text.ts`, and `lib/ai-chat/selection.ts`:
  exact-text rendering with subtly clickable English words, one roving word tab stop
  per message, long-press click suppression and stale-range gesture replacement,
  rendered-plain-text Markdown selection offsets owned solely by the interactive
  message surface, whole-word mouse drags, the shared `public/selection-toolbar.js`
  controls for chat and video captions, identity-keyed DeepL state, exact
  phrase saving, mixed-script preservation,
  and distinct 500-character translation/240-character vocabulary limits.
- The chat composer auto-grows without resize/scrollbar chrome, uses only the rounded
  shell for focus, and expands into a full-screen shared-draft editor with focus
  containment/restoration, Escape dismissal, body-scroll lock, and explicit send.
- `app/globals.css`, `public/app-theme.css`, and `public/site-navigation.css`:
  responsive chat surfaces, >=44px interactive targets, reduced-motion handling,
  WCAG AA action contrast, >=3:1 control boundaries, and a compact signed-in mobile
  header. The theme toggle suppresses its intentional pre-hydration attribute
  difference while the early theme controller remains authoritative.
- `lib/ai-chat/chat-creation.ts` and
  `lib/ai-chat/prompts/vocabulary-practice.ts`: server-built latest-five opening,
  escaped `UNTRUSTED_VOCABULARY_OPENING`, learner-led system contract, list
  continuation, fresh-read rules, English-learning scope gate with an explicit
  vocabulary-operation exception, and prompt ID `unmumble.vocabulary-practice`
  version `8`.
- `lib/vocabulary/contracts.ts`, `repository.ts`, `mutations.ts`,
  `practice-reader.ts`: reusable bounded vocabulary reads, a read-only saved-target/
  practice projection boundary, and composable mutation plans. `mutations.ts`
  builds the statements that the shared tools run. The chat repository owns no SQL for
  `phrases` or `phrase_meanings`.
- `lib/agent-tools/`: the tools shared by MCP and the chat, one definition per tool.
- `lib/ai-chat/tools.ts`: turns every shared tool into an AI SDK tool with a call limit, a
  trace, the learner's time zone, and size limits. `vocabulary-opening.ts` formats the
  opening message.
- `lib/ai-chat/tool-trace.ts`: durable invocation registration, execution ledger,
  list continuation, and the changes that earlier attempts of a message started.
- `lib/ai-chat/service.ts`, `generation.ts`, `repository.ts`,
  `runtime.ts`: tool-aware bounded generation, provider adapter, canonical history,
  distinct attempts, per-chat single-flight, public stream allowlisting, fencing,
  and retries.
- `lib/ai-chat/http.ts`, `public-contracts.ts`, `client.ts`, chat routes: shared
  explicit public DTOs plus bounded account chat list and message history.
- `app/api/ai/chats/[chatId]/messages/[clientMessageId]/cancel/route.ts` and
  `lib/ai-chat/{repository,service,http}.ts`: authenticated same-origin turn
  terminalization, owner-scoped idempotent replay, and a sanitized terminal DTO;
  cancellation runs in its own invocation and does not add D1 statements to the
  normal generation success path.
- `lib/ai-chat/rate-limit.ts`, `observability.ts`: fail-closed per-account and
  per-location aggregate-edge Cloudflare limits plus privacy-safe operational
  events with an exact field allowlist.
- `lib/ai-chat/practice-context.ts`: immutable provider-safe per-turn snapshots,
  bounded to the 48,000-character target-data budget.
- `app/api/phrases/route.ts`: preset fallback translations remain personal; manual
  status plus new personal meaning commit atomically.
- `app/api/ai/chats/[chatId]/targets/route.ts`: atomic owner-scoped replacement of
  the complete saved/ad-hoc target set; no incremental target mutation routes.
- The unused OpenRouter-backed `/api/ai/translate` route and its separate model
  runner remain removed. Chat selection now reuses the existing server-side DeepL
  `/api/translate`, so no second model runner or browser-visible credential is added.
- `drizzle/0017_abandoned_molecule_man.sql`: deterministic historical
  ASCII-`NOCASE` duplicate merge, reference transfer, and per-owner uniqueness.
- `drizzle/0018_jittery_the_liberteens.sql`: assistant attempts, tool calls, and
  mutation receipts.
- `drizzle/0019_chat_turn_single_flight.sql`: deterministic pending-attempt repair
  and one-pending-attempt-per-chat uniqueness.
- `drizzle/0020_easy_mentallo.sql`: configured provider/model provenance on every
  attempt, including failure and timeout paths.
- `drizzle/0021_cold_stone_men.sql`: write proposals of the removed confirmation
  flow. The table is no longer used.
- `drizzle/0022_terminal_attempt_telemetry.sql`: bounded aggregate terminal
  telemetry on assistant attempts.
- `drizzle/0023_proposal_attempt_scope.sql`: proposal idempotency scoped to
  `(origin_attempt_id, operation, target_key)` so an explicit retry can create a
  fresh proposal without exposing the failed origin.
- `lib/auth.ts`, `worker/index.ts`: cheap ordinary user ensure and explicit atomic
  legacy-owner migration on login/session bootstrap, outside AI generation.
- `package.json`, `package-lock.json`: exact Next.js `16.3.3` runtime/config package
  versions; the production dependency audit is clean.

## Actual Tool Contracts

- `lib/agent-tools/index.ts` returns every tool shared with MCP. To add a capability to
  both, define it there with `defineTool`. It appears in the chat automatically,
  including a write. Changes run without confirmation, so describe in the
  tool description what cannot be undone.
- `annotations.readOnlyHint` must be correct. A retry after an earlier change offers only
  tools with this hint.
- Return a refusal that the model can act on with `fail(message)`. Throw only for internal
  errors: they end the reply.

The compatibility target contract accepts at most 12 saved or ad-hoc entries with
`all_saved`, saved-only `selected`, or `explore` meaning mode. It is mutated only by
one whole-array `PATCH`; the chat-only browser does not render these controls.

New/unsaved entries begin in `to_learn`; re-adding a `pick` entry refreshes its
activation `created_at`, while adding an already-active duplicate preserves status
and recency. Every new supplied translation is a normalized owner-scoped personal
meaning, including the first translation of a new custom entry. Preset legacy
fields cannot be changed. Historical owner-custom legacy fields are exposed with a
phrase-scoped ID; an authorized CAS update creates/updates a personal meaning and
clears those legacy fields atomically.

## Deterministic New Chat

The chat route reads exactly five recent entries before creation. The formatter
uses stored meanings and produces an honest empty/partial list. `createChat` writes
the chat and complete opening assistant row in one D1 batch. The opening has no
synthetic user row, attempt, tool call, provider/model, or usage. When canonical
history is prepared for a later model turn, that opening alone is escaped and
wrapped in `UNTRUSTED_VOCABULARY_OPENING` markers.

Chat creation is capped at 100 chats per account. Listing returns at most 100
summaries; detail returns the latest 200 messages in sequence order. Model history
is independently capped at 40 complete messages/32,000 characters. Public DTOs
remove practice snapshots and provider/model/usage fields and never expose attempts,
tool calls, or receipts.

`readLatestListContinuation` finds the latest completed list call in the tool ledger. The
next prompt gets only its tool name and the input for the next page, so the learner can
say “continue” across turns.

## Attempt and Tool Persistence

`beginTurn` batches a stable user message, stable assistant message, attempt 1, and
chat timestamp. The user row also stores a provider-safe snapshot of the current
practice targets/meaning mode, bounded to 12 targets and 48,000 JSON characters. A
retry keeps both messages and that original snapshot, marks an abandoned pending
attempt expired when necessary, and inserts attempt `N+1`; the attempt identity and
number are never reused. Migration 0019 expires duplicate pending attempts, repairs
their assistant rows, and installs a partial unique index enforcing one pending
attempt per chat. A new turn first repairs an expired lease; a fresh competing turn
returns `turn_in_progress`. Finish, failure, and tool registration all require the
exact current pending attempt with a live `lease_expires_at`, which fences late
callbacks. Tool terminal updates use the same pending-plus-live-lease predicate.

Each attempt stores sanitized configured provider/model before inference. Completed
messages separately store the actual routed model and aggregate usage. Failure and
stale-expiry paths retain configured provenance without inventing an actual model;
`finishTurn` and `failTurn` start from the owner-scoped `findTurn` record, so no
separate ownership query is needed. On a normal successful terminal batch they
return the constructed state directly; only an ambiguous batch response or failed
postcondition triggers exact owner-scoped readback. `failTurn` accepts an ambiguous
post-commit response only when that readback matches its own failure payload.

`beginTurn` and retry allocate fresh message/attempt IDs before their batches. On
an ambiguous post-commit D1 error, exact-ID readback returns `created` or `retrying`
and generation continues; unrelated IDs converge to the normal existing-turn path.

Before execution, each of the first six provider tool calls is stored with
canonical argument JSON and SHA-256. The provider adapter rejects call seven onward
before the trace executor, so no D1 trace query or ledger row is consumed. A duplicate provider call ID in one attempt returns its prior
terminal result or reports in-progress; a changed tool/hash is a conflict. Read
successes and in-budget policy rejections receive terminal ledger rows like writes.

Tool calls of one model step run through one queue. The shared tools own their domain writes,
so a change and its ledger row are not one transaction. A row without a result therefore
means that the change may have happened. `readEarlierWrites` returns the changes of every failed
reply since the last complete one. A retry reports them instead of repeating the change. A new
message keeps all tools, but the prompt tells the model to treat a repeated request as done.

Migration 0017 selects the earliest owner-custom ASCII-`NOCASE` entry as canonical,
merges legacy fields/progress, moves or deduplicates meanings/examples, rewrites
saved-video origins and chat practice/selected-meaning references, then deletes
redundant phrases and creates the partial unique index. Duplicate meaning collapse
preserves deterministic non-empty translation/context and the latest `updated_at`.

## Bounds and Failure Handling

The AI SDK lets the model choose among the shared tools. Calls can be chained for five
steps; the sixth step has no tools. The model can correct a `tool_rejected` result or invalid
input. A tool timeout or an internal error is terminal for the turn and is never
automatically resubmitted. Six reads and an ambiguous failed terminal stay below 100
statements, while D1 Free allows 1,000 queries per invocation and counts a batch as one.
Maximum 12-target chat creation with an ambiguous committed response takes 49 statements.
Tool trace args/results remain limited to 4,096/8,192 canonical JSON characters.

`GET /api/ai/meanings` is independently bounded to 50 personal meanings plus an
optional legacy meaning; `meaningCount` preserves the full visible count and
`meaningsTruncated` makes personal-meaning truncation explicit.

Existing chat limits remain 16,384 request bytes, 4,000 message characters, and
40/32,000 canonical history messages/characters. The model can generate up to 20,000 tokens per call.
The renderer separately limits each interactive block to 12,000 UTF-16 code units.
Generation inactivity deadlines are 20 seconds to the first semantic chunk,
20 seconds between semantic chunks, and 15 seconds for tool execution. Active
semantic output has no absolute total or per-step deadline. The generation adapter's
first-activity watchdog begins before provider connection and is cleared by the first
semantic `onChunk`; the SDK then resets its inter-chunk deadline on later activity.
The independent attempt recovery lease is five minutes. A non-`stop` finish reason is retryable
`response_incomplete`; explicit cancellation is `generation_cancelled`; tool
deadline/failure use `tool_timeout`/`tool_failed`. Provider failure and empty output
also fail truthfully. Each terminal attempt stores only a bounded <=2,048-byte
aggregate telemetry allowlist (`elapsedMs`, finish reason, step/tool/output counts);
raw errors, prompts, tool arguments,
and provider payloads are excluded. Lease recovery records
`generation_interrupted` plus `{"termination":"lease_expired"}`, rather than
misclassifying an interrupted Worker as a proven provider timeout. A user message
enters canonical model history only when its paired assistant response is complete,
so failed and still-pending turns do not contaminate later prompts. A retry of an
older turn loads only messages before that turn and never repeats a change.
Explicit browser Stop calls the dedicated cancellation route with only the stable
client message ID. It atomically changes the exact pending
assistant/attempt to `generation_cancelled`, even just after lease expiry; repeated
calls return the existing terminal state and late generation callbacks cannot
overwrite it. Client cancellation has an eight-second deadline. Passive stream
interruption uses canonical detail reconciliation instead of cancellation: each read
has its own eight-second deadline, fast probes back off to bounded polling, and a
chat change or unmount aborts the loop. After an unverified result the original
outbound identity and draft remain safely retryable instead of freezing the
composer.

There is no application regex router, forced tool choice, generated fallback call,
or provider retry middleware. The versioned prompt says when the model may change data.

The browser stream receives only allowlisted start/text/finish/error/abort chunks;
text IDs are remapped and raw finish/provider data is removed. Tool, reasoning,
source, file, custom, step, request, warning, and raw chunks stay server-side.
Provider HTTP 429 maps to `provider_rate_limited`.

Before turn creation, Cloudflare Rate Limiting applies a SHA-256 account key at
10 generations/minute and an aggregate edge key at 100 per Cloudflare location per
minute. Denial, a missing binding, or a binding error fails closed and reaches
neither D1 turn persistence nor OpenRouter. Cloudflare documents these counters as
location-local and eventually consistent: this is approximate abuse control, not a
globally atomic quota or exact billing.

Runtime configuration accepts only the code-owned concrete model
`deepseek/deepseek-v4.1-flash-1214`. Preset and unlisted identifiers fail closed.
Each request uses `provider.sort` set to `price` and `provider.max_price` to cap
the input and output rates in USD per million tokens and exclude per-request fees.
Requests disable provider plugins and require `data_collection: deny`, ZDR, and
`require_parameters: true`, which excludes endpoints that cannot support every
request parameter. The actual provider serializer is tested with a fake fetch: it
sends the concrete model, no preset/fallback fields, and only the local AI SDK tool
supplied by the generation layer. Preset response caching is no longer configured;
DeepSeek prompt-prefix caching remains automatic without extra application settings.

Terminal persistence keeps the configured model separately from the sanitized
actual routed model. Internal usage stores only token totals, unique bounded routed
provider names, and finite nonnegative OpenRouter-reported cost/upstream-cost sums
across steps. Operational completion/failure adds only bounded elapsed, finish,
step/tool-count and output-size counters. Raw
provider metadata, reasoning, tool
inputs, and response bodies are never copied into usage storage, logs, or the
browser stream.

## Validation Evidence

Fresh 2026-09-01 evidence on `feature-ai-chat-reliability-audit` passes the
production build plus `node --test tests/*.test.mjs` at 654/654, the Workers-runtime
D1 test at 1/1, and Playwright at 6/6 desktop/mobile journeys. TypeScript, ESLint
with zero errors, lifecycle lint, and `git diff --check` also pass. This retains
coverage for typed preset rejection, real compact IDs at
the 30-change boundary, cross-action collision rejection, retry isolation, the hard
client cancellation deadline, quiet-stream recovery, and exact confirmation costs.

Authenticated local browser E2E on the refactored client rendered Markdown, stopped
and retried a live long response, then accepted a normal follow-up in the same chat.
Three additions produced one inline proposal and Cancel persisted no vocabulary
change. At 319px and desktop master-detail breakpoints, document, drawer, sidebar,
and conversation widths had no horizontal overflow; the full-screen editor retained
the shared draft/focus boundary and body-scroll lock. Exact middle-caret transfer is
covered by the focused client test because the browser driver cannot position a
textarea caret deterministically.

The current recovery follow-up repeated Retry -> live Stop -> Ready and then sent a
successful Markdown response in the same authenticated local chat. Bold output was
rendered semantically, a later interactive word replaced the prior selection state,
and a 390px viewport kept document and composer widths overflow-free. Local DeepL
was intentionally unconfigured and returned its stable setup message without
breaking the selection UI.

Earlier authenticated local browser E2E used the real model and D1 at desktop and 390px
mobile breakpoints. Three additions produced one grouped proposal; a later mixed
add/update/remove request produced one proposal with all three groups; both confirms
completed atomically. Stop terminalized a live provider turn in under one second and
the same chat accepted a subsequent message and returned a normal answer. Desktop,
mobile composer, grouped-card, and chat-drawer checks found no horizontal overflow.
Architecture commit `7bcfe9a` is published to PR #32; its Tests, CodeQL,
SonarCloud, Qodana, and Cloudflare branch-preview build are green. Extended
authenticated preview smoke remains separate from this local evidence.
