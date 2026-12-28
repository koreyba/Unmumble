---
phase: requirements
title: Unmumble subscriptions — requirements
description: Provider-independent plans, access, quotas and owner support for Unmumble
---

# Subscriptions

## Problem Statement

Unmumble pays for translations and hosted AI across multiple clients. Users need predictable access and the owner needs to grant access before accepting payments.

## Goals & Objectives

One account, one effective plan across devices, one allowance per feature. Higher tiers include everything below them.

| Tier | Added access | DeepL characters / month | YouGlish examples / day | Hosted AI turns / month |
| --- | --- | ---: | ---: | ---: |
| Free | Save, undo, edit, move and delete words, manage context, browser speech, read saved data and export the vocabulary list on the web | 0 | 3 | 0 |
| Chrome | Extension translation on pages and subtitles | 10,000 | 3 | 0 |
| Core | App translation, study and video features, external agent via MCP | 50,000 | 30 | 0 |
| Pro | Built-in AI chat | 100,000 | 100 | 300 |

These are provisional allowances for testing. A personal DeepL key uses the user's allowance at DeepL. Normal sign-in requirements and public demos remain. Browser voice is always free.

## User Stories & Use Cases

- All signed-in users on Stage receive Pro at no charge, including existing accounts and future registrations. Display Pro as included, keep comparison available and hide purchase controls. Personal usage limits and owner access remain independent.
- When customer subscriptions are visible, a learner sees access, its origin and expiry, consumption and reset dates in Settings. One YouGlish video ID counts once per UTC day. Replaying a video that day costs nothing. Enforcement requires sign-in for shared translation and YouGlish. The ordinary guest previews and browser speech remain available.
- In local preview, the learner opens Compare plans at /plans and confirms their choice without a charge. Preview prices are $2 per month for Chrome, $8 for Core and $13 for Pro. No billing event controls appear in the learner experience.
- The owner accesses /admin directly even when customer subscriptions are hidden. Settings contains no management or vocabulary download link. The owner browses a paginated directory, searches by name or email, opens an account by ID, gives or replaces a gift until a date or indefinitely, revokes it, changes or restores a limit, resets a counter and checks history.
- In the owner directory show known AI spend for each user this UTC month. The account detail shows USD spend for the current UTC month and all saved history, with coverage for each period. Charges are independent of plan and allowance resets. A missing cost must be distinguishable from a reported zero. Only the authenticated owner's admin API may return costs. Exclude them from all customer pages, chat streams, session data and exports, even for an owner using the product.
- A subscriber can stop renewal and retain access until the period ends. A failed renewal gets 72 hours from the paid boundary. Revocation ends that source immediately.

## Success Criteria

Existing accounts keep current access before launch. Expiry falls back to remaining rights on the next request, including existing MCP connections. No downgrade deletes words, contexts, progress, history or account controls. A gift never stops renewal, duplicates quota or generates a payment.

## Constraints & Assumptions

Paddle or Creem will handle checkout, invoices, payment methods, disputes, refunds and customer billing management. No RevenueCat. The private owner tool only manages Unmumble access. No money changes hands in this release.

## Questions & Open Items

Confirm provider, eligibility, prices, margins, usage limits and YouGlish terms before charging. Establish store-specific distribution rules before offering mobile checkout.
