import { createVocabularyRepository } from "./repository";
import { readPracticeCards, savePracticeCards } from "./practice-cards";
import { optionalTranslationForPhrase } from "./translate-card";

export async function saveCard(
  db: D1Database, userId: string, request: Request,
  { text, context, suppliedTranslation }: { text: string; context: string; suppliedTranslation: string },
) {
  const previous = suppliedTranslation ? undefined : (await readPracticeCards(db, userId, [text]))[0];
  const translation = previous?.cleared
    ? { text: "", pending: false }
    : await optionalTranslationForPhrase(text, suppliedTranslation || previous?.translation, request);
  const [saved] = await savePracticeCards(db, userId, [{
    text, translation: translation.text, automatic: !suppliedTranslation, context: context || undefined,
  }]);
  const entry = await createVocabularyRepository(db).getEntry(userId, saved.phraseId);
  if (!entry) return null;
  return {
    id: entry.phraseId,
    sourceType: entry.sourceType,
    analysis: null,
    status: entry.status,
    translation: saved.translation,
    context: saved.context,
    created_at: entry.addedAt,
    updated_at: entry.updatedAt,
    translationPending: translation.pending && !saved.translation,
    created: saved.created,
  };
}
