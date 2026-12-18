import { storageKey } from "../vocabulary/card-match.ts";
import { normalizeVocabularyTarget } from "../vocabulary/contracts.ts";
import {
  personalMeaningJoin, practiceContext, practiceTranslation,
} from "../vocabulary/edit-practice-phrase.ts";
import { createVocabularyMutationPlanner, VocabularyMutationPlanError } from "../vocabulary/mutations.ts";
import { planCard, readPracticeCards } from "../vocabulary/practice-cards.ts";
import { sha256Hex } from "./tool-trace.ts";

function conflict(): never {
  throw new VocabularyMutationPlanError("The target card changed.", "conflicting_changes");
}

// Only change sets are proposed now. A pending pre-change-set meaning write
// has no card-aware target and must be proposed again before it can run.
async function rejectLegacyWrite(): Promise<never> {
  return conflict();
}

type Planner = ReturnType<typeof createVocabularyMutationPlanner>;
type ProposedItem = { text: string; context?: string };
export type AiCardPlanner = Omit<Planner, "planChangeSet"> & {
  planChangeSet(...args: [...Parameters<Planner["planChangeSet"]>, proposedItems?: ProposedItem[]]):
    ReturnType<Planner["planChangeSet"]>;
};

export function createAiCardPlanner(db: D1Database): AiCardPlanner {
  const base = createVocabularyMutationPlanner(db);

  return {
    ...base,
    planAddEntries: rejectLegacyWrite,
    planAddEntry: rejectLegacyWrite,
    planAddMeaning: rejectLegacyWrite,
    planUpdateMeaning: rejectLegacyWrite,
    async planChangeSet(userId, input, proposedItems) {
      const plan = await base.planChangeSet(userId, input);
      const { actions } = plan.canonicalArgs;
      const preview = "changes" in input;
      // Meaning tuples store an ID only. Resolve against the confirmed wording
      // so a rename since the preview cannot attach a translation to another word.
      const items = preview ? plan.publicItems : proposedItems;
      if (!items || items.length !== actions.length) conflict();
      const cards = await readPracticeCards(db, userId, items.map(item => item.text));
      const selected: [string | null, boolean, string, string][] = [];
      const seen = new Set<string>();
      const bulk: typeof actions = [];
      const statements: D1PreparedStatement[] = [];
      const expected: { phraseId: string; translation: string; context: string }[] = [];
      const keys: [string, string][] = [];
      for (const [index, action] of actions.entries()) {
        const { text, context: shownContext = "" } = items[index];
        const key = normalizeVocabularyTarget(text);
        const group = cards.filter(card => normalizeVocabularyTarget(card.text) === key);
        const source = group.find(card => card.id === action[1]);
        const ambiguous = group.filter(card => card.status !== "pick").length > 1;
        if (action[0] === "state") {
          if (!source) conflict();
          if (ambiguous && preview && input.changes.some(change =>
            change.action === "change_state" && normalizeVocabularyTarget(change.text) === key)) {
            throw new VocabularyMutationPlanError("Specify one card.", "ambiguous_meaning");
          }
          bulk.push(action);
          continue;
        }
        // Every card write snapshots its whole spelling group. Two writes to
        // the same group must be confirmed separately.
        if (seen.has(key)) conflict();
        seen.add(key);
        const translation = action[0] === "add" ? action[5] ?? ""
          : action[0] === "meaning+" ? action[4] : action[8];
        const cardKey = storageKey(translation);
        if (translation && !cardKey) conflict();

        if (action[0] === "meaning~" || (action[0] === "add" && !action[3])) {
          // Keep the existing batched inserts for brand-new words and the
          // optimistic checks for explicit edits, plus the custom card key.
          if (action[0] === "meaning~") {
            if (ambiguous || !source || source.translation !== action[6] || source.context !== action[7]
              || source.meaningId !== (action[5] === "personal" ? action[4] : null)) conflict();
            expected.push({ phraseId: source.id, translation, context: action[10] });
          }
          keys.push([action[1], cardKey]);
          bulk.push(action);
          continue;
        }
        if (!source || (action[0] === "meaning+" && source.status === "pick")) conflict();
        // The legacy planner may inherit the source example. Save only the
        // learner's request in the action and show the actual result separately.
        if (preview) {
          if (action[0] === "add") {
            action[2] = source.text;
            action[7] = shownContext;
          } else action[6] = shownContext;
        }
        const context = action[0] === "add" ? action[7] ?? "" : action[6];
        const card = planCard(db, userId, { text, translation, context }, group);
        statements.push(...card.statements);
        expected.push(card.result);
        if (shownContext !== card.result.context) {
          if (!preview) conflict();
          plan.publicItems[index].context = card.result.context;
        }
        // A newly allocated UUID differs between preview and confirmation.
        const target = group.find(row => row.id === card.result.phraseId);
        selected.push([target?.id ?? null, card.result.created, card.result.translation, card.result.context]);
      }

      // Bind the chosen cards to the proposal without storing full snapshots
      // or random IDs in the bounded mutation envelope.
      const cardSelectionHash = selected.length ? await sha256Hex(JSON.stringify(selected)) : null;
      if (!preview && cardSelectionHash
        && (!("cardSelectionHash" in input) || input.cardSelectionHash !== cardSelectionHash)) conflict();
      const canonicalArgs = cardSelectionHash ? { ...plan.canonicalArgs, cardSelectionHash } : plan.canonicalArgs;

      // Check the original proposal before replacing the old nested-meaning
      // statements. planCard rechecks its snapshot inside the write batch.
      if (!preview && plan.conflictGuard) {
        const { sql, bindings } = plan.conflictGuard;
        const row = await db.prepare(`SELECT (${sql}) AS valid`).bind(...bindings).first<{ valid: number }>();
        if (!row?.valid) conflict();
      }
      const rest = bulk.length ? await base.planChangeSet(userId, { v: 1, actions: bulk }) : null;
      statements.push(...(rest?.statements ?? []));
      if (keys.length) {
        statements.push(db.prepare(`
          UPDATE phrases SET card_key = json_extract(value, '$[1]')
          FROM json_each(?) WHERE phrases.id = json_extract(value, '$[0]')
            AND phrases.owner_id = ? AND phrases.source_type = 'custom'
        `).bind(JSON.stringify(keys), userId));
      }
      const guard = rest?.receiptGuard ?? { sql: "1", bindings: [] };
      // The proposal repository writes this receipt in the same transaction.
      // A stale or invisible card rolls back the entire mixed proposal.
      const receiptGuard = expected.length ? {
        sql: `(${guard.sql}) AND NOT EXISTS (
          SELECT 1 FROM json_each(?) AS expected WHERE NOT EXISTS (
            SELECT 1 FROM phrases p
            JOIN phrase_progress progress ON progress.phrase_id = p.id AND progress.user_id = ?
            ${personalMeaningJoin}
            WHERE p.id = json_extract(expected.value, '$.phraseId')
              AND (p.source_type = 'preset' OR p.owner_id = progress.user_id)
              AND progress.status <> 'pick'
              AND ${practiceTranslation} = json_extract(expected.value, '$.translation')
              AND ${practiceContext} = json_extract(expected.value, '$.context')
          )
        )`,
        bindings: [...guard.bindings, JSON.stringify(expected), userId, userId],
      } : guard;
      return { ...plan, canonicalArgs, receiptGuard, statements };
    },
  };
}
