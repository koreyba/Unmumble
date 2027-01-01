#!/usr/bin/env bash
set -euo pipefail

# Slow Azure mirrors can keep transferring fonts without triggering APT's timeout.
# Prefer the runner's Ubuntu archive just for this install, keeping Azure as fallback.
# https://github.com/actions/runner-images/issues/14823
mirrors=/etc/apt/apt-mirrors.txt
if [[ ${RUNNER_ENVIRONMENT:-} == github-hosted && -f "$mirrors" && ! -e "$mirrors.playwright" ]] &&
   grep -Eq '^https?://azure\.archive\.ubuntu\.com/ubuntu/[[:space:]]+priority:1$' "$mirrors" &&
   grep -Eq '^https://archive\.ubuntu\.com/ubuntu/[[:space:]]+priority:2$' "$mirrors"; then
  sudo sed -i.playwright -E 's#^(https://archive\.ubuntu\.com/ubuntu/[[:space:]]+)priority:2$#\1priority:0#' "$mirrors"
  trap 'sudo mv "$mirrors.playwright" "$mirrors"' EXIT
fi

./node_modules/.bin/playwright install --with-deps "$@" chromium
