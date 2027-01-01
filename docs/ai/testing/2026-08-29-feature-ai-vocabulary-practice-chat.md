---
phase: testing
title: AI Vocabulary Practice Chat Testing
description: Verified agent-tool contracts and remaining end-to-end gates
---

# AI Vocabulary Practice Chat Testing

## Shared selection toolbar

- [Packaged mobile tests](../../../mobile/tests/browser.mjs) simulate a cancelled touch followed by native selection and a handle adjustment. Translate receives the final phrase and its sentence. Chat tests also cover the last line after resizing, clearing the selection and ranges that cross messages.
- [Chat browser tests](../../../tests/e2e/ai-chat-selection.spec.ts) passed on desktop and mobile Chromium. They cover dragging within a word, reversing across Markdown, click and tap, dismissal, and a 320px layout. The tests check translation and save payloads with mocked APIs, then open the trainer and compare both toolbars.
- [Trainer browser tests](../../../tests/e2e/practice-focus.spec.ts) cover the same actions during caption playback, including selection reversal and a subsequent click.

## Interactive exercise coverage

- The template tests validate the six starting points, mixed sections, named disclosures, conditional fields, variable choices and bounded answer previews. The glare regression covers extra answer metadata.
- Browser tests cover editable suggestions and revisions, custom questions, delayed hints, attempts and restart. The worker suite checks that the latest resolved source is available on demand for revisions and that reading it closes tool access.
- Long flashcard fields and joined sentences cover the 180-character boundary. The 320px browser test checks both faces, wrapping and a complete sentence preview. The worker tests check that feedback and retries omit authoring and tool instructions while keeping the untrusted submission boundary.
- Flashcards cover single cards, decks that stop on the last card, flip animation, reduced motion, accessibility, restart, long text and custom styles.
- Browser tests cover page-level checking, opt-in immediate feedback, keyboard and pointer matching, touch emulation, changing groups, restarting and preserving drafts on desktop and mobile Chromium.
- Sentence building covers removable and reorderable pieces, duplicate words, partial progress across pages, alternative orders and feedback invalidation.
- Layout tests cover inline dropdowns, one Check button below the hints, visible translation targets at 320px and the jump button staying clear of answers in earlier messages. Sentence movement is tested with motion enabled and disabled.
- The worker suite exercises persisted template messages and tool-free feedback with a simulated provider. A live generation check is separate.

## 2026-09-01 Reliability Audit Addendum

The post-merge reliability branch adds the missing behavioral layers identified in
the audit:

- a Cloudflare Workers Vitest test applies every D1 migration inside `workerd` and
  proves idempotent logical-turn reuse, the one-pending-attempt invariant, terminal
  completion, and subsequent-chat usability against real D1 semantics;
- a client regression test proves that a canonical-detail request which never
  settles is aborted at its own deadline and cannot freeze later recovery probes;
- Playwright intercepts the actual browser network boundary and proves interrupted
  Retry convergence plus explicit Stop on both desktop Chromium and a mobile coarse-
  pointer viewport. Stop leaves Retry available and the composer unlocked;
- PR CI installs Chromium, retains screenshots on failure, and records a trace on the
  first retry.

These tests complement rather than replace the existing Node suites: source-boundary
assertions remain architecture tripwires, Node tests own exhaustive deterministic
failure injection, Workers Vitest owns runtime/storage parity, and Playwright owns
browser transport and interaction behavior. See the dedicated
`2026-09-01-feature-ai-chat-reliability-audit` design document for the invariant and
failure matrix.

## Fresh Automated Evidence

Fresh post-merge reliability evidence passes the Vite 8.2.2 production build,
654/654 Node tests, 1/1 Workers-runtime D1 test, and 6/6 Playwright journeys across
desktop and mobile Chromium. TypeScript passes; ESLint reports zero errors and the
same three generated/existing warnings. Production dependencies report zero known
audit vulnerabilities. The remaining full-tree audit findings are confined to
development transitive dependencies in pinned `vinext`/`drizzle-kit`; their offered
fixes require breaking toolchain changes and are not force-applied in this reliability
PR. PR #32's earlier preview evidence remains historical; the new reliability branch
still requires its own PR checks and preview smoke.

