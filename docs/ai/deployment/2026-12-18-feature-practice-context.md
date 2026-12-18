---
phase: deployment
title: Independent Practice cards
description: Saved subtitle context and translation-aware vocabulary lookup
---

# Independent Practice cards

Apply 0028 to the preview database and validate the Worker. Check pending migrations and capture a production D1 recovery bookmark before applying 0028 to production. Deploy the site and verify lookup and Practice. Submit the extension afterwards.

Rollback must preserve new cards. Keep the expanded index in place when rolling back Worker code. Never recreate the text-only unique index over independent cards.
