#!/usr/bin/env bash
set -euo pipefail

keys="${UNMUMBLE_KEYS:-$HOME/.config/unmumble}"
tools="${ANDROID_HOME:?Set ANDROID_HOME}/build-tools/${BUILD_TOOLS_VERSION:-36.0.0}"
test -f "$keys/android.p12" && test -f "$keys/android.pass" || {
  echo "Missing Android signing files in $keys" >&2
  exit 1
}
(cd android && ./gradlew :app:assembleRelease --console plain)
out=release/mobile
if [[ "${UNMUMBLE_STAGE:-}" == 1 ]]; then out=release/stage/mobile; fi
if [[ "${UNMUMBLE_LOCAL:-}" == 1 ]]; then echo "Local builds use debug signing only" >&2; exit 1; fi
mkdir -p "$out"
"$tools/zipalign" -f -p 4 android/app/build/outputs/apk/release/app-release-unsigned.apk release/aligned.apk
"$tools/apksigner" sign --ks "$keys/android.p12" --ks-key-alias unmumble \
  --ks-pass "file:$keys/android.pass" --v4-signing-enabled false \
  --out "$out/unmumble.apk" release/aligned.apk
"$tools/apksigner" verify --verbose "$out/unmumble.apk"
