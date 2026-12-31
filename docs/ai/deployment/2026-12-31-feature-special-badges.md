---
phase: deployment
title: Special badges rollout
description: Additive D1 migration, mixed clients and rollback
---

# Rollout

1. Confirm the branch includes the latest migration on main. Apply [0044_special_badges.sql](../../../drizzle/0044_special_badges.sql) once per target database through D1 migrations. The preview database already received this schema under the earlier branch filename. The table and index guards let it record the new migration without losing awards. Both preview targets run migrations in the [deploy script](../../../scripts/deploy-worker.mjs). Production has a separate migration step. Verify the migration is applied **before merging** to avoid a code-first rollout.
2. On preview, use synthetic accounts to test an Owner award, a counted repeat, a correction and a learner acknowledgement. Confirm the holder filter and the [regression checklist](../testing/2026-12-31-feature-special-badges.md). No mass backfill is required. Automatic badges reconcile from saved history on the next signed-in Progress claim.
3. Deploy the Worker and web client. The shared Progress screen uses the existing mobile OTA path. No new native capability, store release or scheduled job is required. Verify the signed update separately from the web deployment. Existing installations can keep using ordinary Progress while their awards wait.
4. For rollback, restore the previous Worker and client builds. Retain the additive table and grant history. A newer mobile client can still show ordinary Progress while the badge API is absent. Resume with the compatible build and verify pending awards on a fresh visit.

[Monitoring and recovery](../monitoring/2026-12-31-feature-special-badges.md)
