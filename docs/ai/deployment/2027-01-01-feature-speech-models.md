---
phase: deployment
title: Local chat speech model releases
description: Publish immutable TinyASR and Kokoro files to private R2 and check daily Worker limits
---

# Chat speech model delivery

The private R2 Standard bucket `unmumble-speech-models` is shared by production
and preview. Leave r2.dev and custom domains disabled. The public
[Worker](../../../worker/speech-model.ts) serves only the
[release manifest](../../../worker/speech-catalog.ts) under
`/tinyasr/v10/assets/` and `/kokoro/v1/assets/`. The bucket holds release
bytes only. Keep user text, microphone recordings and generated clips out of R2.

| Release | Objects | Bytes |
| --- | ---: | ---: |
| TinyASR v10 including the existing WASM, VAD and language detector | 41 | 1,361,187,466 |
| Kokoro v1.0 FP32 in 39 ordered parts, 28 English voices and 10 Misaki files | 77 | 368,444,206 |
| English MP3 previews generated from the same model | 28 | 880,236 |

The [Kokoro catalog](../../../lib/kokoro/assets.ts) pins byte counts and
SHA-256 digests. The publisher checks the 325,532,232-byte ONNX graph before
splitting it. Each part is at most 8 MiB. Keep
[TinyASR credits](../../../public/tinyasr/v10/credits.txt) and
[Kokoro licenses](../../../public/kokoro-licenses.html) with the app.

## Release checks

1. Use the repository Node version, `npm ci --ignore-scripts` and curl. For
   remote operations check the Unmumble account with `npx wrangler whoami`.
   Confirm free storage headroom before adding a release. The initial data
   occupies 1,730,511,908 bytes.
2. Run `node scripts/speech-models.mjs prepare` to validate the pinned sources
   in ignored `outputs/`. Run `node scripts/speech-models.mjs publish` only
   for a new release. It verifies all selected files locally, writes by SHA
   key and re-downloads every remote object for size and digest checks.
   `node scripts/speech-models.mjs verify` checks the remote bytes without
   uploading. If upstream files disappear, `node scripts/speech-models.mjs restore`
   recovers the verified files from private R2 to `outputs/`.
   Each command accepts a final `tinyasr`, `kokoro` or `demos`
   argument to narrow its scope. The 28 reproducible preview inputs are in
   `scripts/kokoro-demos/`. Generate candidates with
   `node scripts/kokoro-smoke.mjs --demos` and review them before pinning.
3. Run `npm run db:check`, `npm run test:worker`, `npm run build` and
   `npm run test:preview`. The latter seeds an isolated local D1 and R2
   under `outputs/preview-bindings/` with the verified TinyASR fixture set.
   If a pinned GitHub download fails, the fixture loader tries the public
   Unmumble route and verifies the same digest. CI needs no R2 credentials.
   Check the bundle and bindings locally with
   `npx wrangler deploy --dry-run --config wrangler.production.jsonc`.
4. Preview deployments apply D1 migrations automatically. **Apply 0047 and
   0048 before the production rollout.** Production CI does not migrate D1.
   Review `npx wrangler d1 migrations list DB --remote --config wrangler.production.jsonc`
   and apply the reviewed migrations with
   `npx wrangler d1 migrations apply DB --remote --config wrangler.production.jsonc`.
5. Check GET, HEAD, byte ranges, offline playback and the old TinyASR URLs.
   Verify cache hits and CPU on the deployed custom domain. Local timings
   include simulated storage and do not measure billed CPU.

## Browser acceptance

Record **passed**, **failed** or **not run** for each check against the same
commit. A successful CI run or a reachable preview URL alone leaves step 3
unverified.

1. **Built app.** Run `npm run build` then
   `npm run test:preview -- tests/preview/kokoro.spec.ts`. Check the first
   WASM and model requests with the local sign-in fixture. The test stops
   the first model part deliberately and expects **Resume download**.
2. **Local FP32.** With Playwright Chromium and the 77 verified files in
   `outputs/kokoro/v1/assets/`, run
   `KOKORO_LOCAL_FP32=1 npm run test:preview -- tests/preview/kokoro.spec.ts`
   for the full chat flow through replay. `node scripts/kokoro-smoke.mjs`
   separately checks cancellation, resume, two voices and removal.
   Both use local fixtures without live AI or R2 calls.
3. **Branch preview.** Open the PR's preview for that commit, sign in normally
   and open a saved listening passage. Try a sample, start the download, cancel
   after a complete part, resume, play the passage and reopen it from cache.
   With the model installed, request a new passage. Synthesis should start
   automatically and playback should wait for a click. Cancel, reload and
   check that synthesis stays stopped. Start it manually and choose **Listen now**.
   When generation finishes, the timeline should appear without restarting playback.
   If it fails, record the first failed path, status and retained byte count.
   A sign-in redirect or 401/403 on `/assets/*.wasm` can leave zero bytes and
   no Resume button. For `/kokoro/v1/assets/*` check 429/503 and `Retry-After`.
   Omit cookies, login URLs and chat content from reports.

## Cost controls

| Environment | Kokoro including previews | TinyASR |
| --- | ---: | ---: |
| Production | 12,000/day | 3,000/day |
| Preview | 4,000/day | 1,000/day |

A cache miss first passes a 360 requests/minute per-family IP limiter at the
edge. A single conditional D1 write then reserves one GET attempt, including
failed reads. Counters reset by UTC date. Cache hits, HEAD and preflight
skip both D1 and R2. If D1 fails, a miss returns 503. At the limit a miss
returns 429 with Retry-After. Existing cached bytes remain available.

Search Worker logs for `speech_model_quota` at 70%, 85%, 95% and 100%.
These are per-family daily log events. The account billing alert is separate.
Inspect counters with
`SELECT day, reads FROM speech_model_quota ORDER BY substr(day, -10) DESC LIMIT 14`.

The two Workers reserve at most 620,000 reads over 31 days. Other buckets,
operator commands, Workers requests, storage and D1 usage have separate costs.
Monitor the account totals against [R2 Standard pricing](https://developers.cloudflare.com/r2/pricing/),
[Workers limits](https://developers.cloudflare.com/workers/platform/limits/)
and [D1 quotas](https://developers.cloudflare.com/d1/platform/pricing/).
The route cap cannot enforce a billing ceiling across the account.

## Rollback

Keep the previous versioned paths and SHA keys while any installed client
depends on them. Roll back to the last compatible Worker and manifest together.
Preserve both additive migrations and the model bucket. For an isolated
artifact failure republish only the verified affected release group. Never
replace a public immutable URL with different bytes. For a new release add
a versioned path and keep serving previous paths through the transition.
