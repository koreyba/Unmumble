import { getD1 } from "@/db";
import { getCurrentUser, unauthorizedResponse } from "@/lib/auth";
import { readPhraseDetail, readPhraseList } from "@/lib/vocabulary/phrase-list-query";
import { detailResponse, listResponse } from "./phrase-response";
import {
  createVocabularyRepository,
  VocabularyRepositoryError,
} from "@/lib/vocabulary/repository";
import { normalizeVocabularyMeaning, VOCABULARY_LIMITS } from "@/lib/vocabulary/contracts";
import { cardGroupGuard, editPracticePhrase, readPracticePhrase } from "@/lib/vocabulary/edit-practice-phrase";
import { readPracticeCards, savePracticeCards } from "@/lib/vocabulary/practice-cards";
import { findCard, storageKey } from "@/lib/vocabulary/card-match";
import { DeepLError, translateEnglishToNativeLanguage } from "@/lib/deepl";
import { isSwipedCard, removeSwipedCard } from "@/lib/vocabulary/swipe-removal";
import { cleanText, parseClientUpdatedAt, practiceStatuses } from "@/lib/vocabulary/practice-input";
import { parsePracticeMoves, reorderPracticeCards } from "@/lib/vocabulary/practice-order";

export const dynamic = "force-dynamic";

async function translationForPhrase(text: string, existing = "", request?: Request) {
  if (existing) return existing;
  const [translation] = await translateEnglishToNativeLanguage([text], "", { request });
  return translation;
}

async function optionalTranslationForPhrase(text: string, existing = "", request?: Request) {
  if (existing) return { text: existing, pending: false };
  try {
    return { text: await translationForPhrase(text, "", request), pending: false };
  } catch (error) {
    if (!(error instanceof DeepLError)) throw error;
    console.warn("Translation unavailable; continuing without it:", error.message);
    return { text: existing, pending: true };
  }
}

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

  try {
    const db = getD1();
    const phraseId = cleanText(new URL(request.url).searchParams.get("id")).slice(0, 120);
    if (phraseId) {
      const { rows, examples } = await readPhraseDetail(db, user.subject, phraseId);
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

    const db = getD1();
    const previous = suppliedTranslation ? undefined : (await readPracticeCards(db, user.subject, [text]))[0];
    const translation = previous?.cleared
      ? { text: "", pending: false }
      : await optionalTranslationForPhrase(text, suppliedTranslation || previous?.translation, request);
    const [saved] = await savePracticeCards(db, user.subject, [{
      text, translation: translation.text, automatic: !suppliedTranslation, context: context || undefined,
    }]);
    const entry = await createVocabularyRepository(db).getEntry(user.subject, saved.phraseId);
    if (!entry) return Response.json({ error: "Card changed while saving." }, { status: 409 });
    return Response.json({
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
    }, { status: saved.created ? 201 : 200 });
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
    const db = getD1();
    const current = await readPracticePhrase(db, user.subject, id);
    if (!current || current.status === "pick") return Response.json({ error: "phrase.editConflict" }, { status: 404 });
    if (current.text !== payload.previous.text || current.translation !== payload.previous.translation) {
      return Response.json({ error: "phrase.editConflict" }, { status: 409 });
    }
    const savedId = await editPracticePhrase(db, user.subject, current, { text, translation });
    if (!savedId) return Response.json({ error: "phrase.editConflict" }, { status: 409 });
    // Clearing removes the personal meaning. Practice then shows the phrase's
    // own context, which starts empty on a newly forked copy.
    const phraseContext = savedId === id ? current.legacy_context : "";
    const context = translation ? current.context : phraseContext;
    return Response.json({ id: savedId, text, translation, context });
  } catch {
    return Response.json({ error: "phrase.editError" }, { status: 500 });
  }
}

function upsertPhraseProgressStatement(
  db: ReturnType<typeof getD1>,
  userId: string,
  phraseId: string,
  status: string,
  createdAt: string,
  updatedAt: string,
  guard?: ReturnType<typeof cardGroupGuard>,
) {
  return db.prepare(`
    INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
    SELECT ?, ?, ?, ?, ? WHERE ${guard?.sql ?? "1"}
    ON CONFLICT(user_id, phrase_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at
  `).bind(userId, phraseId, status, createdAt, updatedAt, ...(guard?.bindings ?? []));
}

