import type { Phrase, PhraseStatus } from "./model";
import type { PhraseMutationResponse } from "./phrase-commands";

/** A dragged card moves optimistically. The options menu waits for confirmation. */
export function cardMove(previous: Phrase, status: PhraseStatus, predictedAt?: string) {
  const expected = predictedAt ? { status, updated_at: predictedAt } : previous;

  function patch(snapshot: Pick<Phrase, "status" | "updated_at">, update: (phrase: Phrase) => Phrase) {
    return (current: Phrase[]) => current.map(phrase =>
      phrase.id === previous.id && phrase.status === snapshot.status && phrase.updated_at === snapshot.updated_at
        ? update(phrase) : phrase);
  }

  return {
    apply: patch(previous, phrase => ({ ...phrase, status: expected.status, updated_at: expected.updated_at })),
    rollback: patch(expected, phrase => ({ ...phrase, status: previous.status, updated_at: previous.updated_at })),
    confirm(data: PhraseMutationResponse) {
      const updated_at = data.updated_at || new Date().toISOString();
      return patch(expected, phrase => ({
        ...phrase,
        status: data.status || status,
        translation: phrase.translation === previous.translation ? data.translation ?? phrase.translation : phrase.translation,
        updated_at,
      }));
    },
  };
}
