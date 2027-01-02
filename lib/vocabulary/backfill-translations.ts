import { visiblePhraseSql, vocabularyKey } from "./visibility.ts";
import { backfillKey, type BackfillHistory } from "./backfill-history.ts";
import { VOCABULARY_LIMITS } from "./contracts.ts";
import type { PracticeCard } from "./edit-practice-phrase.ts";
import { planCard, prepareCardInput, readPracticeCards } from "./practice-cards.ts";

type Candidate = { position: number; id: string; text: string; language: string };
const batchSize = 10;

async function nextPage(db: D1Database, userId: string, history: BackfillHistory) {
  // Resolve the cached position within this learner's rows, then seek on the
  // progress primary key. A deleted position simply restarts the scan.
  const { position, isolateFailure } = await history.resume();
  const limit = isolateFailure ? 1 : batchSize;
  const { results } = await db.prepare(`
    SELECT progress.rowid AS position, progress.phrase_id AS id, p.text, users.native_language AS language
    FROM phrase_progress AS progress
    JOIN users ON users.id = progress.user_id
    JOIN phrases AS p ON p.id = progress.phrase_id
    WHERE progress.user_id = ? AND progress.phrase_id > coalesce((
      SELECT phrase_id FROM phrase_progress WHERE user_id = ? AND rowid = ?
    ), '')
      AND ${visiblePhraseSql("p", "progress.user_id")}
      AND progress.status != 'pick'
      AND progress.practice_meaning_id IS NULL
      AND p.translation = ''
      AND NOT EXISTS (
        SELECT 1 FROM phrase_meanings AS meaning
        WHERE meaning.user_id = progress.user_id AND meaning.phrase_id = p.id
      )
    ORDER BY progress.phrase_id
    LIMIT ?
  `).bind(userId, userId, position, limit + 1).all<Candidate>();
  const next = results.length > limit ? results[limit - 1].position : 0;
  return { page: results.slice(0, limit), next, isolateFailure };
}

function revision(userId: string, row: Candidate, cards: PracticeCard[]) {
  // Include all siblings, including the personal selection and manual clears.
  const payload = JSON.stringify([userId, row.language, row.text, cards.map(card => card.snapshot)]);
  return backfillKey(payload);
}

export async function fillMissingTranslations(
  db: D1Database,
  userId: string,
  translate: (texts: string[], language: string) => Promise<string[]>,
  history: BackfillHistory,
) {
  const { page, next, isolateFailure } = await nextPage(db, userId, history);
  if (!page.length) return history.advance(0, false);
  const cards = await readPracticeCards(db, userId, page.map(row => row.text));
  const groups = Map.groupBy(cards, card => vocabularyKey(card.text));
  const candidates = await Promise.all(page.map(async row => {
    const key = vocabularyKey(row.text);
    const group = groups.get(key);
    if (!key || !group || row.text.length > VOCABULARY_LIMITS.entryTextCharacters) return;
    if (!group.some(card => card.id === row.id && card.status !== "pick" && !card.translation
        && card.selection === null && !card.meaningId && card.text === row.text)) return;
    const version = await revision(userId, row, group);
    if (await history.skip(version, group.some(card => Boolean(card.translation)))) return;
    return { row, group, version, key };
  }));
  // Choose one eligible source per normalized text. A cached or failed source
  // must not mask a sibling with a different spelling.
  const pending = candidates.filter(item => item !== undefined).filter(item => groups.delete(item.key));
  if (!pending.length) return history.advance(next, isolateFailure);

  let translations: string[];
  try {
    translations = await translate(pending.map(item => item.row.text), pending[0].row.language);
  } catch (error) {
    // Probe one source at a time after a failed batch. Keep advancing past a
    // permanently rejected source, then resume normal batches after success.
    await history.advance(next, true);
    await Promise.all(pending.map(item => history.remember(item.version, "retry")));
    throw error;
  }

  const statements: D1PreparedStatement[] = [];
  const markers = [history.advance(next, false)];
  for (const [index, { row, group, version }] of pending.entries()) {
    const input = prepareCardInput({
      text: row.text, translation: translations[index], automatic: true, sourceId: row.id,
    });
    if (!input?.translation) {
      markers.push(history.remember(version, "retry"));
      continue;
    }
    // Plan from the pre-translation snapshot. The SQL guard independently
    // skips stale groups inside the batch, leaving unrelated writes intact.
    const plan = planCard(db, userId, input, group, row.language);
    if (plan.statements.length) statements.push(...plan.statements);
    else markers.push(history.remember(version, "covered"));
  }
  await Promise.all(markers);
  if (statements.length) await db.batch(statements);
}
