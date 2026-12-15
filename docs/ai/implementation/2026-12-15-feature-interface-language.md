# Interface language

Settings lets guests and account holders choose a language for the current browser.
Automatic follows the browser's ordered language list, matching a regional tag first
and then its base language. It falls back to English. Choosing Automatic removes
`unmumble:interface-language` from local storage. A manual selection wins across
reloads and tabs. If storage is blocked it lasts for the current page.

The app renders English on the server. After hydration, React reads the same
snapshot as the standalone trainer. Only the requested non-English catalog is
fetched. A missing, empty or invalid catalog leaves the document in English.
Partial catalogs fall back to the exact English message per key. A late fetch
cannot replace a newer choice. There are no language redirects or translated
SEO pages in this change.

## Adding translations

1. For an existing language, fill in `public/locales/<code>.json`. For a new
   language, also add its BCP 47 code and endonym to `languages` in
   `public/interface-language.js`. For regional variants the first registered
   variant is the fallback when the base language has no catalog.
2. Use a flat object of English UI messages mapped to localized plain strings.
   For instance, the key for the language selector is `Interface language`.
   Match capitalization and punctuation. Omit unfinished keys. English is
   built into the UI, so no English file is fetched.
3. For new UI use `const t = useTranslate()` and `t("Settings")` in client
   components or `<Message>Settings</Message>` on a server page. For the
   trainer and feedback widget, mark static text with `data-i18n`. The
   controller binds labels, titles and placeholders when the controls mount.
   Use `uiText` when redrawing a trainer control. Keep markup out of catalogs.
4. Run the [interface language tests](../testing/2026-12-15-feature-interface-language.md).

Only translate interface copy. English phrases, captions, exercises, saved
translations, user text and AI messages retain their original content.
DeepL continues to use the account's existing native-language setting. No
database migration, account write or translation API call is needed.
