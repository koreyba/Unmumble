---
phase: planning
title: Unmumble subscriptions — planning
description: Provider-independent plans, access, quotas and owner support for Unmumble
---

# Subscriptions

## Milestones

1. Agree on capabilities, billing boundary and pre-launch defaults.
2. Build the store, policy, usage checks, owner operations and local simulator.
3. Integrate clients and verify expiry, concurrency and rollback.

## Task Breakdown

- [x] Record product decisions and provider shortlist.
- [x] Verify lifecycle and quota behavior against D1.
- [x] Integrate Worker, translations, AI, MCP and YouGlish.
- [x] Deliver Settings, a local plan picker and the owner directory with account-specific support tools.
- [x] Run regression checks and review rollout constraints.

## Dependencies

Existing authenticated subjects, D1 migrations, Worker routing and the current application session. The local simulator requires no vendor credentials.

## Timeline & Estimates

One implementation branch before provider onboarding. A separate release will add a real adapter and customer portal after provider selection.

## Risks & Mitigation

Default to existing access. Test with artificial accounts, then observe usage before setting prices or enforcing limits. Keep provider actions separate from gifts.

## Resources Needed

Local Worker and D1, browser, test accounts and owner subject. No live checkout or production writes.
