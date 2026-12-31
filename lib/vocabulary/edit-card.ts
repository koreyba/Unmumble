import { editPracticePhrase, readPracticePhrase } from "./edit-practice-phrase";

type Fields = { text: string; translation: string };

export async function editCard(
  db: D1Database, userId: string, id: string, previous: Fields, { text, translation }: Fields,
) {
  const current = await readPracticePhrase(db, userId, id);
  if (!current || current.status === "pick") return "missing";
  if (current.text !== previous.text || current.translation !== previous.translation) return "conflict";
  const savedId = await editPracticePhrase(db, userId, current, { text, translation });
  if (!savedId) return "conflict";
  // Clearing removes the personal meaning. Practice then shows the phrase's
  // own context, which starts empty on a newly forked copy.
  const phraseContext = savedId === id ? current.legacy_context : "";
  const context = translation ? current.context : phraseContext;
  return { id: savedId, text, translation, context };
}
