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

1. Rehearse on an isolated database through 0049. Confirm the production DB
   binding is `unmumble-prod-db`, take a D1 recovery point and check the migration
   list. Only [0050](../../../drizzle/0050_learning_languages.sql) should be pending.
   Stop if the list includes 0051 or any unrelated migration.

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

**Recovery.** While D1 is at 0050 the previous Worker can still run. Leave
the new columns in place. Once 0051 is applied the earliest safe rollback
is the verified release 1 Worker. Keep the database and all subsequent writes.
An older Worker can fail to save goals or videos and update both leagues.

Both PR previews use the isolated `unmumble-pr-learning-languages` D1. It
already has both migrations, so the first preview also exercises the fallback
against final keys. The local migration tests cover the intermediate schema.
