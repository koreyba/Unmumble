---
phase: design
title: Unmumble MCP design
description: Remote vocabulary and practice tools
---

# Unmumble MCP design

Route /mcp and OAuth discovery through the Worker. Use Cloudflare OAuthProvider with separate per-environment KV, application sessions for consent, stateless Streamable HTTP and the existing subject-scoped D1 vocabulary repository. Represent inline practice as an MCP Apps resource.

The detail query shares the Practice selection rules and catalog analysis mapper. It reads the active meaning independently of the page and counts examples without selecting their text or identifiers for the client. Aggregate progress by status and source to avoid counting the same phrase once per meaning. Bound search pages by match rank, date and phrase ID. Apply the import category inside the progress upsert so concurrent progress changes are preserved.
