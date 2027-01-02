import { vocabularyKey } from "./visibility.ts";
import { learningLanguage } from "../learning-context.ts";
import {
  normalizeVocabularyMeaning, vocabularyStatusForCategory,
  VOCABULARY_LIMITS, type VocabularyCategory,
} from "./contracts.ts";
import { findCard, storageKey, translationKey, translationMatch, type TranslationMatch } from "./card-match.ts";
import { cardGroupGuard, readPracticeCards, type PracticeCard } from "./edit-practice-phrase.ts";
import { VocabularyRepositoryError } from "./repository-validation.ts";

export { readPracticeCards };
export type CardInput = {
  text: string;
  translation?: string;
  context?: string;
  category?: VocabularyCategory;
  automatic?: boolean;
  sourceId?: string;
};
type SavedCard = { phraseId: string; created: boolean; translation: string; context: string; cleared: boolean };

export async function lookupPracticeCard(
  db: D1Database, userId: string, text: string, translation: string,
): Promise<TranslationMatch> {
  const active = (await readPracticeCards(db, userId, [text])).filter(card => card.status !== "pick");
  if (findCard(active, translation)) return "saved";
  return active.some(card => translationMatch(translation, card.translation) === "partial") ? "partial" : "none";
}

function chooseTarget(cards: PracticeCard[], input: CardInput) {
  const active = cards.filter(card => card.status !== "pick");
  const source = active.find(card => card.id === input.sourceId);
  if (input.sourceId && !source) {
    throw new VocabularyRepositoryError("conflict", "Source card changed.");
  }
  if (input.automatic && source) return source;
  const eligible = active.length ? active : cards;
  if (!input.translation) {
    return eligible.find(card => input.context && card.context === input.context) ?? eligible[0];
  }
  const match = findCard(active, input.translation) ?? findCard(cards.filter(card => card.status === "pick"), input.translation);
  if (match) return match;
  const cleared = eligible.find(card => card.cleared);
  if (input.automatic && cleared) return cleared;
  // Only an empty card or an unused catalog entry can take a first translation.
  return eligible.find(card => !card.translation && !card.cleared)
    ?? eligible.find(card => card.status === "pick" && card.sourceType === "preset" && card.selection === null && !card.meaningId);
}

// DeepL may finish after a manual edit or a rename of another card. Never
// overwrite the target or copy a translation now covered by its sibling.
function cardFields(input: CardInput, target: PracticeCard | undefined, cards: PracticeCard[]) {
  const matched = target && input.translation && translationMatch(input.translation, target.translation) === "saved";
  const skipBackfill = input.automatic && input.sourceId && (target?.translation ||
    cards.some(card => card.id !== target?.id && (card.status !== "pick" || card.sourceType === "custom")
      && translationMatch(input.translation ?? "", card.translation) === "saved"));
  const fill = !skipBackfill && !matched && !target?.cleared && input.translation;
  const translation = fill || target?.translation || "";
  const context = (fill && target?.sourceType === "preset" ? input.context : target?.context)
    || (!skipBackfill && input.context) || "";
  const addExample = matched && context && !target?.context;
  return { fill, translation, context, addExample };
}

