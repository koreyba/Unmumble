---
phase: deployment
title: Learning languages rollout
description: Keep the English Worker usable throughout the D1 transition
---

# Release 1 · English compatibility

Use the release 1 checkout for the first migration. A push to main can publish
the Worker and signed mobile assets. Production migrations are manual. The
deploy script needs D1 read access for its schema check. Keep other deployments
on hold during each change and record the serving version after each release.

1. Rehearse on an isolated database through 0050. Confirm the production DB
   binding is `unmumble-prod-db`, take a D1 recovery point and check the migration
   list. Only [0051](../../../drizzle/0051_learning_languages.sql) should be pending.
   Stop if the list includes 0052 or any unrelated migration.

   ```sh
   npx wrangler d1 migrations list DB --remote --config wrangler.production.jsonc
   npx wrangler d1 migrations apply DB --remote --config wrangler.production.jsonc
   ```

2. Check the existing Worker before merging. Existing rows default to English.
   Previous keys and indexes still exist. Save a video twice and change a
   daily goal. Compare the English catalog and progress with the baseline.
3. Merge only the compatibility PR. After deployment verify the same operations,
   a chat turn, playback, awards and name sharing on an English test account.
   Requests without a course and with `?study=en` should agree. A delayed
   `?study=de` write must receive 503 and leave English untouched.
4. Save the verified Worker version and its asset bundle as the rollback
   target for release 2. Wait for old requests and background work to drain.
   Check every hostname and scheduled writer before changing any unique keys.

**Recovery.** While D1 is at 0051 the previous Worker can still run. Leave
the new columns in place. Once 0052 is applied the earliest safe rollback
is the verified release 1 Worker. Keep the database and all subsequent writes.
An older Worker can fail to save goals or videos and update both leagues.

Both previews use the shared `unmumble-preview-db`. Once it has the final
keys, use this release or newer for any writes. Older immutable URLs must
be retired. The migration tests cover the intermediate schema.

# Release 2 · German availability

1. Confirm the verified release 1 Worker is the oldest version still serving
   requests. Rehearse the transition and rollback on isolated data.
   Take another D1 recovery point. Record English counts for phrases, videos,
   chats, goals, awards, playback days, chat totals and daily chat words.
2. Use this checkout and the commands above. Only
   [0052](../../../drizzle/0052_german_phrases.sql) should be pending.
   It replaces the keys, removes temporary lookup indexes and seeds twelve
   German phrases. The deploy script probes the final index before deploying.
   It never applies a production migration automatically.
3. With release 1 still serving, verify the English counts, a clean
   `PRAGMA foreign_key_check`, goal changes and repeat video saves.
   The English catalog should be unchanged. Check that the environment
   has no existing `STUDY_DE` override before deploying release 2.
4. After release 1 lands on main, retarget the second PR to main. Check that
   0052 is its only added SQL migration. Merge and verify the serving Worker
   and signed assets before enabling German.

## Server switch

Set the Worker variable `STUDY_DE` on the intended environment. A variable
change publishes a new configuration. The production workflow keeps
environment variables. Preview sets it to `all` for testing.

| Value | Eligible learners |
| --- | --- |
| Missing, `off` or unrecognized | English only |
| `owner` | Only the signed-in owner matching `BILLING_ADMIN_ID_SHA256` can use German |
| `all` | Everyone can select German, with normal guest restrictions |

Start with `owner`. Check the session and catalog with and without a login.
On the owner account, save **Gift** and one video in both courses. Change an
English goal and verify German progress is unchanged. Check an existing mobile
client without a language selector. Set `all` after the checks pass.

**Recovery.** Set `off` first. Explicit German requests must fail closed,
including delayed mobile writes. Existing data remains stored. If a code
rollback is needed, deploy the recorded release 1 Worker with its matching
assets and keep D1 at 0052. Re-enable German only on release 2 or later.
Verify the saved word, video and goal in each course after reopening.
Restoring an earlier database after real traffic would discard new activity.
