# Interface language checks

- `npm run i18n:check` runs the same catalog and controller tests as the Node CI
  suite. It checks exact key sets, duplicate keys, blank values, named variables,
  English text copied unchanged into Russian, static React labels and bindings
  in the standalone trainer and feedback widget. It also checks browser priority,
  regional fallback, reset, storage failures, cross-tab changes and stale requests.
- `npm run test:e2e -- tests/e2e/interface-language.spec.ts tests/e2e/native-language-settings.spec.ts`
  exercises desktop and mobile Chromium. It loads the shipped Russian catalog,
  preserves English exercises and uses test-only translations for partial and
  empty catalogs. Signed-in tests mock the account and check the native language
  independently.

On preview open Settings, choose Русский under Interface language and reload.
Check the Library filters and player controls, then switch to English or Automatic.
With a Russian browser, Automatic selects Russian. A pending catalog shows English
and an explanatory notice. Inspect dynamic messages and narrow layouts manually
when adding a language. Static checks do not exercise every runtime branch or
assess translation quality.
