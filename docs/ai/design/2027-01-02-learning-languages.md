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
- Migration 0050 defaults old data to English. Phrases and chats carry the code.
  Dependents inherit it through their parent. Videos use the existing provider
  language. Small progress aggregates have composite primary keys. Phrase
  matching indexes a virtual folded key. Avoid duplicating users or histories.
- Migration 0051 adds twelve shared German presets. The partial index on
  language and folded text supports listing and lookup without indexing
  private cards twice. Only saved cards require per-learner state.
- Migration and Worker rollout must be coordinated because the old write
  conflict targets change. The language branch uses a separate disposable D1.
  Remove that binding and database after the preview is retired. Follow the
  [cutover and recovery plan](../deployment/2027-01-02-learning-languages.md)
  before upgrading production or shared preview.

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
