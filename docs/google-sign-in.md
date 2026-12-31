# Google sign-in rollout

Unmumble uses a Google web OAuth client for the system browser on both web
and mobile. MCP authorization and the extension return to the same web app.
The Worker issues the existing Unmumble session cookie. Google tokens are
used only during the exchange.

## Configure each environment

1. Apply D1 migrations through `0046_google_sign_in.sql` before deploying
   this Worker. Preview deployments run migrations automatically. Apply the
   production migration separately. It adds a nullable, unique Google subject
   and an email lookup index. Existing IDs and sessions stay in place.
2. Use separate Google Cloud projects for testing and production. Configure a
   **Web application** client with only `openid email profile` and the exact
   redirect URI. For production use `https://unmumble.online/auth/google/callback`.
   For stage use `https://unmumble-preview.koreybadenis.workers.dev/auth/google/callback`.
   A PR preview needs its exact HTTPS host registered in the test project and
   bound to the corresponding Worker version. Use a stable preview alias when
   version uploads generate a new hostname. Do not register a wildcard.
3. Keep the existing Cloudflare Access application on `/login` for now.
   Add the exact path `/auth/google/legacy` on the same host to that application,
   preserving its Google identity provider, audience and policy. Keep
   `/auth/google/start` and `/auth/google/callback` accessible to the browser.
   Preserve any separate restrictions on branch previews.
4. Configure server-side Worker bindings independently on each target.
   Set `GOOGLE_AUTH_ORIGIN` to the **exact single HTTPS origin** without a
   trailing slash or path. Set `GOOGLE_CLIENT_ID` and store
   `GOOGLE_CLIENT_SECRET` as a Worker secret. Use persistent bindings across
   Worker deployments, for example encrypted Worker secrets for all three.
   Never inject them into a frontend build. Keep `ACCESS_TEAM_DOMAIN` and
   `ACCESS_AUD` for legacy proof. The secret also protects the ten-minute
   sign-in cookie. Rotating it cancels unfinished sign-ins.

## Pilot and switch

With those bindings and `GOOGLE_AUTH_MODE` unset or `pilot`, direct sign-in is
available on `/auth/google/start` only on the configured host. The URL is
public on that host. Anyone allowed by the Google client can sign in or
register. The existing `/login` path uses Access and directs linked accounts
to Google to prove the same Google subject.

Other Access-protected branch previews share stage D1 and have no registered
Google callback. A branch can resume an already-linked original Access profile
only with the dedicated preview audience, exact user ID and email, and a
matching Google identity confirmed by Access. This leaves the profile and
Google link unchanged. New Google-only profiles, stable stage and production
are excluded. If the preview Access application or Worker name changes,
update the explicit audience and host check in `lib/access-session.ts`.

Test the version preview, stable stage (also the stage mobile host) and then
production independently. Each successful test writes a real profile or link
to that environment's D1 database. Test on a dedicated profile first.

- Sign in through the old flow, save a card, then open
  `/auth/google/start?returnTo=%2Flibrary` in the same browser. Check the
  previous account ID, progress and an existing session on another device.
- In a fresh browser, test an unlinked old profile. The confirmation page
  explains why Cloudflare Access is needed once. Use the same Google account.
  A verified email alone never grants access. Ambiguous or conflicting links
  stop the sign-in. Investigate them separately without merging by email.
- Sign out and sign in again, sign up a new user, cancel a sign-in and
  switch profiles. Confirm the new user receives a separate, empty library.
- Set `GOOGLE_AUTH_MODE=primary` on that host, then remove only its exact
  `/login` destination from Access. Leave `/auth/google/legacy` protected.
  Check the ordinary login button goes straight to Google. Verify the
  system browser approval and account switch in the mobile app, the
  extension return, MCP consent and sign-out. Repeat on the next environment
  only after the current one passes.

## Roll back

Restore Access on the exact `/login` destination first and return the mode
to `pilot`. Keep this Worker, the Google bindings and the additive migration.
Unlinked accounts can use Access as before. Linked profiles and new Google
accounts still require Google proof. If Google is unavailable, existing
Unmumble sessions remain usable, but new sessions for these accounts must
wait. Deploying a pre-migration binary can create duplicate profiles.