export async function PATCH(request: Request) {
  const user = await getCurrentUser(request);
  if (!user) return unauthorizedResponse();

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

    const db = getD1();
    const phrase = await readPracticePhrase(db, user.subject, id);
    if (!phrase) return Response.json({ error: "Phrase not found." }, { status: 404 });

    const reorderingOnly = status === phrase.status && payload.updated_at !== undefined;
    if (reorderingOnly && status !== "pick") {
      const ok = await reorderPracticeCards(db, user.subject, [{ id, status, updated_at: updatedAt }]);
      return ok
        ? Response.json({ ok, status, updated_at: updatedAt, translation: phrase.translation, translationPending: false })
        : Response.json({ error: "Phrase already saved or changed." }, { status: 409 });
    }
    const translation = status === "pick" || phrase.practice_meaning_id === ""
      ? { text: phrase.translation, pending: false }
      : await optionalTranslationForPhrase(phrase.text, phrase.translation, request);
    const filling = !phrase.translation && translation.text && status !== "pick";
    const conflict = () => Response.json({ error: "Phrase already saved or changed." }, { status: 409 });
    let guard;
    if (filling || (phrase.status === "pick" && status !== "pick")) {
      const siblings = await readPracticeCards(db, user.subject, [phrase.text]);
      const others = siblings.filter(card => card.id !== id && card.status !== "pick");
      if (!siblings.some(card => card.id === id && card.snapshot === phrase.selection_snapshot)
          || findCard(others, translation.text)) return conflict();
      guard = cardGroupGuard(user.subject, phrase.text, siblings);
    }
    const statements = [upsertPhraseProgressStatement(db, user.subject, id, status, createdAt, updatedAt, guard)];
    if (filling) {
      statements.push(db.prepare(`
        INSERT INTO phrase_meanings (id, user_id, phrase_id, translation, normalized_translation, context, created_at, updated_at)
        SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE changes() = 1
      `).bind(`meaning-${crypto.randomUUID()}`, user.subject, id, translation.text,
        normalizeVocabularyMeaning(translation.text), phrase.source_type === "custom" ? phrase.context : "", createdAt, createdAt));
      if (phrase.source_type === "custom") {
        statements.push(db.prepare("UPDATE phrases SET card_key = ? WHERE id = ? AND owner_id = ? AND changes() = 1")
          .bind(storageKey(translation.text), id, user.subject));
      }
    }
    const [progress] = await db.batch(statements);
    if (!progress.meta.changes) return conflict();
    return Response.json({
      ok: true,
      status,
      translation: translation.text,
      updated_at: updatedAt,
      translationPending: translation.pending,
    });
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

  try {
    const id = cleanText(new URL(request.url).searchParams.get("id"));
    if (!id) return Response.json({ error: "Phrase is required." }, { status: 400 });

    const db = getD1();
    const existing = await db.prepare(`
      SELECT source_type
      FROM phrases
      WHERE id = ? AND (source_type = 'preset' OR owner_id = ?)
    `).bind(id, user.subject).first<{ source_type: "preset" | "custom" }>();
    if (!existing) return Response.json({ error: "Phrase not found." }, { status: 404 });

    if (request.body) {
      const payload = await request.json().catch(() => null) as { previous?: unknown } | null;
      if (!isSwipedCard(payload?.previous)) return Response.json({ error: "Invalid swipe." }, { status: 400 });
      const removed = await removeSwipedCard(db, user.subject, id, existing.source_type === "preset", payload.previous);
      if (!removed) return Response.json({ error: "phrase.editConflict" }, { status: 409 });
      return Response.json({ ok: true });
    }

    if (existing.source_type === "preset") {
      const now = new Date().toISOString();
      await db.prepare(`
        INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
        VALUES (?, ?, 'pick', ?, ?)
        ON CONFLICT(user_id, phrase_id) DO UPDATE SET status = 'pick', updated_at = excluded.updated_at
      `).bind(user.subject, id, now, now).run();
    } else {
      await db.prepare("DELETE FROM phrases WHERE id = ? AND owner_id = ?").bind(id, user.subject).run();
    }
    return Response.json({ ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not delete the phrase.";
    return Response.json({ error: message }, { status: 500 });
  }
}
