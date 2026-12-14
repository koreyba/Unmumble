---
phase: design
title: Unmumble MCP design
description: Remote vocabulary and practice tools
---

# Unmumble MCP design

Route /mcp and OAuth discovery through the Worker. Use Cloudflare OAuthProvider with separate per-environment KV, application sessions for consent, stateless Streamable HTTP and the existing subject-scoped D1 vocabulary repository. Represent inline practice as an MCP Apps resource.
