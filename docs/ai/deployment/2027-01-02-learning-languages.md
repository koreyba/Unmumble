---
phase: deployment
title: Learning languages rollout
description: Coordinate Worker and D1 changes for migrations 0050 and 0051
---

# Learning languages rollout

**Keep the previous Worker off the migrated database.** The baseline is
`main` at `3ce24db` with [0049](../../../drizzle/0049_chat_customization.sql)
applied and `users.chat_customization` present. In local SQLite tests, SQL from
both `d370ba6` and `3ce24db` prepared successfully on that schema.
[0050](../../../drizzle/0050_learning_languages.sql) broke the old video, goal,
league join and award upserts. After [0051](../../../drizzle/0051_german_phrases.sql)
the old catalog query returned 152 cards, mixing English and German.
With both leagues populated, the old name-sharing update changed both courses.

## Preview

The [deploy script](../../../scripts/deploy-worker.mjs) isolates only
`deploy:branch-preview` on `feat/learning-languages` in
`unmumble-pr-learning-languages`. For named preview and other branches the deploy script
first checks for the new column on `progress_settings` in `unmumble-preview-db`.
A missing column or failed check stops the deployment before any migration.
To upgrade shared preview, pause uploads, block old versions including
immutable URLs and drain pending writes. Apply the migrations manually with
`wrangler.preview.jsonc` under maintenance. Automatic migrations resume on
the upgraded schema. Alternatively keep the old database at 0049 and
configure a separate D1 for all newer builds.
Verify migration and deployment use the same binding. Resume only compatible
builds. If the isolated PR database already ran the two course migrations
under earlier filenames, reconcile its migration history with the schema
before uploading. Reapplying the SQL would duplicate columns and presets.
Retire the PR binding and disposable database when testing ends.

## Production cutover

1. Rehearse on isolated data through 0049. Record the current Worker version,
   candidate commit and D1 ID from [production config](../../../wrangler.production.jsonc).
   Verify the build and hold automatic deployments and mobile updates before
   merging. The production deploy script leaves migrations to the operator.
2. Before migrating, put an independent maintenance gate on both
   `unmumble.online` and the production `workers.dev` hostname. Verify external
   requests including `/api/phrases` and `/mcp` receive 503. Drain streams and
   background writes. If either host can still serve the old Worker, stop.
3. Record a restorable D1 recovery point after draining. Capture row counts
   for `progress_settings`, `progress_awards`, `progress_playback_days`,
   `progress_chat_start`, `progress_chat_words` and the English catalog.
   Verify the target is `unmumble-prod-db` with 0049 applied. Proceed with
   `apply` only if the list shows exactly 0050 and 0051 pending.

   ```sh
   npx wrangler d1 migrations list DB --remote --config wrangler.production.jsonc
   npx wrangler d1 migrations apply DB --remote --config wrangler.production.jsonc
   ```

4. Verify both migrations are recorded, `PRAGMA foreign_key_check` returns no
   rows and the five counts match under `learning_language = 'en'`. Deploy the
   verified commit through the guarded production release with the gate closed.
5. Through operator-only access verify the active version and binding.
   Check the unchanged English catalog by omitting `study` and 12 German
   cards with `?study=de`. With a disposable account, save `Gift` and the same
   video in both courses. Change one goal, rate one card and verify the other
   course stays unchanged after reload. Reopen traffic only after these checks.

## Recovery

Keep the gate closed on failure. Before admitting real writes, if all changes
since the recovery point are disposable, restore that point and the previous
Worker together. Verify schema 0049 and English reads and writes before reopening.

After real writes in either course, close the gate again and preserve the
current database. Deploy a compatible fix forward. Restoring 0049 would discard
new English activity as well as German records. If recovery requires a restore,
rehearse reconciliation on a separate copy and verify both courses before cutover.