export function planCard(
  db: D1Database, userId: string, input: CardInput, cards: PracticeCard[], expectedLanguage?: string,
) {
  const target = chooseTarget(cards, input);
  const created = !target || target.status === "pick";
  const id = target?.id ?? `phrase-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  const status = vocabularyStatusForCategory(input.category ?? "to_learn");
  const guard = cardGroupGuard(userId, input.text, cards);
  if (expectedLanguage !== undefined) {
    guard.sql += " AND EXISTS (SELECT 1 FROM users WHERE id = ? AND native_language = ?)";
    guard.bindings.push(userId, expectedLanguage);
  }
  const statements: D1PreparedStatement[] = [];
  const { fill, translation, context, addExample } = cardFields(input, target, cards);

  if (!target) {
    statements.push(db.prepare(`
      INSERT INTO phrases (id, text, pattern, context, source_type, owner_id, created_at, updated_at, card_key, learning_language)
      SELECT ?, ?, ?, ?, 'custom', ?, ?, ?, ?, ? WHERE ${guard.sql}
    `).bind(id, input.text, input.text, translation ? "" : context, userId, now, now,
      storageKey(translation), learningLanguage(), ...guard.bindings));
  }

  if (created) {
    statements.push(db.prepare(`
      INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
      SELECT ?, ?, ?, ?, ? WHERE ${target ? guard.sql : "changes() = 1"}
      ON CONFLICT(user_id, phrase_id) DO UPDATE SET
        status = excluded.status, created_at = excluded.created_at, updated_at = excluded.updated_at
      WHERE phrase_progress.status = 'pick'
    `).bind(userId, id, status, now, now, ...(target ? guard.bindings : [])));
  }
  if (fill || addExample) {
    // A repeat may supply the first example, never replace an existing one.
    const condition = created ? "changes() = 1" : guard.sql;
    const bindings = created ? [] : guard.bindings;
    if (target?.meaningId) {
      statements.push(db.prepare(`
        UPDATE phrase_meanings SET context = ?, updated_at = ?
        WHERE user_id = ? AND phrase_id = ? AND id = ? AND context = '' AND ${condition}
      `).bind(context, now, userId, id, target.meaningId, ...bindings));
    } else if (target?.sourceType === "custom" && target.translation) {
      statements.push(db.prepare(`
        UPDATE phrases SET context = ? WHERE id = ? AND owner_id = ? AND context = '' AND ${condition}
      `).bind(context, id, userId, ...bindings));
    } else {
      statements.push(db.prepare(`
        INSERT INTO phrase_meanings
          (id, user_id, phrase_id, translation, normalized_translation, context, created_at, updated_at)
        SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE ${condition}
      `).bind(`meaning-${crypto.randomUUID()}`, userId, id, translation,
        normalizeVocabularyMeaning(translation), context, now, now, ...bindings));
    }
  }
  if (fill && target?.sourceType === "custom") {
    statements.push(db.prepare(`
      UPDATE phrases SET card_key = ? WHERE id = ? AND owner_id = ? AND changes() = 1
    `).bind(storageKey(translation), id, userId));
  }
  const savedContext = fill || addExample || !target ? context : target.context;
  return { statements, result: { phraseId: id, created, translation, context: savedContext, cleared: target?.cleared ?? false } };
}

export function prepareCardInput(item: CardInput): CardInput | null {
  const text = item.text.normalize("NFC").trim().replace(/\s+/gu, " ");
  const translation = item.translation?.normalize("NFC").trim().replace(/\s+/gu, " ");
  if (!text || text.length > VOCABULARY_LIMITS.entryTextCharacters
      || (translation && (!translationKey(translation) || translation.length > VOCABULARY_LIMITS.meaningCharacters))
      || (item.context && item.context.length > VOCABULARY_LIMITS.contextCharacters)) return null;
  return { ...item, text, translation };
}

// One input per normalized text in each batch. Duplicate texts are processed
// sequentially by the importer so later rows see earlier translations.
export async function savePracticeCards(
  db: D1Database, userId: string, inputs: CardInput[], retries = 2,
): Promise<SavedCard[]> {
  const clean = inputs.map(prepareCardInput).filter(item => item !== null);
  const keys = clean.map(item => vocabularyKey(item.text));
  if (!userId || clean.length !== inputs.length || new Set(keys).size !== clean.length || inputs.length > 10) {
    throw new VocabularyRepositoryError("invalid_target", "Invalid practice card.");
  }
  const cards = await readPracticeCards(db, userId, keys);
  const groups = Map.groupBy(cards, card => vocabularyKey(card.text));
  const plans = clean.map((input, index) =>
    planCard(db, userId, input, groups.get(keys[index]) ?? []));
  const statements = plans.flatMap(plan => plan.statements);
  const writes = statements.length ? await db.batch(statements) : [];
  const results: SavedCard[] = [];
  let offset = 0;
  for (const [index, plan] of plans.entries()) {
    if (plan.statements.length && !writes[offset].meta.changes) {
      if (!retries) throw new VocabularyRepositoryError("conflict", "Card changed while saving.");
      const [retry] = await savePracticeCards(db, userId, [clean[index]], retries - 1);
      results.push(retry);
    } else results.push(plan.result);
    offset += plan.statements.length;
  }
  return results;
}
