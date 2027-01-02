import { studyFetch } from "@/lib/learning-language";
import { reviewAccountHeaders } from "@/lib/vocabulary/review-request";
import type { Phrase } from "./model";
import type { CatalogAnalysis } from "@/lib/catalog/catalog-api";
import type { AccountSessionUser } from "@/lib/client-session";

type PhrasesResponse = { phrases: Phrase[]; user?: AccountSessionUser | null; error?: string };
export type CatalogCard = { id: string; text: string; sourceType: "catalog"; analysis: CatalogAnalysis };
type CatalogResponse = { cards?: CatalogCard[]; error?: string };

export async function fetchCatalog(signal: AbortSignal) {
  const response = await studyFetch("/api/catalog", { signal });
  const data = await response.json() as CatalogResponse;
  if (!response.ok || !Array.isArray(data.cards)) {
    throw new Error(data.error || "Could not load the connected-speech catalog.");
  }
  return data.cards;
}

export function createAccountFetch(accountId: string | undefined, onAccountChange: () => void): typeof fetch {
  return async (input, init) => {
    if (!accountId) throw new Error("repeat.accountChanged");
    const headers = new Headers(init?.headers);
    for (const [name, value] of Object.entries(reviewAccountHeaders(accountId))) headers.set(name, value);
    const response = await studyFetch(input, { ...init, headers });
    const conflict = response.status === 409
      ? await response.clone().json().catch(() => null) as { code?: string } | null : null;
    if (response.status === 401 || conflict?.code === "review_account_changed") {
      if (!init?.signal?.aborted) onAccountChange();
      throw new Error("repeat.accountChanged");
    }
    return response;
  };
}

export async function fetchPhrases(accountFetch: typeof fetch, sessionUser: AccountSessionUser, signal: AbortSignal) {
  const response = await accountFetch("/api/phrases", { cache: "no-store", signal });
  const data = await response.json() as PhrasesResponse;
  if (!response.ok || !Array.isArray(data.phrases)) {
    throw new Error(data.error || "account session unavailable");
  }
  // The account cookie can change between session discovery and the list request.
  if (data.user !== undefined && data.user?.id !== sessionUser.id) throw new Error("repeat.accountChanged");
  return { viewer: data.user || sessionUser, phrases: data.phrases };
}
