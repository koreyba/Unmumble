import { findCard } from "./card-match.ts";
import { cardGroupGuard, readPracticeCards } from "./edit-practice-phrase.ts";

// Catalog and example saves target an exact ID. Never silently redirect the
// user's progress or clip to a different card with the same spelling.
export async function activationGuard(db: D1Database, userId: string, phraseId: string, text: string) {
  const cards = await readPracticeCards(db, userId, [text]);
  const target = cards.find(card => card.id === phraseId && card.status === "pick");
  if (!target || findCard(cards.filter(card => card.status !== "pick"), target.translation)) return null;
  return cardGroupGuard(userId, text, cards);
}