The current browser run at 319px and desktop master-detail breakpoints verified
Markdown, Stop, Retry, a successful post-cancellation follow-up, one three-addition
inline proposal cancelled without vocabulary writes, full-screen composer focus/body
lock, and zero document/drawer/sidebar/conversation horizontal overflow. Exact
middle-caret transfer remains covered programmatically because the browser driver
cannot place a textarea caret at a deterministic character offset.

The recovery follow-up also repeated Retry -> live Stop -> Ready, then received a
normal Markdown response in the same authenticated chat. Bold output rendered as
`strong`, a new word selection cleared the previous translation state, the browser
console had no errors, and document/composer widths remained overflow-free at 390px.
Local DeepL was not configured, so provider translation itself was not claimed.

### Covered in the current test tree

- [x] UI source contracts span the auth shell, workspace, conversation, composer,
  turn controller, and client HTTP boundary instead of depending on one monolithic
  component. Behavioral tests retain send/retry/stop, canonical recovery,
  full-screen composition, caret restoration, safe errors, Markdown, and responsive
  interaction contracts.
- [x] New chat reads the owner-bound latest five and persists a deterministic
  complete assistant opening without a synthetic user message or model call; when
  reused in model history it is escaped inside `UNTRUSTED_VOCABULARY_OPENING`.
- [x] `tests/worker/ai-chat-tools.test.ts` posts to the message route with a scripted
  model and real D1. It checks that the chat offers exactly the MCP tools; that the prompt
  names only existing tools; that cards are added and deleted directly; that a retry after a
  failed reply cannot repeat a change; that a review recovers from invalid and rejected
  calls and records the answer; that the next turn can continue a list; and that a model
  which keeps calling tools has to answer.
- [x] Adapter tests cover the six-call budget, refusals, call order, the browser's time zone,
  oversized input, smaller pages for oversized reads, timeouts, and oversized change
  results that keep the failed rows.
- [x] Entry/meaning writes bind server identity, reject foreign/inactive targets,
  normalize duplicates, preserve omitted context, keep preset legacy fields
  immutable, and store every new user translation as a personal meaning.
- [x] Update-meaning compares owner, phrase, meaning, old translation, and old context, and
  rejects a stale or wrong state. Historical owner-custom legacy meanings promote to a
  personal meaning and clear legacy fields atomically.
- [x] New/`pick` add becomes `to_learn`; all already active statuses remain
  unchanged across entry duplicates and meaning writes. Reactivating `pick`
  refreshes progress `created_at`, while active duplicates preserve recency.
- [x] Manual preset phrase `PATCH` stores a generated fallback as a personal meaning,
  leaves shared preset fields unchanged, and commits meaning plus status atomically.
- [x] Migration 0017 merges historical ASCII-`NOCASE` custom duplicates while
  preserving progress, meaning translation/context/latest-update metadata,
  examples, videos, and chat references; Unicode case variants remain distinct.
  Migration 0018 covers attempts/ledger/receipts, and 0019 repairs duplicate
  pending attempts before enforcing one pending attempt per chat. Migration 0020
  backfills configured attempt provenance without inventing an actual routed model.
- [x] Every within-budget call has a bounded ledger row. Calls over the limit never reach the
  trace, changed call identity is rejected, and stale or foreign attempts cannot run a tool.
- [x] The ledger returns every change of the failed replies since the last complete one,
  including a change with an unknown result, and only for its owner and chat.
- [x] A full budget of six reads plus an ambiguous failed terminal stays below 100 D1
  statements. Maximum 12-target create-chat ambiguous recovery uses 49. D1 Free allows
  1,000 queries per invocation.
- [x] Failed/stale assistant retries create a new attempt, preserve the logical
  messages and their immutable <=48,000-character practice snapshot, ignore stale
  callbacks, and build older-turn context without later messages.
  Canonical history excludes both the failed/pending assistant and its paired user
  message until that logical turn completes successfully.
- [x] Assistant and tool completion require a pending unexpired lease; exact fresh IDs recover ambiguous committed begin/retry
  batches and continue generation. Finish/fail use owner-scoped `findTurn` without a
  redundant ownership query and return normal successful terminal state without an
  unconditional readback; ambiguous/failed-postcondition paths use exact readback.
  Failed attempts retain configured provider/model provenance. Terminal success and
  failure callbacks persist sanitized aggregate telemetry in the existing
  finish/fail batch, while lease expiry records `generation_interrupted` with
  `lease_expired` telemetry and adds no D1 statement.
