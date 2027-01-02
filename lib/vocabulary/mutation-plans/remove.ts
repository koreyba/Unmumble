import { languageFilter } from "../../learning-context.ts";
import type { ChangeVocabularyStateMutationEntry } from "./contracts.ts";
import { ACTIVE_STATUS_SQL } from "./input.ts";

export function planRemoval(
  db: D1Database, userId: string, entries: ChangeVocabularyStateMutationEntry[],
  timestamp: string, expectedCte: string, expectedBindings: string[],
) {
  const presetCount = entries.filter((entry) => entry.sourceType === "preset").length;
  const customCount = entries.length - presetCount;
  const removedPostconditionSql = `NOT EXISTS (
    WITH ${expectedCte}
    SELECT 1
    FROM expected
    WHERE (
      expected.source_type = 'preset'
      AND NOT EXISTS (
        SELECT 1
        FROM phrases
        JOIN phrase_progress AS progress ON progress.phrase_id = phrases.id
        WHERE phrases.id = expected.phrase_id
          AND phrases.text = expected.text
          AND ${languageFilter("phrases")} AND phrases.source_type = 'preset'
          AND progress.user_id = ?
          AND progress.status = 'pick'
      )
    ) OR (
      expected.source_type = 'custom'
      AND EXISTS (SELECT 1 FROM phrases WHERE phrases.id = expected.phrase_id)
    )
  )`;
  const removedPostconditionBindings = [...expectedBindings, userId];
  const statements = [
    db.prepare(`
      WITH ${expectedCte}
      UPDATE phrase_progress
      SET status = 'pick', updated_at = ?
      WHERE user_id = ?
        AND EXISTS (
          SELECT 1
          FROM expected
          JOIN phrases ON phrases.id = expected.phrase_id
          WHERE expected.source_type = 'preset'
            AND ${languageFilter("phrases")} AND phrases.source_type = 'preset'
            AND expected.phrase_id = phrase_progress.phrase_id
            AND expected.expected_status = phrase_progress.status
            AND expected.text = phrases.text
        )
    `).bind(...expectedBindings, timestamp, userId),
    db.prepare(`
      WITH ${expectedCte}
      DELETE FROM phrases
      WHERE ${languageFilter("phrases")} AND phrases.source_type = 'custom'
        AND phrases.owner_id = ?
        AND changes() = ?
        AND EXISTS (
          SELECT 1
          FROM expected
          WHERE expected.source_type = 'custom'
            AND expected.phrase_id = phrases.id
            AND expected.text = phrases.text
            AND EXISTS (
              SELECT 1
              FROM phrase_progress AS progress
              WHERE progress.user_id = ?
                AND progress.phrase_id = phrases.id
                AND progress.status = expected.expected_status
                AND progress.status IN (${ACTIVE_STATUS_SQL})
            )
        )
    `).bind(...expectedBindings, userId, presetCount, userId),
  ];
  return {
    statements,
    receiptGuard: {
      sql: `changes() = ? AND (${removedPostconditionSql})`,
      bindings: [customCount, ...removedPostconditionBindings],
    },
  };
}
