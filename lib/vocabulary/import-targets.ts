import { vocabularyKey } from "./visibility.ts";
import { readPracticeCards } from "./edit-practice-phrase.ts";

export async function getImportTargets(db: D1Database, userId: string, texts: string[]) {
  const cards = await readPracticeCards(db, userId, texts);
  const targets = Map.groupBy(cards, card => vocabularyKey(card.text));
  // Consider every saved translation, even when one spelling has several cards.
  // An unused preset can supply a default only if there are no active cards.
  for (const [text, matches] of targets) {
    const active = matches.filter(card => card.status !== "pick");
    targets.set(text, active.length ? active : [matches.find(card => card.sourceType === "custom") ?? matches[0]]);
  }
  return targets;
}
