---
phase: deployment
title: AI Chat dictation — deployment
description: Optional microphone input with editable transcripts and server-selected speech recognition
---

# AI Chat dictation

## Deployment configuration

Set `DICTATION_PROVIDER=tinyasr` and `DICTATION_MODEL=tinyasr-v10` in the
local, preview and production configurations. No Workers AI binding or
inference key is needed. The microphone stays hidden on older clients that
only understand hosted dictation. Keep the existing usage table for history.

The [Worker](../../../worker/speech-model.ts) streams the allowlisted model
files from [private R2](2027-01-01-feature-speech-models.md).
Keep the public model route accessible to the
mobile WebView. For model updates, verify sizes, SHA-256 values, supported
decoder codes and license files together. No model weights go into the
application bundle.

## Verification

1. Run `npm run build` and `npm run test:preview`. The TinyASR smoke test needs
   network access to the pinned model files. It checks both one and two packs,
   then repeats dictation from the browser cache with the network disabled.
2. On preview, try English with Russian, then English with Ukrainian. In Auto
   switch languages after five seconds, switch back and compare the live draft
   with the text after Stop. Check first-use progress, cancel, retry and an
   edited draft. Confirm there is no audio POST.
3. Check microphone permissions, release on backgrounding and the three-minute
   cutoff on both [native builds](../../../mobile/README.md). Confirm that **Stop**
   and the cutoff leave a draft, while **Stop and send** submits the final text once.
   An OTA alone cannot add microphone permission to an older native shell.

## Rollback Plan

Set `DICTATION_PROVIDER` to `off` and redeploy. The route returns 503 and the next chat list refresh removes the microphone. Existing text chat continues to work.
