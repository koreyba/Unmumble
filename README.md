# Unmumble

![Unmumble — You know the words. Learn to hear them.](./public/og.png)

**Hear the words you already know.**

[**Try the hosted beta**](https://unmumble.online)
· [Run locally](#run-locally)
· [Self-host](#self-hosting)

> [!NOTE]
> **Beta:** Unmumble is under active development. Features, data formats, and
> deployment details may change while the product is being tested.

Unmumble is a connected-speech trainer for English learners. It helps turn
what sounds like one long stream of sound into words you can recognize, using
real examples from YouGlish and Tatoeba.

## Why Unmumble

Knowing a word does not always mean you can hear it in natural speech. Common
words join together, become shorter, change, or disappear. Unmumble gives you
a focused loop for closing that gap:

1. Listen to a real example.
2. Check the words in the captions.
3. Slow it down and repeat it.
4. Listen again without reading.

## What you can do

- **Library** — explore hard-to-hear phrases organized by connected-speech
  pattern.
- **Practice** — choose a phrase, listen to real examples, reveal captions,
  slow playback, and repeat.
- **Videos** — save YouTube videos and continue from a remembered position.
- **Settings** — choose what the AI tutor calls you and manage optional integrations.
  The name defaults to your Google first name when available. Edit it under
  **Account** or clear the field and save to leave it out of future prompts.

Anyone can browse the Library, listen to sample words on all four Practice tabs
and preview Videos and AI Chat. Search in the trainer, saving, review sessions
and personal chats require sign-in. Dismissing the sign-in dialog leaves the
current player open. A selected item can be saved on return in the same tab
for up to ten minutes.

## Thank you, YouGlish

The core listening experience in Unmumble is built around real spoken-English
examples made available through [YouGlish](https://youglish.com). Its widget
makes it possible to hear phrases across authentic videos, speakers, and
accents, then practice them in context.

A huge thank-you to the YouGlish team for making this kind of listening practice
possible.

Unmumble is an independent project and is not affiliated with or endorsed by
YouGlish.

## Try Unmumble

The project has a hosted version at
**[unmumble.online](https://unmumble.online)**. It is the fastest way to try
the current beta and does not require a local installation.

The hosted beta is intended for testing and feedback. If you prefer to inspect
the code or control the infrastructure, run it locally or deploy your own
Cloudflare Worker.

## Mobile

The [Capacitor client](mobile/README.md) shares screens with the PWA. It includes a text translation action for Android and iOS, account sign-in and signed web updates.

## Connect a chat assistant

After deploying the Worker, add `https://<your-host>/mcp` as a remote
Streamable HTTP connector. Choose OAuth, sign in with your Unmumble account,
verify the destination shown on the connection page and select **Connect**.
Each connection can manage that learner’s entire vocabulary. Configure
individual tool approvals in the client. The optional OAuth scope `examples`
allows access to saved clips and audio. To enable it, reconnect requesting
`vocabulary examples` and review the extra permission on the consent screen.
Existing connections keep their original access.

- `list_phrases` returns one entry per card with its `phraseId`,
  `translation` and `context`. Entries with the same spelling can have
  different IDs. Omit `query` to list newest additions first, or pass `query`
  (up to 240 characters) to search phrase text, translation, context,
  pronunciation pattern or IPA with exact phrases and translations ranked
  first. Filter by `category` (`to_learn`, `learning` or `learned`),
  `sourceType` (`catalog` or `custom`), `mechanism` and `timeGroup` (`today`,
  `last_7_days`, `last_30_days`, `earlier`). Groups use local calendar days in
  the supplied IANA `timeZone` (default UTC). Set `sort` to `added_asc` or
  `added_desc` for Practice order by queue timestamp. Set `limit` to 1–20. To
  continue, pass `nextCursor` back as `cursor` with the same filters and query.
- `get_phrase` takes a saved `phraseId` and returns its Practice translation
  and context, catalog analysis when available, the count of saved examples
  and a compact `practice` summary (or `null` when never practiced). Example
  contents stay private. Hidden or cleared translations and their contexts do
  not appear in results or match searches.
- `log_practice` accepts 1–20 `{ phraseId, rating, errorContext? }` entries
  using FSRS-6 ratings (`again`, `hard`, `good`, `easy`). Keep `errorContext`
  (up to 200 characters) for `again` or `hard` only. The server assigns
  timestamps, schedules day-level intervals at 90% target retention and
  collapses repeat logs for the same card inside a 20-minute window
  (preserving an existing error note on `again`/`hard` if omitted). Check
  `results[i].ok` for per-entry errors. Review enables "Move to Learned
  automatically" by default for new accounts. With this setting on, a
  `learning` card whose next interval reaches 90 days moves to `learned` and
  its result has `movedToLearned: true`.
- `get_review_candidates` picks words from `learning` (never `to_learn`),
  ranking due cards by lowest recall probability first, then unpracticed
  cards. `learned` cards are out of review: pass `includeLearned: true` or
  `category: "learned"` only to revisit them on request. Filter with
  `category`, `includeLearned`, `includeNew` and `limit` (1–20). Passing
  `category: "learned"` also includes unpracticed `learned` cards
  (`counts.newLearned`).
- `get_upcoming_reviews` forecasts which practiced `learning` cards come up for
  review on future days (`learned` cards only with `category: "learned"`).
  `fromDay` and `toDay` count from
  today in `timeZone` (1 is tomorrow, up to 365), at most 90 days in one call.
  The default is the next 7 days. `days` holds card counts per date for the
  whole range, and `cards` is paged with `limit` (1–20) and `nextCursor` as
  `cursor`. `dueToday` counts cards still due today, which carry over to
  tomorrow if skipped. Cards never practiced have no review date and are not
  included.
- `get_practice_history` lists compact history (`eventId`, `rating`,
  `errorContext`, `practicedAt`) newest first for one saved `phraseId`
  (`limit` 1–20). Continue with `nextCursor` as `cursor`.
- `delete_practice_event` removes a mistaken entry by `phraseId` and
  `eventId`, then recomputes counts, `lastErrorContext` and FSRS state
  (`practice` becomes `null` when deleting the final entry).
- `get_vocabulary_stats` returns the saved total, category and source counts,
  and the catalog/custom breakdown within each category.
- `list_catalog` browses active Connected Speech cards with pronunciation
  details and your progress. Use `query` to search. Filter by `format`,
  `mechanism` or `category` (including `saved` and `unsaved`). Use the same
  filters when passing `nextCursor` as `cursor`.
- `add_catalog_phrase` saves the exact catalog `phraseId` to an optional
  `category` (default `to_learn`). Existing cards keep their progress.
  If another saved card already covers the same phrase and translation,
  this tool rejects the duplicate. Use `list_phrases` with `query` to find the saved ID.
- With the `examples` grant, use `list_examples` for all saved cards or filter
  by `phraseId` and `provider`. Continue with `nextCursor` as `cursor`.
  `save_example` takes a saved `phraseId`, `provider` and the provider's
  `externalId` (YouGlish video ID or Tatoeba audio ID). Repeat saves preserve
  existing captions and attribution. `delete_example` requires `phraseId`
  and the returned `exampleId`. Video bookmarks stay intact.
- `add_phrases` accepts 1–100 objects with `text`, optional `translation` and
  optional `context`. Set `category` alongside `phrases` to choose the
  destination for new entries. The default is `to_learn`. Different translations
  of the same text get separate cards and `phraseId` values. If one card already
  contains all the supplied comma-separated alternatives in any order, the
  import reuses its ID, category and existing example. A different example
  returns a `context_conflict` warning. The report lists each input index starting at zero.
  If DeepL is unavailable, the phrase is saved with translation pending.
- To rename a saved phrase, call `update_phrase` with `text`, `phraseId` and
  the latest `activeVersion` from `get_phrase`. Optionally include `translation`
  and `context` to edit the displayed meaning in the same request. Changing
  catalog wording creates a personal copy with your progress, meanings,
  examples and saved video links. Use the returned `phraseId` for future calls.
  To edit a translation in place, omit `text` and pass `meaningId` (such as
  `activeMeaningId` from `get_phrase`) with a translation or context. Use
  `add_phrases` to save a separate card for another translation.
- `delete_meaning` permanently removes one learner-owned translation and
  its context, leaving the card blank and blocking automatic re-translation.
  Pass `phraseId` and the `meaningId` and `version` from `get_phrase`'s
  `meaningTarget`. Shared catalog meanings are protected. Refresh the card if
  the selection or target has changed.
- `move_phrases` and `delete_phrases` accept up to 10 IDs at a time.
  Removing a catalog entry keeps it in the shared catalog. Deleting a
  personal phrase removes it permanently.
- `start_listening_practice` with `{"text":"bank"}` returns a direct listening link
  that requests playback without saving the word. Call `add_phrases`
  separately if the learner asks to save it later. A saved `phraseId`
  also requests playback. Optionally choose `provider` (`youglish` or
  `tatoeba`) and a YouGlish `accent` (`us`, `uk`, `aus` or `all`). These
  settings apply to the link only. With example access, supply `phraseId`
  and `saved: true`, or use `phraseId` and `exampleId` for one saved clip.
  Sign in to the same Unmumble account to play private examples. If the
  widget cannot use your session, open the direct link. If the browser
  blocks sound, press Play. This tool is for listening playback only; use
  `get_review_candidates` and `log_practice` for FSRS flashcard reviews.

Use a separate `OAUTH_KV` namespace for each environment. The Wrangler
configs declare this binding for automatic provisioning. If deploying with
a workflow that needs explicit namespace IDs, bind the corresponding ID in
each config before upload. OAuth uses the existing Google sign-in at
`/sign-in`. Keep discovery, registration, token exchange and `/mcp` reachable
by remote clients over HTTPS.

## Run locally

### Requirements

- Node.js 22.13 or newer
- npm

### Setup

```bash
git clone https://github.com/koreyba/Unmumble.git
cd Unmumble
npm ci
npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
npm run dev
```

Open the local URL printed by Vite. The `--local` migration command initializes
a local D1 database and does not modify the hosted preview or production
databases.

Guest mode works locally without an identity provider. See the
[Google sign-in rollout](docs/google-sign-in.md) for hosted sign-in and migration.

The standalone Trainer loads one classic script built from `lib/trainer/entry.ts`.
Both `npm run dev` and `npm run build` generate `public/trainer-core.js` at startup.
After editing its TypeScript dependencies during development, rerun
`node scripts/trainer-bundle.mjs` and reload the page. The mobile build
compiles the same entry directly into `mobile/www`.

## AI Chat activity

The shared web and mobile chat shows localized, animated captions for real work, including tool execution and exercise generation. Run `node scripts/preview-chat-activity.mjs` and open `outputs/chat-activity.html` to try the illustrations and phrases offline. See the [event and copy guide](docs/ai/design/2027-01-01-feature-chat-activity.md) and [extension instructions](docs/ai/implementation/2027-01-01-feature-chat-activity.md).

## AI Chat dictation

TinyASR v10 transcribes up to three minutes locally. Auto detects English or the
account's Native language. With Russian or Ukrainian selected, Auto also
checks for switches to and from English during dictation. TinyASR v10 takes
one language per session. The app starts a new session when it detects
a switch. Stop finishes the active session without choosing a new language
for an existing transcript. The model can still revise the open sentence.
The dictation menu offers Auto and the account's Native language. Selecting
the latter skips language detection. English profiles use English without
a menu. The interface language is independent.

The first microphone tap downloads the missing files for one or two language
packs. Edit the draft or tap the progress ring to cancel the download.
When ready, tap the microphone to start. Once all cached files pass
verification, later taps open the microphone while TinyASR loads into memory.
The browser queues the first audio frames until the recognizer is ready.
**Finish dictation** and the three-minute cutoff leave the final text in the editor.
**Stop and send** waits for the final words and submits them together with any
existing draft as one message. Audio stays on the device. Admin voice usage
covers historical hosted transcriptions only.

Run `npm run preview:dictation` for a loopback demo with a simulated account,
real speech recognition and a real microphone. Try the [settings](http://127.0.0.1:5186/settings)
and [chat](http://127.0.0.1:5186/chat). To stage common model files locally
beforehand, run `node scripts/prepare-tinyasr.mjs`. The [catalog](lib/dictation/catalog.ts)
pins the assets and [credits](public/tinyasr/v10/credits.txt) list their licenses.
See the [deployment guide](docs/ai/deployment/2026-12-29-feature-chat-dictation.md).

## Mobile app signups

The website links Android testers to [the beta guide](https://unmumble.online/beta).
Guests can also request one email when the iOS app launches. Apply
[`0050_ios_waitlist.sql`](drizzle/0050_ios_waitlist.sql) before deploying the Worker.
`POST /api/ios-waitlist` stores the address, interface language and first signup
time in D1. Repeated submissions keep the original row. No email is sent at signup.

Run `SELECT COUNT(*) FROM ios_waitlist;` in the target database to count distinct
submitted addresses. Addresses are unverified and independent of user accounts.
The [Worker tests](tests/worker/ios-waitlist.test.ts) cover deduplication and
validation. The [browser tests](tests/e2e/ios-waitlist.spec.ts) cover the form.

The [Google Play](https://commons.wikimedia.org/wiki/File:Google_Play_2022_icon.svg)
and [Apple](https://commons.wikimedia.org/wiki/File:Apple_logo_black.svg) icons
come from Wikimedia Commons.

## Beta feedback

Every application page and the standalone trainer load the small Feedback
widget. A valid report is saved to D1 first; Telegram delivery runs in the
background and cannot make the stored report disappear.

Reports may include JPEG, PNG, or WebP images up to 5 MB, limited to one optional
image per report. Images are not stored in D1: they are passed directly to Telegram on a best-effort basis.
If Telegram rejects an image, the stored text report is still sent without it.
The public endpoint is limited to 5 requests per client and 50 requests per
Worker location each minute.

Apply migrations before testing locally:

```bash
npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
```

Telegram is optional. Without its two secrets, reports remain in D1 with the
`not_configured` delivery status. To enable notifications, create a bot with
BotFather, send that bot a message, find the destination chat ID, and set both
values as Worker secrets for the target environment:

```bash
npx wrangler secret put TELEGRAM_BOT_TOKEN --config wrangler.preview.jsonc
npx wrangler secret put TELEGRAM_CHAT_ID --config wrangler.preview.jsonc
```

Use `wrangler.production.jsonc` instead when configuring production. Never put
the bot token in source code, Wrangler vars, screenshots, or logs.

### Large-list demo data

Create deterministic local-only catalog data for Library and a matching
legacy guest fixture. Practice now reads signed-in lists only.

```bash
npm run demo:seed-practice -- 200
npm run dev
```

The command always uses Wrangler's `--local` D1 database. It adds namespaced
`demo-virtual-*` rows and writes the reusable guest state to
`.wrangler/practice-demo-guest-state.json`. Remove only those fixture rows with:

```bash
npm run demo:reset-practice
```

## Self-hosting

Unmumble is a web application rather than an installable npm package. The
reference deployment uses Cloudflare Workers, static assets, and D1.

> [!IMPORTANT]
> The checked-in Wrangler files contain the maintainers' Worker names, database
> identifiers, Access audience, and domain. Replace those values before
> deploying a fork. Also review the [License](#license) section before using the
> code beyond local evaluation.

### 1. Create your Cloudflare resources

```bash
npx wrangler login
npx wrangler d1 create your-unmumble-db
```

Update `wrangler.production.jsonc` with your own:

- Worker name;
- D1 database name and ID, keeping the binding name `DB`;
- custom domain or Workers.dev preference;
- `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` for legacy Cloudflare Access sign-in.
  For direct Google sign-in, follow the [rollout guide](docs/google-sign-in.md).

### 2. Configure optional secrets

The core guest experience does not require provider secrets. To store optional
integration credentials, configure a private 32-byte base64url encryption key:

```bash
npx wrangler secret put INTEGRATIONS_ENCRYPTION_KEY \
  --config wrangler.production.jsonc
```

Never commit the encryption key or provider API keys.

### 3. Migrate and deploy

```bash
npm run build
npx wrangler d1 migrations apply your-unmumble-db \
  --remote \
  --config wrangler.production.jsonc
npx wrangler deploy --config wrangler.production.jsonc
```

The repository's `npm run deploy:*` scripts are deliberately pinned to the
maintainers' preview and production environments. Review and adapt those
safeguards before using them in a fork.

## Architecture

- **Application:** React and Next.js App Router, built for Cloudflare with
  vinext and Vite.
- **Runtime:** Cloudflare Worker serving application routes, APIs, and static
  assets.
- **Storage:** Cloudflare D1 with append-only SQL migrations.
- **Authentication:** optional Google sign-in and a server-side application
  session, with Cloudflare Access support for existing profiles.
- **Learning sources:** YouGlish and Tatoeba; DeepL is an optional signed-in
  integration.
- **Interface:** one design system (tokens, `public/ui.css`, and the React kit in
  `app/components/ui`) shared by the app and the static Trainer; see
  [`docs/ui-kit.md`](./docs/ui-kit.md).

Browser storage keeps interface and playback preferences. Phrases, examples, videos,
progress, sessions, and encrypted integration credentials are stored in D1.

## Development

- `npm run dev` — start the local development server.
- `npm run build` — create a verified production build.
- `npm test` — build the application and run the complete test suite.
- `npm run test:worker` — run D1 lifecycle tests inside the Cloudflare Workers runtime.
- `npm run test:preview` — after `npm run build`, check document caching and error recovery in Chromium against the local preview Worker.
- `npm run test:e2e` — run desktop and mobile browser journeys (chat recovery, Library/Practice workspace, navigation and theme) in Chromium.
- `npm run lint` — run ESLint.
- `npm run typecheck` — check application and test types; local media artifacts in `output/` and `outputs/` are excluded from both typechecking and linting.
- `npm run preview:chat` — open the signed-in AI Chat in a headed Chromium against the running dev server, answered by an in-memory stub backend (no Google sign-in, D1 or model needed). Options: `--mobile`, `--dark`/`--light`, a URL argument or `PREVIEW_URL`; type "fail" in a message to see a failed reply.
- `npm run db:check` — apply the SQL migrations in memory and compare the resulting schema with Drizzle.

Detailed requirements, design decisions, implementation notes, and test plans
live under [`docs/ai`](./docs/ai).

### Changing the D1 schema

The ordered SQL files in `drizzle/` define the deployed schema. The Drizzle
journal stops at 0021. Running `drizzle-kit generate` against it can recreate
existing tables and reuse an applied number.

1. Add the next four-digit SQL file after syncing the target branch. Keep
   existing files unchanged. Separate statements with `--> statement-breakpoint`.
2. Mirror the change in `db/schema.ts`. Check the upgrade with existing rows,
   including foreign key actions, and add tests for any new constraints or views.
3. Run `npm run db:check` and `npm run test:worker`. The first checks numbering,
   table and column definitions, references and named index metadata. The
   Worker tests exercise the chain against a fresh local D1 database.

## Feedback and contributing

Beta feedback and focused pull requests are welcome.

Maintained by [@koreyba](https://github.com/koreyba).

1. Search the existing
   [issues](https://github.com/koreyba/Unmumble/issues).
2. Open an issue before a large product or architecture change.
3. Keep changes focused and add or update tests for changed behavior.
4. Run `npm test` and `npm run lint` before opening a pull request.

When reporting a bug, include the affected page, expected behavior, actual
behavior, and reproduction steps. Do not include API keys, authentication
tokens, or private learning data.

## License

Unmumble is developed in public and is intended to be open source. The
repository does not yet include a license, so permission to use, modify, or
redistribute the code has not been formally granted. A license must be selected
before the project can accurately describe itself as open source.
