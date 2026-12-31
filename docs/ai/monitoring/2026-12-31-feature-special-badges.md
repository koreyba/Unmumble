---
phase: monitoring
title: Special badges operations
description: Diagnose missing awards and repeated celebrations without exposing private data
---

# Monitoring and recovery

Use Worker logs and the Owner account history. Limit diagnostics to the affected account. Keep private reasons, account identifiers, message text and audio out of telemetry.

| Symptom | Check | Recovery |
| --- | --- | --- |
| Ordinary Progress loads but special badges fail | Badge API status, D1 migration state and `Special badge reconciliation failed` warnings | Verify the [deployment](../deployment/2026-12-31-feature-special-badges.md), then refresh Progress. Automatic eligibility is recalculated. |
| A grant appears in the collection without a celebration | Client support, visibility, another tab, acknowledgement or a recent correction | Return to Progress after the 60-second lease expires. Only pending grants can be reclaimed. |
| A celebration repeats | Compare event IDs. One ID can replay if the app closed before acknowledgement. | Check failed acknowledgements. Never issue another award to retry presentation. |
| A counted badge looks wrong | Compare active occurrences and dated corrections in the Owner panel | Revoke only the mistaken occurrence. Reissue an incorrectly withdrawn award using its history entry. |

A correction stays in the journal. Future notification delivery must have its own cursor, deduplicate by event ID and suppress revoked awards. There is no notification sender or queue to operate in this release.