- [x] Prompt, structured generation timeouts, 20,000-token output, abort/cancel/error
  mapping, six-call bound, compact HTTP transport, owner-scoped routes, and the
  chat-only UI source contract are covered. Calls can be chained for five steps before the answer. Tool timeout/failure is terminal without provider resubmission. Any other
  non-`stop` finish is retryable `response_incomplete`; explicit cancellation wins
  the abort race as `generation_cancelled`.
  The public stream allowlist drops tool/reasoning/source/file/step/raw/provider
  metadata, and provider 429 maps to `provider_rate_limited`.
- [x] The dedicated turn-cancellation route requires auth, exact origin, and an empty
  command. Repository tests cover immediate active/elapsed-lease terminalization,
  cancelled/complete/failed replay, owner isolation, and finish/fail callback
  fencing; the public response omits attempt/provider/model/usage data. The
  repository cancellation path is exactly five D1 statements (two owner-scoped
  reads plus a three-statement batch) in a separate invocation, so normal generation
  envelopes are unchanged.
- [x] Client cancellation remains a blocking `Stopping` phase after the local stream
  aborts, preventing Stop-to-Send races. Focused reconciliation tests prove that a
  pre-accept rejection restores an empty draft, preserves a newer non-empty draft
  with a meaningful retry for the unsent text, and clears recovery only after the
  canonical detail acknowledges the same `clientMessageId`. Cancellation plus
  reconciliation has an eight-second hard deadline, and a quiet EOF/undefined finish
  enters the same recovery path rather than being mistaken for success. Interrupted
  recovery continues past the fast probes with bounded exponential polling through
  the server lease, uses detail-only refreshes, survives temporary detail-read
  failures, and aborts with the conversation lifecycle.
- [x] The model uses automatic tool choice; there is no regex intent router, required-tool
  middleware, provider resubmission, or application-generated fallback call.
- [x] Each English token is rendered without changing message text, exposes a subtle
  clickable treatment, and participates in one roving tab stop per message. Keyboard
  arrows/Home/End and Enter/Space work, while a >=450ms mobile long press or completed
  range selection suppresses the synthetic single-word click. Separate desktop and
  mobile regressions prove a later short tap/click replaces a still-live old range.
- [x] The interactive message surface is the only selection owner. A Markdown phrase
  selected after earlier emphasis syntax uses rendered-text offsets and returns the
  correct visible sentence context; no conversation-level raw-source listener can
  overwrite it.
- [x] Consecutive selections reset translation/save UI. Component integration proves
  `first` then `second` sends two distinct `/api/translate` bodies and that Add sends
  only `second` with its matching translation/context; stale identity results cannot
  leak into the new panel.
- [x] Compact composer CSS has no resize handle, internal scrollbar, or inner
  textarea focus outline; the rounded shell owns focus. Source and browser checks
  cover auto-grow, full-screen dialog, focus trap/restoration, Escape, shared draft,
  and desktop/mobile layouts.
- [x] Prompt tests import `lib/ai-chat/prompts/vocabulary-practice.ts`, assert ID
  `unmumble.vocabulary-practice`/version `24`, learner-led/change/review rules,
  English-learning scope with vocabulary-operation exceptions, same-turn fresh reads
  for current/latest claims, bounded continuation, and prompt ID/version on allowlisted
  lifecycle events. Teaching rules appear once in ordinary practice and are
  omitted when grading a submitted exercise.
- [x] Runtime/generation contract tests prove that active semantic chunks are not
  subject to an absolute total or per-step deadline while first-chunk, inter-chunk,
  and tool inactivity deadlines remain bounded.
- [x] Compatibility targets accept bounded saved/ad-hoc entries and all three
  meaning modes through atomic whole-array `PATCH` only. The unused standalone AI
  translation route/module are absent, preventing a second untraced provider path.
- [x] Account chat creation/listing is capped at 100, detail at the latest 200
  messages, model history at 40/32,000, and public DTOs omit internal context and
  provider/model/usage data.
- [x] Meaning-list reads return no more than 50 personal meanings plus an optional
  legacy meaning, while `meaningCount` and `meaningsTruncated` disclose the full
  visible total and truncation.
- [x] Ordinary `ensureUser` is one statement; atomic idempotent legacy-owner transfer
  is covered on login/session bootstrap and excluded from AI routes.
- [x] AI chat delegates saved-target resolution and the cross-table practice
  projection to a read-only vocabulary module; owner/legacy/selected semantics and
  the 49-statement creation path remain intact.
