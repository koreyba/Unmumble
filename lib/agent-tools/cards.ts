import {
  scopedLegacyMeaningId, vocabularyCategoryFromStatus, VOCABULARY_LEGACY_MEANING_ID,
} from "@/lib/vocabulary/contracts";
import { readPhraseDetail } from "@/lib/vocabulary/phrase-detail";
import { getPracticeSummary } from "@/lib/vocabulary/spaced-repetition";
import { toolAnalysis } from "./catalog";
import { cardPageRows, type CardPage } from "./card-page-query";

export async function readCardPage(db: D1Database, userId: string, input: CardPage) {
  const { category, limit = 10, sort } = input;
  const query = input.query?.normalize("NFC").replace(/\s+/gu, " ");
  const { results } = await cardPageRows(db, userId, { ...input, query, limit });
  const entries = results.slice(0, limit).map(row => ({
    phraseId: row.phraseId, text: row.text, sourceType: row.sourceType, category: vocabularyCategoryFromStatus(row.status),
    translation: row.translation, context: row.context, addedAt: row.addedAt, updatedAt: row.updatedAt,
    activeMeaningId: row.translation ? row.personalId ?? (row.sourceType === "custom"
      ? scopedLegacyMeaningId(row.phraseId) : VOCABULARY_LEGACY_MEANING_ID) : null,
  }));
  const last = results[limit - 1];
  const nextCursor = results.length > limit ? {
    phraseId: last.phraseId, addedAt: last.addedAt, ...(sort && { updatedAt: last.updatedAt }),
    ...(query && { query, category: category ?? "all", rank: last.rank }),
  } : null;
  return { entries, nextCursor, hasMore: nextCursor !== null };
}

export async function readCard(db: D1Database, userId: string, phraseId: string) {
  // At most a legacy value and a personal value are needed to identify the
  // active translation, or an opaque restore target on a hidden card.
  const [row, practice] = await Promise.all([
    readPhraseDetail(db, userId, { phraseId, limit: 2, activeOnly: true }),
    getPracticeSummary(db, userId, phraseId),
  ]);
  if (!row) return null;
  const target = row.activeMeaningId
    ? row.meanings.find(item => item.id === row.activeMeaningId)
    : row.meanings.find(item => item.source === "personal") ?? row.meanings[0];
  return {
    phraseId: row.phraseId, text: row.text, sourceType: row.sourceType, category: row.category,
    translation: row.translation, context: row.context,
    addedAt: row.addedAt, updatedAt: row.updatedAt, analysis: toolAnalysis(row.analysis), exampleCount: row.exampleCount,
    activeMeaningId: row.activeMeaningId, activeVersion: row.activeVersion,
    meaningTarget: target ? { meaningId: target.id, version: target.version } : null,
    practice,
  };
}
