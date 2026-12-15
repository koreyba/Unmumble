# Interface language

Settings lets guests and account holders choose a language for the current browser.
Automatic follows the browser's ordered language list, matching a regional tag first
and then its base language. It falls back to English. Choosing Automatic removes
`unmumble:interface-language` from local storage. A manual selection wins across
reloads and tabs. If storage is blocked it lasts for the current page.

React renders English on the server from `locales/en.json`. The app and standalone
trainer use the same controller in `public/interface-language.js`. It loads the
requested translation and, for nonempty translations, reads the English catalog
once to match fixed controls in the original HTML. The directory link at
`public/locales` lets Vite serve and package the same files at `/locales/`.
Missing or invalid catalogs leave the document in English. A missing key falls
back to English and a late response cannot replace a newer choice.

## Adding translations

1. Add each new label to `locales/en.json` under a stable ID such as
   `settings.interfaceLanguage`. Add the same ID in Russian and each other
   released catalog. Keep plain text and named placeholders such as `{title}`.
2. In React use `const t = useTranslate()` and `t("nav.settings")`, or
   `t("chat.actionsFor", { title })`. Server pages use `<Message id="nav.settings" />`.
   In the trainer and feedback widget, mark the element owning the English text
   with `data-i18n`. The controller binds that text, accessible labels, titles and
   placeholders at mount. Use `setTrainerLabel` for changing player status.
   Match the English source exactly. Reuse an existing ID for identical copy.
3. For a new language, add its BCP 47 code and native name to `languages` in
   `public/interface-language.js` and create `locales/<code>.json` with the full
   set of IDs. The eight pending languages may remain empty until their first
   translation. Remove each released code from `pending` in `tests/locales.test.mjs`.
4. Run `npm run i18n:check` and the [browser tests](../testing/2026-12-15-feature-interface-language.md).

Only translate interface copy. English phrases, captions, exercises, saved
translations, user text and AI messages retain their original content.
DeepL continues to use the account's existing native-language setting. No
database migration, account write or translation API call is needed.
