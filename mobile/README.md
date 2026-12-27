# Unmumble for Android and iOS

The Capacitor client packages the shared React screens, trainer and language catalogs. The PWA still builds and installs independently. Mobile navigation, API transport and OTA live in `src/`. The Android project is generated from `native/android/`. The iOS project includes an Action extension and is checked in.

## Build and test

Use Node 24, JDK 21, Android SDK 36 with build-tools 36.0.0, or a recent Xcode with Swift 6.1+. Install dependencies in both directories.

```sh
npm ci --ignore-scripts
cd mobile
npm ci
npm test
../node_modules/.bin/playwright install chromium
node --test tests/browser.mjs
npm run android
(cd android && ./gradlew :app:assembleDebug)
npm run ios
```

Open `ios/App/App.xcodeproj` and select the same signing team for App and Translate. Both require Keychain Sharing for the session group in `Session.entitlements`. Run the app from Xcode. Use the npm scripts after changing shared screens, web assets or Android sources. A plain Capacitor sync skips the Android overlay.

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

The signed APK is `release/mobile/unmumble.apk`. The production web deployment script prepares the signed ZIP and manifest before uploading assets when the signing key is available. To rehearse locally, run the web build at the root and then `node scripts/prepare-release.mjs` from mobile. Inspect `../dist/client/mobile/v2/`. This preparation does not upload anything. A deployment host without a key runs web-only and will not serve new OTA assets. The release step retains the previous ZIP on persistent runners. The APK is distributed separately.

On startup the app checks `/mobile/v2/latest.json`. The native plugin verifies SHA-256 and the signature before staging an update for the next launch. A failed boot without a ready signal within 15 seconds resets to bundled assets and blocks the failed bundle. To withdraw a working but unwanted release, rebuild and publish the last known good web revision. Use a new channel for incompatible native changes. Keep the existing PWA available throughout.

New native code, plugins, permissions, the embedded text action, application identifiers and signing-key changes require a native build. Bump Android versionCode (default 4 or set ANDROID_VERSION_CODE) and both iOS target versions when releasing a new binary.

## Isolated Android testing

`UNMUMBLE_STAGE=1` targets the preview Worker with package suffix `.stage`. For emulator testing use `UNMUMBLE_LOCAL=1`, a debug APK and `adb reverse tcp:8799 tcp:8799` to a local Worker at localhost:8799. Use the same variable for the mobile build and OTA signing. Only the local debug variant enables HTTP. Test environments have separate keys in the ignored `.local/` directory and never use the production OTA key.

```sh
export UNMUMBLE_LOCAL=1
npm run android
(cd android && ./gradlew :app:assembleDebug)
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
npm run ota
adb shell am start -a android.intent.action.PROCESS_TEXT -t text/plain \
  --es android.intent.extra.PROCESS_TEXT hello -p online.unmumble.app.local
```

Serve the local `release/device-test/mobile/v2/` files at `/mobile/v2/`. Check that the open screen stays unchanged during download and a cold launch applies the new UI. A modified signature must leave the existing bundle active. Use only a test key and disposable test database for failure injection.
