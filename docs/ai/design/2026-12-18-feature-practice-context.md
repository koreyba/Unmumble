---
phase: design
title: Independent Practice cards
description: Saved subtitle context and translation-aware vocabulary lookup
---

# Independent Practice cards

```mermaid
flowchart LR
  Extension --> Lookup
  Extension --> Save
  Practice --> Save
  MCP --> Save
  Lookup --> Match
  Save --> Match
  Match --> D1
```

Compare alternatives within one card after Unicode normalization, whitespace folding and lowercasing. A subset matches, a partial overlap allows a separate save. Never merge unrelated cards. Context is not part of identity. Share comparison with guest storage.

POST /api/phrases/lookup returns only the account-scoped match status. Verify the decision again during save. The custom uniqueness index includes the translation key. Keep original IDs for selected translations and use separate progress rows for extra translations. Recheck the read snapshot before writing. Retain compatibility with shared catalog rows and hidden translations.
