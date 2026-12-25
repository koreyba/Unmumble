---
phase: monitoring
title: AI Vocabulary Practice Chat Monitoring
description: Required privacy-safe signals for attempts, tools, and spend
---

# AI Vocabulary Practice Chat Monitoring

## Current State

No production dashboard, alert, or deployment is claimed. The code now emits an
exact allowlist of structured generation start/completion/failure and rate-limit
rejection events. Wrangler configuration enables logs at full head sampling and
traces at 10% for production configuration, with full logs/traces in preview; these
are configuration facts, not deployed-state evidence. The durable D1 ledger is an
execution/audit boundary, not a substitute for aggregated operational metrics.
Fresh exact-diff automated/static checks pass (598/598 full, zero lint errors with
three existing warnings), and independent review found no P0/P1;
backend commit `8f671288` is pushed and PR #32 CodeQL, Analyze, Sonar, and Workers checks are
green. Preview 0020/provenance backfill, pending-chat index, and foreign keys are
verified. Authenticated provider-backed preview requests for latest ten/all available
and `To Learn` each returned the account's two matching entries without mutation. Alert thresholds, spend
ownership, retention, and key-rotation ownership remain release decisions.

## Implemented Safe Signals

- `ai_chat_generation_started`: attempt ID, configured provider, and configured
  model, prompt ID, and prompt version.
- `ai_chat_generation_completed`: attempt ID, terminal provider adapter, and actual
  response model plus prompt ID/version, bounded terminal metrics, and required-tool
  retry/fallback counts when nonzero.
- `ai_chat_generation_failed`: attempt ID, stable error code, and prompt ID/version
  once prompt construction has completed, plus the same bounded terminal metrics.
- `ai_chat_generation_rejected`: stable rate-limit/internal error code before turn
  creation.

Unknown events/fields are not emitted, unsafe identifiers normalize to `unknown`,
and an event-sink failure cannot fail a generation. Migration 0020 also persists
configured provider/model on each attempt separately from terminal provider/model
and sanitized routed-provider telemetry.

## Required Signals

- Aggregate the implemented generation lifecycle events into counts and failure
  rates. Latency, cancellation, output size, and required-tool retry/fallback counts
  are already safe event fields; add token totals and OpenRouter-reported
  cost/upstream-cost totals without expanding the event privacy boundary.
- Compare configured model with terminal actual response model and sanitized routed-
  provider names. Runtime integrity checks should confirm the concrete code-owned
  DeepSeek model, absent preset/fallback fields, disabled provider plugins, only
  local registered tools, and `data_collection: deny`, ZDR, plus
  `require_parameters: true`. The preset response cache is intentionally absent;
  DeepSeek prompt-prefix caching is automatic and has no application toggle.
- Group generation outcomes by allowlisted prompt ID/version
  (`unmumble.vocabulary-practice`/`8`) and alert on `unknown`; never log prompt text.
- Cloudflare generation-limit outcomes for 10 requests per account/minute and 100
  aggregate requests per Cloudflare location/minute, including account/edge denial
  and missing/erroring binding. The limiter fails closed before D1 turn creation/
  provider work, but is location-local and eventually consistent: an approximate
  abuse guard rather than a globally atomic quota or billing ledger.
- Attempt outcomes (`complete`, `failed`, `expired`), lease age, retries per
  assistant message, `turn_in_progress`, more than one pending attempt per chat, any
  pending attempt surviving the five-minute lease, and terminal assistant/tool
  writes rejected because the lease expired. Distinguish ordinary failure writes
  returned directly from owner-scoped `findTurn` plus the successful batch from
  `finishTurn`/`failTurn` ambiguity or postcondition races recovered by exact
  terminal-state readback.
- Tool calls by name and terminal status (`succeeded`, `rejected`, `failed`), stale-attempt
  rejection, and tool-call identity conflict. Calls over the limit of six per reply have no
  ledger row. Watch `delete_phrases` closely: deletions are immediate. Track D1 usage
  against the Free-plan allowance of 1,000 queries per invocation, where a batch counts as
  one. Six reads with a failed terminal take fewer than 100 statements, and maximum
  create-chat ambiguous recovery takes 49.
- A rising share of `rejected` calls means that the model misreads a shared tool
  description. Check it after every description change, because MCP clients share it.
- Ledger rows of change tools that stay `received` or fail: the change may still have
  happened, so a retry of that message is read-only.
- Rejected/near-limit practice snapshots by target count and serialized size, never
  snapshot content; the hard target-data budget is 48,000 characters.
- Account chat/list/detail near-limit counts (100/100/200) and model-history
  truncation (40/32,000), without logging titles or messages.
- Public stream dropped-chunk counts by safe chunk type and stable provider errors,
  especially `provider_rate_limited`; never log a dropped chunk payload.
- Required-tool retries and conservative fallback use by terminal outcome. Alert on
  a sustained fallback increase because it indicates provider tool-choice drift;
  never log the recovered tool input, phrase, or user message.
- Legacy-owner bootstrap migration success/failure/rollback only on login/session,
  separately from AI generation D1 budgets.

## Privacy Boundary

Operational logs may contain correlation ID, environment, normalized configured and
routed provider/model identifiers, prompt ID/version, latency, counts, token/cost
totals, tool name, attempt number/status, versioned operation, and safe error code. They must not
contain keys/session data, prompts, messages, vocabulary, translations/contexts,
tool args/results/hashes/target keys, provider bodies, or raw metadata. Access to D1
ledger rows must follow the same account/operations controls as private vocabulary.

## Alerts and Triage

Thresholds remain an open release decision. At minimum, notify on sustained auth or
D1 failures, provider failure/timeout spike, pending attempts beyond lease, elevated
`stale_attempt`/`tool_call_conflict`/`operation_failed`, repeated
`turn_in_progress`, lease-fence rejection spike, D1 query usage approaching 1,000,
an unusual number of `delete_phrases` calls, sustained required-tool
fallback use, or spend approaching its cap. Alert separately if runtime preview
schema does not contain the accepted
behaviorally-equivalent 0017 state, migration 0019 per-chat index, or has foreign-
key violations. Migration 0020 configured-provenance columns are now present and
backfilled in preview; their absence/regression is an alert condition.

Triage in order: verify session and D1 health; group by safe code/attempt/tool
status; inspect owner invariants without copying private payloads; stop
generation if cost/privacy/write safety is uncertain; preserve D1 history; rotate
the provider key if exposure is possible; then repeat the bounded authenticated
preview smoke before re-enabling.

## Health Verification

Owned chat list/detail and category-list/search checks validate application/D1
without a paid model call. A live direct OpenRouter smoke confirms that the concrete
DeepSeek model selected the former `list_vocabulary`; repeat the smoke for the shared
tools. Authenticated provider-backed preview
smoke now also proves the application-owned read path: latest ten/all available and
category `To Learn` each returned the account's two matching entries. A local
authenticated real-model 25-turn run completed all expected proposal actions and
left zero failed/pending attempts; its nonzero required-tool recovery counters prove
the new signal is operationally useful. Manual evidence remains open for >10-page
pagination/cross-turn continuation and for bounded explicit write/replay behavior.
Production automation must not perform ongoing vocabulary writes merely as a health
check.
