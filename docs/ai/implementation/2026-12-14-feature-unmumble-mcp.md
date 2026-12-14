---
phase: implementation
title: Unmumble MCP implementation
description: Remote vocabulary and practice tools
---

# Unmumble MCP implementation

The Worker routes OAuth and MCP separately from the browser API. Consent binds the connection to the signed-in subject. Each call looks up the current learner in D1. No new D1 schema.

The seven tools in `lib/mcp` use the shared vocabulary repository and mutation planner. Imports validate each row, reuse existing translations and group up to 50 distinct missing texts per DeepL request. D1 writes use at most ten distinct phrases per group. Existing state survives repeated imports. Practice returns an encoded URL and a static MCP Apps resource that hosts the regular trainer.
