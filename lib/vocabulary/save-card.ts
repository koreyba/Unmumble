import type { AuthenticatedUser } from "@/lib/user-context";
import { createVocabularyRepository } from "./repository";
import { readPracticeCards, savePracticeCards } from "./practice-cards";
import { optionalTranslationForPhrase } from "./translate-card";

export async function saveCard(
  db: D1Database, user: AuthenticatedUser, request: Request,
  { text, context, suppliedTranslation }: { text: string; context: string; suppliedTranslation: string },
) {
  const previous = suppliedTranslation ? undefined : (await readPracticeCards(db, user.subject, [text]))[0];
  const translation = previous?.cleared
    ? { text: "", pending: false }
    : await optionalTranslationForPhrase(text, suppliedTranslation || previous?.translation, request);
  const [saved] = await savePracticeCards(db, user.subject, [{
    text, translation: translation.text, automatic: !suppliedTranslation, context: context || undefined,
  }]);
  const entry = await createVocabularyRepository(db).getEntry(user.subject, saved.phraseId);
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
