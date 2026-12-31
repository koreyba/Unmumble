import type { Phrase } from "./model";
import type { CatalogAnalysis } from "@/lib/catalog/catalog-api";
import type { AccountSessionUser } from "@/lib/client-session";

type PhrasesResponse = { phrases: Phrase[]; user?: AccountSessionUser | null; error?: string };
export type CatalogCard = { id: string; text: string; sourceType: "catalog"; analysis: CatalogAnalysis };
type CatalogResponse = { cards?: CatalogCard[]; error?: string };

export async function fetchCatalog(signal: AbortSignal) {
  const response = await fetch("/api/catalog", { signal });
  const data = await response.json() as CatalogResponse;
  if (!response.ok || !Array.isArray(data.cards)) {
    throw new Error(data.error || "Could not load the connected-speech catalog.");
  }
  return data.cards;
}

export async function fetchPhrases(sessionUser: AccountSessionUser, signal: AbortSignal) {
  const response = await fetch("/api/phrases", { cache: "no-store", signal });
  const data = await response.json() as PhrasesResponse;
  if (!response.ok || !Array.isArray(data.phrases)) {
    throw new Error(data.error || "account session unavailable");
  }
  // The account cookie can change between session discovery and the list request.
  if (data.user !== undefined && data.user?.id !== sessionUser.id) throw new Error("account session unavailable");
  return { viewer: data.user || sessionUser, phrases: data.phrases };
}
