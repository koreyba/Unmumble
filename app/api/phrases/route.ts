import { practiceRequest } from "@/lib/vocabulary/review-request";
import { getD1 } from "@/db";
import { getCurrentUser, unauthorizedResponse } from "@/lib/auth";
import { readPhraseDetail, readPhraseList } from "@/lib/vocabulary/phrase-list-query";
import { detailResponse, listResponse } from "./phrase-response";
import { VocabularyRepositoryError } from "@/lib/vocabulary/repository";
import { VOCABULARY_LIMITS } from "@/lib/vocabulary/contracts";
import { saveCard } from "@/lib/vocabulary/save-card";
import { editCard } from "@/lib/vocabulary/edit-card";
import { changeCardStatus } from "@/lib/vocabulary/change-card-status";
import { removalTarget, removeCard } from "@/lib/vocabulary/remove-card";
import { DeepLError } from "@/lib/deepl";
import { isSwipedCard, removeSwipedCard } from "@/lib/vocabulary/swipe-removal";
import { cleanText, parseClientUpdatedAt, practiceStatuses } from "@/lib/vocabulary/practice-input";
import { parsePracticeMoves, reorderPracticeCards } from "@/lib/vocabulary/practice-order";

// Keep the existing callable entry point. The Worker schedules the task directly.
export { backfillTranslations } from "@/lib/vocabulary/backfill-task";
export const dynamic = "force-dynamic";

const catalogMetadataFields = [
  "analysis",
  "kind",
  "rank",
  "pattern",
  "ipa",
  "mechanisms",
  "searchQuery",
  "alternateQuery",
] as const;

function containsCatalogMetadata(payload: Record<string, unknown>) {
  return catalogMetadataFields.some((field) => Object.hasOwn(payload, field));
}

