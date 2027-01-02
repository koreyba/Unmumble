import { languageKey, studyFetch } from "./learning-language.ts";

// The standalone trainer writes the same envelope. Only a random reference
// crosses the login redirect. The selected text stays in this tab.
export type SaveDestination = "/practice" | "/videos";
export type PendingSave = {
  id: string;
  destination: SaveDestination;
  expires: number;
  payload: { text: string; context?: string; translation?: string } | { originQuery: string; videoId: string };
  example?: Record<string, unknown>;
};

const key = languageKey("unmumble.pendingSave");

export function storePendingSave(selection: Omit<PendingSave, "expires">) {
  const item: PendingSave = { ...selection, expires: Date.now() + 10 * 60_000 };
  sessionStorage.setItem(key, JSON.stringify(item));
  return item;
}

export function requestPhraseSave(text: string) {
  let target = "/practice";
  try {
    const item = storePendingSave({
      id: crypto.randomUUID(), destination: "/practice", payload: { text },
    });
    target = saveReturnTo(item);
  } catch {
    // Without tab storage, still show the sign-in prompt.
  }
  window.location.assign(target);
}

function readSelection(id: string, destination: SaveDestination, consume: boolean): PendingSave | null {
  try {
    const item = JSON.parse(sessionStorage.getItem(key) || "null") as PendingSave | null;
    if (item?.id !== id || item.destination !== destination) return null;
    const valid = Number.isFinite(item.expires) && item.expires > Date.now()
      && item.payload && typeof item.payload === "object" && (
        destination === "/practice"
          ? "text" in item.payload && typeof item.payload.text === "string"
          : "originQuery" in item.payload && typeof item.payload.originQuery === "string"
      );
    if (consume || !valid) sessionStorage.removeItem(key);
    return valid ? item : null;
  } catch {
    return null;
  }
}

// The URL can outlive its tab or the selection's ten-minute lifetime.
export function pendingSave(destination: SaveDestination, signedIn: boolean) {
  const id = new URLSearchParams(location.search).get("save");
  const save = id ? readSelection(id, destination, signedIn) : null;
  if (signedIn && id) window.history.replaceState(null, "", destination);
  return { save, unavailable: Boolean(signedIn && id && !save) };
}

export function saveReturnTo(item: Pick<PendingSave, "id" | "destination">) {
  return item.destination + "?save=" + encodeURIComponent(item.id);
}

async function post(accountFetch: typeof fetch, path: string, payload: unknown) {
  const response = await accountFetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw new Error("Save failed");
  return response.json();
}

/** Called only after session discovery, before loading the account's lists. */
export async function finishPendingSave(item: PendingSave, accountFetch = studyFetch) {
  if (item.destination === "/videos") {
    await post(accountFetch, "/api/videos", item.payload);
    return {};
  }
  const phrase = await post(accountFetch, "/api/phrases", item.payload) as {
    id?: string; status?: string; created?: boolean; translationPending?: boolean;
  };
  if (!phrase.id) throw new Error("Missing phrase");
  if (item.example) {
    try {
      await post(accountFetch, "/api/examples", { ...item.example, phraseId: phrase.id });
      return { status: phrase.status, notice: "trainer.exampleSaved" };
    } catch {
      return { status: phrase.status, exampleFailed: true };
    }
  }
  if (phrase.created === false) {
    return { status: phrase.status, notice: phrase.translationPending ? "practice.duplicatePending" : "practice.alreadySaved" };
  }
  return { status: phrase.status, notice: phrase.translationPending ? "practice.pending" : "practice.saved" };
}
