---
phase: monitoring
title: Unmumble subscriptions — monitoring
description: Provider-independent plans, access, quotas and owner support for Unmumble
---

# Subscriptions

## Key Metrics

Track accepted and denied actions per metric, upstream errors, grace entries and expirations. Compare monthly usage against provider invoices before fixing prices.

## Monitoring Tools

Use existing Worker request logs, D1 aggregates and the per-user audit history. This release adds no external telemetry service.

## Logging Strategy

Audit actor, target, time, action and reason. Keep secrets, selected text, prompts, emails and billing payloads out of operational logs and URLs. Enter no sensitive information in reasons.

## Alerts & Notifications

Before launch add alerts for sustained 503 responses, abnormal denial rates and divergence between recorded usage and vendor cost.

## Dashboards

Use the owner page for individual support. Use the future provider dashboard for payment status, tax documents and refunds.

## Incident Response

Check mode, source expiry, overrides, reset boundary and audit history. Disable enforcement during a widespread access incident. Reconcile billing state at the provider before issuing a manual correction.

## Health Checks

Check anonymous denial, a Free account, temporary Pro access and immediate fallback after revocation. Verify that settings and vocabulary remain accessible.
