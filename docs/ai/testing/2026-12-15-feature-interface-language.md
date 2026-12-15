# Interface language checks

- `node --test tests/interface-language.test.mjs tests/guest-access.test.mjs`
  checks browser priority, regional fallback, changes across tabs, reset,
  unavailable storage, catalog format, incomplete catalogs, stale requests
  and public access to the controller and catalogs.
- `npm run test:e2e -- tests/e2e/interface-language.spec.ts tests/e2e/native-language-settings.spec.ts`
  runs on desktop and mobile Chromium. Test-only dictionaries exercise all
  primary screens, the player and feedback while preserving English phrases.
  The signed-in case mocks the account and checks for unwanted writes to
  the native-language API.

For a manual preview check, open Settings and choose a language other than
English. Reload and verify the saved choice, then return to Automatic. Until
translations ship, the fallback notice and English text are expected.
