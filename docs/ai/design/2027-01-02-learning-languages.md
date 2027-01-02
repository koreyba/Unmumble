# Learning languages

One account can study multiple languages. The interface locale, native language,
account settings, subscription, quotas and special badge journal remain shared.
Words, meanings, review schedules, chat history, level, tutor word mixing,
saved clips and videos, daily goals, regular awards and league participation
belong to a course.

## Request and storage model

- The language switch remembers a device default in local storage and an active
  course per tab. Trainer and chat links pin that tab. Android reminders
  open the course used to count due cards. Switching reloads the
  workspace so active forms and requests cannot be moved to another course.
- The Worker validates one optional `study` code on the API and MCP endpoints.
  Legacy requests default to English. Streaming chat messages also accept the
  code in their POST body to preserve the native bridge's exact path.
  AsyncLocalStorage keeps the validated context through tool calls and writes.
  User identity always comes from authentication. No profile lookup is needed.
- On sign-in, a validated study hint excludes the course from native language
  detection for new accounts. Existing accounts keep their saved preference.
  A guest save returns to the original course, including on mobile.
- Chat preferences use the JSON column introduced in migration 0049. Legacy
  English keys stay at the root. Other courses use their own key in that
  document. A single JSON patch preserves concurrent updates to other fields
  and courses. Generation reads the preference in the existing user join.
- Migration 0051 adds English defaults and temporary lookup indexes.
  Phrases and chats carry the language. Dependents inherit it from their
  parent. Videos use their existing provider language. English writes use
  guarded upserts compatible with both key layouts.
- Migration 0052 replaces the temporary indexes, scopes the unique keys
  and adds twelve shared German presets. Only the small progress aggregates
  are rebuilt. Each learner keeps one account and one activity history.
- The server evaluates `STUDY_<CODE>` for each additional course. The
  existing session response lists available languages for this account or
  guest. Older responses imply English only. The Worker also enforces access
  on every course request including chat bodies and MCP. A disabled course
  stays separate even when a client resumes an old draft.
  Follow the [rollout plan](../deployment/2027-01-02-learning-languages.md).

## Shared controls and pronunciation

- The header and all three settings fields use `LanguagePicker`. The native
  language field enables search. Course choices come from the registry.
- Set `pronunciation.locale` and `pronunciation.preferredVoices` in the same
  registry. Every course uses the player in `lib/phrase-speech.ts`. Practice,
  Review and Library use `PhraseSpeakButton`. The standalone trainer bundles
  the same player and keeps its caption controls. Pronunciation needs no
  server synthesis or voice settings query. Existing progress writes stay
  scoped to the current course.
- Android forwards the same locale to its installed speech engine when Web
  Speech is absent. Older Android bridges only support English. Availability
  depends on device voices. The separate `chatAudio` option controls Kokoro.

## Library and home

The German home examples come from the same list as the Library seed in
`lib/catalog/german.ts`. The named examples supply
the home selection and the guest previews. Review uses five fixed examples,
independent of how many phrases appear on the home page.
The links pin the current study language. Loading home reads no catalog rows.
Guests and members share the same header switch. English is the default
regardless of interface language. The browser remembers an explicit choice
across sign-in and sign-out. The header and Settings use
`courseSwitchTarget` to decide whether the page supports a switch and what
to reopen. Practice carries the visible tab even when the new list is empty.
Chat opens the other course’s own history. Single videos, listening links,
pending saves, tours and unrelated pages have no switch.
The public catalog and previews follow the selection. Saving still requires
sign-in, and existing tabs retain their course and pending saves.

For another simple collection, assign stable IDs, mark its home examples and
register that selection in `HomeFocus`. Generate the seed with
`phraseCatalogSql` in `scripts/generate-phrase-catalog.mjs` and add it as a new
migration. Never reassign existing IDs. The `catalog` flag controls Library
access. The `connectedSpeech` flag enables phonetic filters and multiple
formats for annotated collections. Plain collections use the shared lexicon
format and skip mechanism joins. Guided tours have their own `tours` flag.

## Another language

Add its stable code and provider capabilities in `lib/learning-language.ts`.
Review Unicode folding and word boundaries, provider language tags, dictation
packs, tutor instructions and exercise examples, then update the native clients'
supported codes. Check legacy English data, cross-language IDs and duplicate
spellings using the database, Worker and browser tests. Native popup translation
and Android reminders require an updated native build.
