# Learning languages

One account can study multiple languages. The interface locale, native language,
account settings, subscription, quotas and special badge journal remain shared.
Words, meanings, review schedules, chat history, saved clips and videos, daily
goals, regular awards and league participation belong to a course.

## Request and storage model

- The language switch remembers a device default in local storage and an active
  course per tab. Trainer and chat links pin that tab. Switching reloads the
  workspace so active forms and requests cannot be moved to another course.
- The Worker validates one optional `study` code on the API and MCP endpoints.
  Legacy requests default to English. Streaming chat messages also accept the
  code in their POST body to preserve the native bridge's exact path.
  AsyncLocalStorage keeps the validated context through tool calls and writes.
  User identity always comes from authentication. No profile lookup is needed.
- Migration 0049 defaults old data to English. Phrases and chats carry the code.
  Dependents inherit it through their parent. Videos use the existing provider
  language. Small progress aggregates have composite primary keys. Phrase
  matching indexes a virtual folded key. Avoid duplicating users or histories.
- Migration and Worker rollout must be coordinated because the old write
  conflict targets change. The language branch uses a separate disposable D1.
  Remove that binding and database after the preview is retired.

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

## Another language

Add its stable code and provider capabilities in `lib/learning-language.ts`.
Review Unicode folding and word boundaries, provider language tags, dictation
packs, tutor instructions and exercise examples, then update the native clients'
supported codes. Check legacy English data, cross-language IDs and duplicate
spellings using the database, Worker and browser tests. Native popup translation
and Android reminders require an updated native build.
