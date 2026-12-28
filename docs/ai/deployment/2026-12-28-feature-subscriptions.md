---
phase: deployment
title: Unmumble subscriptions — deployment
description: Provider-independent plans, access, quotas and owner support for Unmumble
---

# Subscriptions

## Infrastructure

Use the existing Worker and D1. No scheduled expiry job is required.

## Deployment Pipeline

Run the repository build, type checks, tests and AI DevKit lint. Publish the feature branch for review only. Opening a pull request does not authorize a merge, production migrations or production deployment.

## Environment Configuration

BILLING_UI controls the customer interface. The local walkthrough and Preview use on. Production uses off. A missing or unrecognized value hides the subscription panel, its customer API and /plans. Preview supports plan comparison without charging or changing plans. The private /admin and /api/admin/subscriptions routes always check the authenticated owner, independently of BILLING_UI and BILLING_MODE.

BILLING_MODE defaults to off. Observe records consumption without restricting existing users. Enforce activates the plan matrix. Use lowercase values off, observe, enforce. BILLING_MOCK=local is for an isolated local database on loopback only. Only this local simulator accepts BILLING_ADMIN_ID for its synthetic owner.

Preview and production each pin a single account in BILLING_ADMIN_ID_SHA256. The value is the lowercase hexadecimal SHA-256 digest of the exact UTF-8 Access subject, without a trailing newline. The signed-in account exposes this value before hashing as user.id in /api/me. Verify the subject separately for each environment before updating the matching Worker configuration and its source entry in wrangler.jsonc, then regenerate Worker types. Email never grants access. Missing or incorrect owner configuration, demo accounts and legacy records deny admin access.

The owner and UI configuration takes effect only after a separate rollout. Configure the additional Cloudflare Access MFA policy and test it for both the admin pages and the admin API before public rollout.

## Deployment Steps

Apply migrations first. Test locally, then validate the owner account and a regular account. Start with enforcement disabled. Do not enable paid checkout or production enforcement in this change.

For a local test with an existing local session, use its subject in place of OWNER_ID. The explicit local upstream keeps the URL on loopback even with a production domain in the Wrangler routes.

```sh
npx wrangler d1 migrations apply DB --local
npm run build
npx wrangler dev --config dist/server/wrangler.json --local \
  --local-upstream 127.0.0.1:4215 --upstream-protocol http --ip 127.0.0.1 --port 4215 \
  --persist-to "$PWD/.wrangler/state" --var BILLING_UI:on --var BILLING_MODE:enforce \
  --var BILLING_ADMIN_ID:OWNER_ID --var BILLING_MOCK:local
```

As the learner, open Settings and choose Compare plans. Select a plan and confirm the change. Try upgrades, scheduled downgrades and cancellation. As the owner, open /admin, find the learner and expand Simulate billing locally in their account. Try renew, fail, expire and refund. Renew simulates receipt of a new paid period. Fail advances the mock period to its boundary immediately. Each change requires the next revision. Never share the mock database or flag with live environments. Removing the mock binding ignores all mock rows.

## Database Migrations

Apply drizzle/0035_subscriptions.sql through the standard D1 migration flow. Existing accounts need no backfill. Free is implicit.

## Secrets Management

Keep owner configuration server-side. Configure provider secrets only in a future release. Never expose them in client assets.

## Rollback Plan

Set BILLING_UI=off and BILLING_MODE=off. Remove the owner fingerprint to disable admin access separately. Remove local simulator bindings. Roll back the Worker if necessary. Preserve D1 history and do not drop tables during rollback.
