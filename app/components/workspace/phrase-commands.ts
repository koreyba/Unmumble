import type { Phrase, PhraseStatus, RemovalSnapshot } from "./model";
import type { PhraseEdit } from "./phrase-editor";

export type PhraseMutationResponse = {
  id?: string;
  status?: PhraseStatus;
  translation?: string;
  context?: string;
  created_at?: string;
  updated_at?: string;
  error?: string;
  created?: boolean;
  translationPending?: boolean;
};

async function writePhrase(accountFetch: typeof fetch, method: "POST" | "PATCH", body: object, fallback: string) {
  const response = await accountFetch("/api/phrases", {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json() as PhraseMutationResponse;
  if (!response.ok) throw new Error(data.error || fallback);
  return data;
}

export function addPhrase(accountFetch: typeof fetch, { text, translation }: PhraseEdit) {
  return writePhrase(accountFetch, "POST", { text, translation: translation || undefined }, "Could not add the phrase.");
}

export function updateStatus(accountFetch: typeof fetch, id: string, status: PhraseStatus, updatedAt?: string) {
  return writePhrase(accountFetch, "PATCH", { id, status, updated_at: updatedAt }, "Could not update the phrase status.");
}

export async function editPhrase(accountFetch: typeof fetch, phrase: Phrase, edit: PhraseEdit) {
  const response = await accountFetch("/api/phrases", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      id: phrase.id, ...edit, previous: { text: phrase.text, translation: phrase.translation },
    }),
  }).catch(() => null);
  if (!response?.ok) {
    throw new Error(response?.status === 409 || response?.status === 404 ? "phrase.editConflict" : "phrase.editError");
  }
  const data = await response.json().catch(() => null) as PhraseMutationResponse | null;
  if (typeof data?.id !== "string" || !data.id) throw new Error("phrase.editError");
  return { id: data.id, context: data.context };
}

export async function deletePhrase(accountFetch: typeof fetch, phrase: RemovalSnapshot, guarded: boolean, onConflict: () => void) {
  const { text, translation, context, status, updated_at, boardEvaluatedAt } = phrase;
  const response = await accountFetch(`/api/phrases?id=${encodeURIComponent(phrase.id)}`, {
    method: "DELETE",
    keepalive: guarded,
    ...(guarded && {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ previous: { text, translation, context, status, updated_at, boardEvaluatedAt } }),
    }),
  });
  if (guarded && response.status === 409) onConflict();
  const data = await response.json() as PhraseMutationResponse;
  if (!response.ok) throw new Error(data.error || "Could not remove the phrase.");
  return data;
}
