---
phase: design
title: Unmumble subscriptions — design
description: Provider-independent plans, access, quotas and owner support for Unmumble
---

# Subscriptions

## Architecture Overview

```mermaid
flowchart LR
  Client[Web, extension, mobile, MCP] --> Worker[Authenticated Worker]
  Owner[Owner] --> Admin[Private access management]
  Admin --> DB[(D1)]
  Worker --> Access[Plan and quota checks]
  Access --> DB
  Access --> Features[Product operations]
  Mock[Local simulation] --> Sync[Normalized subscription update]
  Future[Future Paddle or Creem adapter] -.-> Sync
  Sync --> DB
```

## Data Models

Separate paid sources keyed by provider and subscription ID, one replaceable manual grant, per-metric counters by UTC period, optional overrides and support audit. Link records to the account with cascading deletion. A monotonic revision per external subscription rejects older or repeated snapshots. The provider adapter must map a verified event to an authoritative snapshot with provider, externalId, internal user, accountCreatedAt, revision, plan, status, periodEnd and optional nextPlan. A scheduled downgrade remains metadata until the new period is paid. Tie external updates to the original account creation time. No raw billing payloads or card data. Keep YouGlish references in daily_examples with a composite key over the account, UTC reset and per-day clip digest. Check remaining capacity and record admission in a batch. Replaying a known example still works if the daily allowance drops to zero. Discard older references on the next admission attempt for the same account.

## API Design

- When BILLING_UI is on, GET /api/subscription returns the caller’s access and allowances. POST /api/subscription/youglish admits an example.
- POST /api/admin/subscriptions accepts list, detail and exact email lookup requests. Return at most 20 rows per page with effective access. Detail and writes use an account ID so a shared email cannot redirect a change. Check the original creation time on writes. Require the configured owner and same-origin JSON. Match the authenticated subject against the environment's owner fingerprint. Never grant a role from a request field, a matching email or the order of sign-up. Store each change with its reason in the same D1 batch. Only local owners can send simulated provider events.
- On loopback with BILLING_MOCK=local, POST /api/subscription/plan accepts a plan and next revision for the signed-in user. The server derives the allowed transition. Setting Free stops renewal. Keeping the current plan undoes a pending downgrade or cancellation. Future signed webhooks map vendor IDs to internal plans server-side. Check signatures on raw bytes, deduplicate deliveries, retrieve canonical state if ordering is ambiguous and reconcile missed updates. Never trust a checkout redirect.

## Component Breakdown

The Worker authenticates the caller. Only loopback requests with the local simulator enabled can use mock purchases, including in agent translations and chat generation. The policy module evaluates persisted sources against server time. Cost-bearing operations reserve capacity at the point of use. Settings, /plans and the private /admin page consume the same summary. The session advertises customer visibility independently from quota enforcement. Settings only requests usage when enabled. Owner status stays out of the customer response.

## Design Decisions

Use the highest tier among the configured default, active gifts and active paid subscriptions. The Stage default is Pro. Switching it off restores normal expiry and downgrade behavior without writing any records. Only the exact value pro enables this override. End timestamps are exclusive UTC instants. Paid-through access survives cancellation. Upgrades can replace the active plan immediately. A scheduled lower tier needs a confirmed new paid period. Grace ends 72 hours after a failed period's boundary, independent of delivery time. A refund or revocation invalidates that source. UTC calendar buckets survive plan changes. Overrides replace quantities only.

## Quota consistency

A reset uses the period end visible to the owner and a UUID scoped to the open form. The audit entry, counter deletion and any outstanding reply slot deletions share one transaction. A unique index prevents replay from clearing later usage. Reject an expired period or an operation ID reused for a different reset.

A reply reserves one slot before message creation. Link it to the pending attempt and its lease before generation. Count only live slots and completed replies. A terminal failure or cancellation immediately stops counting, even when cleanup fails. On success, the same database batch records the answer, increments the monthly counter and deletes the slot. A late completion after reset cannot consume new quota. Deleting a chat preserves the counter.

## Owner AI costs

Only the owner directory and detail endpoints read costs. A single grouped query per page reads stored assistant attempts for the selected accounts. The message carries a copy, so never add message costs or upstream inference costs to an attempt total. Use OpenRouter's reported cost, including numeric zero. Exclude pending work and show the number of terminal attempts with numeric costs. Report the current UTC month by completion time and all saved history. Missing and deleted data cannot be reconstructed from the reply quota.

## Non-Functional Requirements

Atomic reservations must cap concurrent requests. A quota reset must isolate later usage from old reversals. Keep sensitive responses private and fail closed for metered actions. Third-party playback occurs in the browser, so YouGlish limits are a product control, not a way to restrict direct access to YouGlish.
