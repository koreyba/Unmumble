---
phase: deployment
title: Unmumble MCP deployment
description: Remote vocabulary and practice tools
---

# Unmumble MCP deployment

Deploy the Worker with a separate OAUTH_KV binding per environment. Verify discovery, OAuth callback through /login, and one isolated learner account on preview before production.

On preview check the 401 challenge, the resource metadata at `/.well-known/oauth-protected-resource/mcp`, the callback from the actual client, then list tools and exercise a temporary phrase. Test the direct link and embedded view separately. Roll back by restoring the previous Worker version. Vocabulary edits persist in D1.
