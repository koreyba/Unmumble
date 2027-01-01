# Unmumble for Android and iOS

The Capacitor client packages the shared React screens, trainer and language catalogs. The PWA still builds and installs independently. Mobile navigation, API transport and OTA live in `src/`. The Android project is generated from `native/android/`. The iOS project includes an Action extension and is checked in.

## Android review reminders

Settings → Notifications is available on Android builds with the ReviewReminders plugin.
It starts off. Enabling asks for Android notification access and schedules one quiet reminder
at the chosen local time on this installation. A persisted JobScheduler task fetches the same
authenticated count as the Review tab. Empty queues, unavailable counts, foreground use and
delays of an hour or more skip the reminder. Tapping opens Review. Disabling, signing out or
replacing the device session cancels pending work and dismisses the notification.

To test delivery, use a disposable Android emulator without port forwarding on 8799.
The device test replaces the local test session and serves a loopback count fixture.
Run these commands from `mobile/`.

```sh
UNMUMBLE_LOCAL=1 npm run android
(cd android && ./gradlew :app:connectedDebugAndroidTest -Pandroid.testInstrumentationRunnerArguments.class=online.unmumble.app.ReminderJobTest)
```

## AI Chat streaming

The app requests a live reply only for a chat message POST. Android and iOS forward each SSE data line as a `chatChunk` event tied to the request's `streamId`. The bridge keeps credentials in native storage. Older shells ignore the ID and return one buffered response to the same POST. Streaming requires a native upgrade. Scrolling and table layout ship with the shared screens.

## AI Chat dictation

The native shell must declare microphone access and expose `supportsDictation`.
An OTA on an older shell leaves the microphone hidden. The web view downloads the selected TinyASR files
on demand and caches them locally when storage is available. The [recognizer](../lib/dictation/recognize.js)
processes audio on the device. Microphone permission is requested when recording starts.
Only the text the user chooses to send enters the chat API.
Check grant, deny, manual stop, 30-second stop and cancellation before release.

## Build and test

Use Node 24, JDK 21, Android SDK 36 with build-tools 36.0.0, or a recent Xcode with Swift 6.1+. Install dependencies in both directories.

```sh
npm ci --ignore-scripts
npm run build
cd mobile
npm ci
npm test
../node_modules/.bin/playwright install chromium
node --test tests/browser.mjs
npm run test:pages
npm run android
(cd android && ./gradlew :app:testDebugUnitTest :app:assembleDebug)
npm run ios
```

`test:pages` compares the built website and packaged screens against the same test data. Rebuild both before running it. Include new routes in `tests/pages.spec.ts`.

Open `ios/App/App.xcodeproj` and select the same signing team for App and Translate. Both require Keychain Sharing for the session group in `Session.entitlements` and App Groups with `group.online.unmumble.app` for the verified popup. Run the app from Xcode. Use the npm scripts after changing shared screens, web assets or Android sources. A plain Capacitor sync skips the Android overlay.

## Pull to refresh

On packaged screens, drag down from the top until the refresh icon changes color and release. This reloads the current URL and fetches fresh account data. Check that the selected Practice tab survives a refresh and that scrolling, swiping a row, dragging a card and interacting with an open dialog do not trigger it.

## Android pronunciation and links

The APK supplies an English TextToSpeech adapter when Android WebView lacks speech synthesis. Capacitor loads it before both packaged and OTA pages. Check pronunciation in Library, Practice, Review and the trainer with an English system voice installed. Tapping again or leaving the app stops playback.

Add new navigable screens to `native/android/app-links.json`. The build uses this list for both the manifest and in-app navigation. Authentication, logout, APIs, owner tools and web checkout stay outside external app navigation. The local debug build uses `unmumble.test`.

The website's [assetlinks.json](../public/.well-known/assetlinks.json) lists both signing certificates for `online.unmumble.app`. Check the Play fingerprint against the **App signing key** in Play Console and the direct download against the signed APK. Keep the [preview test](../tests/preview/pwa-links.spec.ts) in sync when certificates change. For each installation channel, check that Android reports `unmumble.online` as verified and opens the requested screen without specifying a package.

```sh
adb shell pm get-app-links online.unmumble.app
adb shell am start -W -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d https://unmumble.online/practice
adb shell am start -W -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d 'https://unmumble.online/trainer?phrase=hold%20off'
```