- [x] [Runtime tests](../../../tests/ai-chat-runtime.test.mjs) reject the previous
  model and presets. A fake fetch captures the real SDK request to verify the
  DeepSeek V4.1 Flash 1214 ID, price sorting, token rate limits and zero request
  fee. The request keeps the local tool, disables plugins, omits presets and
  fallback models, denies data collection and requires ZDR and full parameter
  support. Separate tests check telemetry filtering and public error codes.
- [x] Separate hashed-account and per-location aggregate-edge Cloudflare limits deny
  before D1/provider work and fail closed when bindings are absent or fail.
  Deployment configs bind 10/account/minute and approximate 100/location/minute
  guards with distinct namespaces; tests do not claim global atomicity.
- [x] Operational events expose only the exact safe metadata allowlist, including
  bounded terminal elapsed/finish/step/tool/output-size fields; unknown events or
  logger failures cannot affect persistence or leak private payloads.
- [x] Server/browser use shared explicit public DTOs, and every chat tool passes through one
  traced budget wrapper.
- [x] `npm audit --omit=dev` reports zero vulnerabilities with exact Next.js 16.3.3.

## Repository Verification

- [x] Fresh focused resource-first backend suite: 134/134.
- [x] Fresh full test/build suite on the exact resource-first diff: 633/633.
- [x] Authenticated local real-model browser E2E at desktop and 390px mobile:
  grouped three-add and mixed add/update/remove proposals, atomic confirmation,
  live Stop, post-cancel continuation, composer/card/drawer overflow checks.
- [x] Independent final backend/UI P0/P1 audits found no confirmed blocker.
- [ ] Publish the exact diff to the PR preview only after the local gates pass.

## Preview Data Evidence

- [x] Read-only preview D1 preflight found no owner-custom ASCII-`NOCASE`
  duplicates before 0017 deployment, as documented in commit `c970f80`.
- [x] Preview's older applied 0017 is explicitly accepted as behaviorally equivalent
  to corrected 0017 because the preflight proved there were no duplicates to merge;
  no preview re-baseline or forward migration is needed. Fresh production will run
  corrected 0017.
- [x] Read-only preview evidence confirms 0019 applied, the
  `idx_ai_chat_assistant_attempts_one_pending_chat` index present, and
  `PRAGMA foreign_key_check` clean.
- [x] Preview migration 0020 is applied; `configured_provider` and
  `configured_model` columns are present and backfilled. The pending-chat index
  remains present and `PRAGMA foreign_key_check` remains clean.

## DeepSeek V4.1 Flash 1214 check (2026-12-28)

The local chat service completed four turns through OpenRouter using synthetic
data in an in-memory SQLite database. It explained a grammar contrast, added a
card and verified its translation, listed the latest two cards and corrected a
sentence. The database contained the original card and one new card. ModelRun
served all four turns for $0.000400891 in total. This sample includes prompt
caching. The check covered the service and its tools, without a deployed Worker.

## Historical Manual Evidence (Not Rerun for This Slice)

- [x] Branch-preview New Chat creation visibly shows all available latest entries
  and saved translations without a provider call (two entries existed in the
  inspected account).
- [x] A live direct OpenRouter request to concrete DeepSeek returned a tool call to
  `list_vocabulary`. This proves model/tool-schema compatibility, not authenticated
  route execution, ledger persistence, cursor continuation, or D1 ownership.
- [x] A real published follow-up maps the observed OpenRouter usage-limit response
  to the dedicated safe UI error without exposing provider internals.
- [x] Authenticated provider-backed preview requests for latest ten/all available
  and category `To Learn` each returned the account's two matching entries. They
  performed no user-data mutation.
- [x] Authenticated local real-model stability smoke completed 25/25 turns with a
  2,067-character long answer, all eight expected inline proposals, six confirms,
  two cancels, and zero failed/pending attempts or proposals. Direct D1 audit found
  fresh same-turn list/find tool traces after mutations and six distinct committed
  receipts.
- [ ] With an account containing more than ten entries, manually verify pagination
  and cross-turn continuation beyond the first page.
- [ ] Manually verify explicit write denial/commit and interruption/replay without a
  duplicate user-data mutation.

Automated tests use local D1 and controlled model/tool adapters. They never read,
print, snapshot, or call a real provider credential.