export async function GET(request: Request) {
  const user = await getCurrentUser(request);
  if (!user) return unauthorizedResponse();
  const client = await practiceRequest(request, user.subject);
  if (client instanceof Response) return client;

  try {
    const db = getD1();
    const params = new URL(request.url).searchParams;
    if (params.has("id") || params.has("text")) {
      const id = cleanText(params.get("id"));
      const text = cleanText(params.get("text")).normalize("NFC");
      if (params.has("id") ? !id || id.length > 120 : !text || [...text].length > VOCABULARY_LIMITS.entryTextCharacters) {
        return detailResponse(user, [], []);
      }
      const { rows, examples } = await readPhraseDetail(db, user.subject, id ? { id } : { text });
      return detailResponse(user, rows, examples);
    }
    const rows = await readPhraseList(db, user.subject);
    return await listResponse(request, user, rows);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load phrases.";
    return Response.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const user = await getCurrentUser(request);
  if (!user) return unauthorizedResponse();
  const client = await practiceRequest(request, user.subject);
  if (client instanceof Response) return client;

  try {
    const payload = (await request.json()) as Record<string, unknown>;
    if (containsCatalogMetadata(payload)) {
      return Response.json({ error: "Catalog analysis cannot be supplied for a custom phrase." }, { status: 400 });
    }
    const text = cleanText(payload.text).normalize("NFC");
    const context = cleanText(payload.context).slice(0, 1_000);
    const suppliedTranslation = cleanText(payload.translation);
    if (suppliedTranslation.length > VOCABULARY_LIMITS.meaningCharacters) {
      return Response.json({ error: "Translation is too long." }, { status: 400 });
    }
    if (!text) return Response.json({ error: "Enter a phrase." }, { status: 400 });
    if (text.length > 240) return Response.json({ error: "The phrase is too long." }, { status: 400 });

    const card = await saveCard(getD1(), user, request, { text, context, suppliedTranslation });
    if (!card) return Response.json({ error: "Card changed while saving." }, { status: 409 });
    return Response.json(card, { status: card.created ? 201 : 200 });
  } catch (error) {
    if (error instanceof DeepLError) {
      return Response.json({ error: error.message }, { status: error.code === "not_configured" ? 503 : 502 });
    }
    if (error instanceof VocabularyRepositoryError) {
      const status = error.code === "not_found" ? 404 : error.code === "conflict" ? 409 : 400;
      return Response.json({ error: "Could not add the phrase." }, { status });
    }
    console.error("Custom phrase creation failed:", error);
    return Response.json({ error: "Could not add the phrase." }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  const user = await getCurrentUser(request);
  if (!user) return unauthorizedResponse();
  const client = await practiceRequest(request, user.subject);
  if (client instanceof Response) return client;
  const payload = await request.json().catch(() => null) as {
    id?: unknown; text?: unknown; translation?: unknown;
    previous?: { text?: unknown; translation?: unknown };
  } | null;
  if (!payload) return Response.json({ error: "phrase.editError" }, { status: 400 });
  const id = cleanText(payload.id);
  const text = cleanText(payload.text).normalize("NFC");
  const translation = cleanText(payload.translation).normalize("NFC");
  if (!id || !text || typeof payload.translation !== "string"
      || typeof payload.previous?.text !== "string" || typeof payload.previous.translation !== "string"
      || [...text].length > VOCABULARY_LIMITS.entryTextCharacters
      || [...translation].length > VOCABULARY_LIMITS.meaningCharacters) {
    return Response.json({ error: "phrase.editError" }, { status: 400 });
  }
  try {
    const result = await editCard(getD1(), user.subject, id, {
      text: payload.previous.text, translation: payload.previous.translation,
    }, { text, translation });
    if (result === "missing") return Response.json({ error: "phrase.editConflict" }, { status: 404 });
    if (result === "conflict") return Response.json({ error: "phrase.editConflict" }, { status: 409 });
    return Response.json(result);
  } catch {
    return Response.json({ error: "phrase.editError" }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const user = await getCurrentUser(request);
  if (!user) return unauthorizedResponse();
  const client = await practiceRequest(request, user.subject);
  if (client instanceof Response) return client;

  try {
    const payload = (await request.json()) as {
      id?: unknown;
      status?: unknown;
      updated_at?: unknown;
      reorders?: unknown;
      previous_updated_at?: unknown;
    };
    const nowMs = Date.now();
    const createdAt = new Date(nowMs).toISOString();

    const batch = payload.reorders !== undefined;
    if (batch || payload.previous_updated_at !== undefined) {
      const entries = parsePracticeMoves(batch ? payload.reorders : [payload], nowMs);
      if (!entries) return Response.json({ error: "Invalid phrase reorder request." }, { status: 400 });
      if (!await reorderPracticeCards(getD1(), user.subject, entries)) {
        return entries.some(entry => entry.previous_updated_at !== undefined)
          ? Response.json({ error: "Phrase already saved or changed." }, { status: 409 })
          : Response.json({ error: "Phrase not found." }, { status: 404 });
      }
      const reorders = entries.map(({ id, status, updated_at }) => ({ id, status, updated_at }));
      return Response.json(batch ? { ok: true, reorders } : { ok: true, ...reorders[0] });
    }

    const id = cleanText(payload.id);
    const status = cleanText(payload.status);
    if (!id || !practiceStatuses.has(status)) {
      return Response.json({ error: "Invalid phrase status." }, { status: 400 });
    }

    let updatedAt = createdAt;
    if (payload.updated_at !== undefined) {
      const validated = parseClientUpdatedAt(payload.updated_at, nowMs);
      if (!validated) {
        return Response.json({ error: "Invalid phrase timestamp." }, { status: 400 });
      }
      updatedAt = validated;
    }

    const result = await changeCardStatus(getD1(), user.subject, request, {
      id, status, createdAt, updatedAt, hasPosition: payload.updated_at !== undefined,
    });
    if (result === "missing") return Response.json({ error: "Phrase not found." }, { status: 404 });
    if (result === "conflict") return Response.json({ error: "Phrase already saved or changed." }, { status: 409 });
    return Response.json(result);
  } catch (error) {
    if (error instanceof DeepLError) {
      return Response.json({ error: error.message }, { status: error.code === "not_configured" ? 503 : 502 });
    }
    const message = error instanceof Error ? error.message : "Could not update the phrase status.";
    return Response.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  const user = await getCurrentUser(request);
  if (!user) return unauthorizedResponse();
  const client = await practiceRequest(request, user.subject);
  if (client instanceof Response) return client;

  try {
    const id = cleanText(new URL(request.url).searchParams.get("id"));
    if (!id) return Response.json({ error: "Phrase is required." }, { status: 400 });

    const db = getD1();
    const existing = await removalTarget(db, user.subject, id);
    if (!existing) return Response.json({ error: "Phrase not found." }, { status: 404 });

    if (request.body) {
      const payload = await request.json().catch(() => null) as { previous?: unknown } | null;
      if (!isSwipedCard(payload?.previous)) return Response.json({ error: "Invalid swipe." }, { status: 400 });
      const removed = await removeSwipedCard(db, user.subject, id, existing.source_type === "preset", payload.previous);
      if (!removed) return Response.json({ error: "phrase.editConflict" }, { status: 409 });
      return Response.json({ ok: true });
    }

    await removeCard(db, user.subject, id, existing.source_type);
    return Response.json({ ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not delete the phrase.";
    return Response.json({ error: message }, { status: 500 });
  }
}