## Account and selected text

Apply D1 migration 0031 and serve the matching Worker before testing sign-in. Only the system browser handles Google login. A same-origin approval form issues a two-minute, single-use code bound to a device-generated verifier. The app exchanges it for an independent, revocable session. Only native storage sees the session token. The app and its text action use the same device session. Signing out of the app revokes it without logging the browser out.

1. Sign in from the app and confirm the account in the browser.
2. Select English text in a supporting reader or browser. On Android use **Translate with Unmumble** in the selection overflow or Share menu. On iOS use **Share → Translate with Unmumble**. Enable the action in Edit Actions if necessary.
3. Use the moon or sun next to Close to change the popup theme. It starts with the device theme and remembers your choice on this device independently of the main app.
4. Edit the translation and save it. Check Practice → To Learn. Reopen to check duplicate detection. Undo is available only for the card just created, while its account, content, status and timestamp still match.

The native action loads a local document. It sends the selected text to the existing translation API and, for signed-in accounts, checks the term and translation against the vocabulary. It never requests the clipboard, URL or surrounding page. The selection limit is 5,000 UTF-16 units, split into requests of up to 500. Saving allows up to 240 for the original and 1,000 for the translation. A connection is required. Apps which do not share selectable plain text cannot offer this action.

## Release and rollback

Place Android signing files `android.p12` (alias `unmumble`) and `android.pass` in `~/.config/unmumble` or set `UNMUMBLE_KEYS`. The OTA key defaults to `~/.config/unmumble/ota.pem`. Alternatively set `UNMUMBLE_OTA_KEY` to a protected file path. Its public half must match the key pinned in `capacitor.config.json`. Back up signing files outside the repository. No store account or hosted update service is needed to prepare these artifacts.

```sh
# From mobile
npm run apk
npm run ota
PATH="$ANDROID_HOME/build-tools/36.0.0:$PATH" TEST_APK=1 TEST_RELEASE=1 node --test tests/*.test.mjs
```

The signed Android outputs are `release/mobile/unmumble.apk` and `release/mobile/unmumble.aab`. See the [Play checklist](GOOGLE_PLAY.md) before uploading. To rehearse locally, run the web build at the root and then `node scripts/prepare-release.mjs` from mobile. Inspect `../dist/client/mobile/v2/`. This preparation does not upload anything.

On startup the app checks `/mobile/v2/latest.json`. The release scripts verify the archive digest and signature. The native plugin verifies the signature before staging an update for the next launch. A failed boot without a ready signal within 15 seconds resets to bundled assets and blocks the failed bundle. To withdraw a working but unwanted release, rebuild and publish the last known good web revision. Use a new channel for incompatible native changes.

Starting with 0.2.2 (build 5), `selection.html` follows the signed bundle once the main app signals ready. Android reads the confirmed file from the app's private storage. iOS atomically shares the verified document with Translate through the App Group. Both check its SHA-256 against the digest compiled into the runtime and fall back to the embedded popup on rollback, an absent or damaged file, or a missing popup ready signal after three seconds. Opening a text action never fetches an update. Reopen the main app to apply a staged update, then open a fresh popup. Older binaries need one native upgrade.

New native code, bridge capabilities, plugins, permissions, application identifiers and signing-key changes require a native build. Android, iOS App and Translate use the version in [package.json](package.json) and the full Git commit count. Run `npm run ios` in `mobile/` after switching revisions and before archiving in Xcode. It regenerates the ignored `ios/version.xcconfig`. A local `ANDROID_VERSION_CODE` override applies to both platforms. A rerun of the same commit keeps its build number. Use a newer main commit for each new store upload.

## Native versions

Squash with the checked PR title. For native code, Capacitor configuration and mobile dependencies, use `fix(mobile): restore sign-in` for a patch or `feat(mobile): add dictation` for a minor release. A PR that touches both native and web code follows the native rule. Use `chore(mobile):` for versioning infrastructure and `docs:` for documentation. Keep unrelated conventional commits out of the squash body.

Shared web files, `mobile/src`, tests and Play listing changes alone stay out of native releases. For other non-native files under `mobile/`, use a non-release title. The [PR check](scripts/check-release-title.mjs) covers edits to the title too. OTA keeps its existing signed update channel.

