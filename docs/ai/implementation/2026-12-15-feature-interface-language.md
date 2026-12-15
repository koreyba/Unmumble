# Interface language

Settings lets guests and account holders choose a language for the current browser.
Automatic follows the browser language preferences, including regional matches,
with English as the fallback. A manual choice writes a site-wide `unmumble_ui`
cookie for one year and mirrors it to `unmumble:interface-language` in local
storage for cross-tab updates. Automatic clears both. When upgrading an existing
browser, the controller migrates its local preference before the body is parsed.
It reloads once if the previously selected language differs from the HTML and
the new cookie was accepted. Browsers that block cookies can still switch locally,
but the server cannot see their choice on the next request.

The server reads the cookie or the weighted `Accept-Language` header and selects
a catalog in `lib/interface-locale.ts`. HTML is private and revalidated on every
navigation. The React layout supplies the selected messages for both initial
rendering and hydration. The shared controller in `public/interface-language.js`
reuses that catalog for static controls. The standalone trainer loads matching
labels through `/trainer-labels.js` before rendering its navigation.

A live switch keeps the previous labels while loading the next catalog from
`/locales/`. The directory link `public/locales` points to the same source files.
Missing or invalid catalogs fall back to English. A missing key falls back to
English and a late response cannot replace a newer choice.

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
   set of IDs. If a translation is naturally identical to the English original,
   allow that ID for that locale in `tests/locales.test.mjs`.
4. Run `npm run i18n:check` and the [browser tests](../testing/2026-12-15-feature-interface-language.md).

Only translate interface copy. English phrases, captions, exercises, saved
translations, user text and AI messages retain their original content.
DeepL continues to use the account's existing native-language setting. No
database migration, account write or translation API call is needed.
