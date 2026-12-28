---
phase: implementation
title: Unmumble subscriptions — implementation
description: Provider-independent plans, access, quotas and owner support for Unmumble
---

# Subscriptions

## Development Setup

Use the feature worktree, Node and local D1. See the [deployment guide](../deployment/2026-12-28-feature-subscriptions.md) for flags.

## Code Structure

- [plans.ts](../../../lib/subscriptions/plans.ts) contains the ordered plans, provisional allowances, reset dates and switches.
- [access.ts](../../../lib/subscriptions/access.ts) evaluates sources at read time. [provider.ts](../../../lib/subscriptions/provider.ts) accepts ordered snapshots and implements local transitions.
- [meter.ts](../../../lib/subscriptions/meter.ts) reserves capacity before upstream calls. [Worker routes](../../../worker/subscriptions.ts) implement owner support and feature checks.
- [Settings](../../../app/components/subscription-panel.tsx) and [admin](../../../app/admin/page.tsx) share a usage view. [Plan selection](../../../app/plans/page.tsx) reads the same allowances. [User directory](../../../lib/subscriptions/directory.ts) applies the standard access policy. Owners open /admin directly. Settings contains only customer-facing subscription details when enabled. The authenticated vocabulary export API remains available without a Settings link.

## Implementation Notes

All stored billing times use Unix milliseconds. Dates in the UI use local time. No payment SDK dependencies.

To give someone access, open /admin with the configured owner account, filter by a name or email fragment and open the correct account. Choose Give or extend a gift and the plan. Add 7, 30 or 90 days to the remaining term, select a future local time or choose No expiry. Enter a reason and submit. The same action replaces the current gift. Choose Revoke gift to end it immediately. Only the provider can stop paid renewal.

The owner directory shows reported AI costs this UTC month. Open an account to see previous months included in the saved history total and the number of attempts with a reported amount. [AI cost aggregation](../../../lib/subscriptions/ai-costs.ts) reads OpenRouter data once per assistant attempt. Deleted chats and unreported charges are excluded. Compare with the provider invoice for reconciliation.

For a quota issue, select the metric and reset usage for this period, set an individual limit, or restore the plan limit. A limit persists across renewals but cannot unlock a missing capability. Each change writes an audit entry in the same D1 batch. History displays the latest 50 changes.

## Integration Points

- Review queue, review settings and rating edits require Core. Retain vocabulary editing and past results. GET /api/phrases?export=words exports saved words, translations, contexts and statuses without automatic translation.
- New video saves and full playback require Core. Signed-in learners may still view their list and delete items. The trainer checks YouGlish when the widget reports a video. A missing session policy or invalid admission response prevents autoplay. A per-user daily digest deduplicates replay. The browser remains responsible for stopping playback.
- Check MCP before consent and on each resource request. Existing grants do not confer product rights.
- The authenticated extension route requires Chrome for shared DeepL. The Origin value distinguishes clients. It cannot prove the identity of an installed extension. Character limits apply across requests, including app background translation. Count Unicode code points in cleaned source texts and exclude context. A working personal key bypasses shared billing.
- The hosted chat reserves one reply before generation. A rejected request or reported stream failure releases it. Existing rate limits still protect the service. An unattached reservation expires after one minute. After attachment the attempt lease bounds it. Cancelled and failed attempts stop consuming quota even if deletion of the reservation fails. Compare actual provider costs with allowances before launch.

## Error Handling

Distinguish sign-in, missing capability, exhausted allowance and temporary failures. Word saving remains available if automatic translation is unavailable. Observe mode preserves the shared DeepL fallback when a personal key cannot be read. Explicit chat plan and quota denials preserve the draft and skip connection recovery. Play or Replay retries a temporary YouGlish failure for the current video. A late approval cannot resume a rejected exact-match candidate.

## Performance Considerations

Skip product authorization reads while off. Index account lookups and bound audit output. Rotate periods by key. Prune expired daily examples per active user without a global cleanup job.

## Security Notes

Only a verified session can reach private controls. Never read a requested tier from client headers. No public webhook is enabled.