The [Mobile version workflow](../.github/workflows/mobile-release.yml) maintains one Release Please PR starting from 0.2.3 at `f1b6f8b`. It updates the mobile package and lockfile, release manifest and [changelog](CHANGELOG.md). Review and merge that PR when ready. Decide on 1.0.0 explicitly. To request a specific version, use a `Release-As: 1.0.0` footer in a native squash commit.

Configure `RELEASE_PLEASE_TOKEN` in the main-only `mobile-release` environment. Use a fine-grained token for this repository with Contents, Issues and Pull requests set to read and write. Rotate it before expiry. The workflow reports a missing token and leaves the existing production pipeline independent.

Merging a release PR creates a tag such as `mobile-v0.2.4` and a draft GitHub Release. The Tests run for the same commit attaches the verified APK, AAB and SHA256SUMS. It uploads that AAB once and submits it to [both closed tracks](GOOGLE_PLAY.md) in one Google Play edit. `alpha` uses the email list and `group-beta` uses the Google Group. Both get the same version code and release notes. Check Publishing overview and the English and Russian release notes before merging. Publishing the GitHub draft, Play production releases and iOS signing remain manual.

Both tracks use the existing `play-alpha` environment, restricted to `main`. Google Workload Identity Federation accepts only a push to main in this repository's Tests workflow using that environment. The service account needs read access and testing releases for this app. No Google key is stored in GitHub. A change to the Play script or Tests workflow without a version bump checks read access to both tracks. Manual Tests runs never submit to Play.

If a track is missing, has a conflicting release or already has the new build while the other does not, check Publishing overview before retrying. When both tracks already contain the target release, a retry succeeds without uploading again. A failed track update or validation discards the edit. The commit refuses to restart another review.

If tag creation failed, fix the error and run **Mobile version** on main. If an upload failed, rerun the failed job in the original **Tests** run while its artifact is retained. The attachment job checks the exact tag SHA and draft status, skips identical assets and stops on conflicting checksums. The Play job verifies the merged release PR and skips an already submitted version. A newer main can block the old website deployment without invalidating the signed release artifact.

## GitHub releases

The [Tests workflow](../.github/workflows/tests.yml) runs its Mobile release job directly after validation of a push to main or a manual Tests run on main. The private environment `mobile-release` allows only the `main` branch. Store the Base64 bytes of `android.p12`, `android.pass` and `ota.pem` in `UNMUMBLE_ANDROID_P12_B64`, `UNMUMBLE_ANDROID_PASSWORD_B64` and `UNMUMBLE_OTA_KEY_B64`. The deploy step also requires `CLOUDFLARE_API_TOKEN` scoped to the production account. Keep signing keys out of preview builds.

The runner derives the Android version code from the full commit count, signs and verifies both Android outputs and the OTA archive, and retains them in Actions for 14 days. The production deployment checks the main revision and publishes the tested OTA with the site. It verifies the public manifest and ZIP afterwards. A separate Workers Builds web deployment preserves the currently signed live files while tests run. If it cannot verify those files, it stops before publishing. Database migrations and iOS device signing are separate.

## Isolated Android testing

`UNMUMBLE_STAGE=1` targets the preview Worker with package suffix `.stage`. For emulator testing use `UNMUMBLE_LOCAL=1`, a debug APK and `adb reverse tcp:8799 tcp:8799` to a local Worker at localhost:8799. Use the same variable for the mobile build and OTA signing. Only the local debug variant enables HTTP. Test environments have separate keys in the ignored `.local/` directory and never use the production OTA key.

```sh
export UNMUMBLE_LOCAL=1
npm run android
(cd android && ./gradlew :app:testDebugUnitTest :app:assembleDebug)
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
npm run ota
adb shell am start -a android.intent.action.PROCESS_TEXT -t text/plain \
  --es android.intent.extra.PROCESS_TEXT hello -p online.unmumble.app.local
```

Serve the local `release/device-test/mobile/v2/` files at `/mobile/v2/`. Check that the open screen stays unchanged during download and a cold launch applies the new UI. A modified signature must leave the existing bundle active. Use only a test key and disposable test database for failure injection.
