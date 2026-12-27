#!/usr/bin/env bash
set -euo pipefail

if [[ "${UNMUMBLE_LOCAL:-}" == 1 ]]; then echo "Local builds use debug signing only" >&2; exit 1; fi
keys="${UNMUMBLE_KEYS:-$HOME/.config/unmumble}"
tools="${ANDROID_HOME:?Set ANDROID_HOME}/build-tools/${BUILD_TOOLS_VERSION:-36.0.0}"
[[ -f "$keys/android.p12" && -f "$keys/android.pass" ]] || {
  echo "Missing Android signing files in $keys" >&2
  exit 1
}
if [[ "${1:-}" != --sign-only ]]; then
  (cd android && ./gradlew :app:assembleRelease :app:bundleRelease --console plain)
fi
out=release/mobile
if [[ "${UNMUMBLE_STAGE:-}" == 1 ]]; then out=release/stage/mobile; fi
mkdir -p "$out"
"$tools/zipalign" -f -p 4 android/app/build/outputs/apk/release/app-release-unsigned.apk release/aligned.apk
"$tools/apksigner" sign --ks "$keys/android.p12" --ks-key-alias unmumble \
  --ks-pass "file:$keys/android.pass" --v4-signing-enabled false \
  --out "$out/unmumble.apk" release/aligned.apk
"$tools/apksigner" verify --verbose "$out/unmumble.apk"
jarsigner -keystore "$keys/android.p12" -storetype PKCS12 -storepass:file "$keys/android.pass" \
  -signedjar "$out/unmumble.aab" android/app/build/outputs/bundle/release/app-release.aab unmumble
jarsigner -verify -keystore "$keys/android.p12" -storetype PKCS12 -storepass:file "$keys/android.pass" \
  "$out/unmumble.aab" unmumble
