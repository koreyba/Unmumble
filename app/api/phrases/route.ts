import { getD1 } from "@/db";
import { getCurrentUser, LEGACY_OWNER_EMAIL, unauthorizedResponse } from "@/lib/auth";
import { mapPhraseRows, type CatalogJoinedRow } from "@/lib/catalog/catalog-api";
import {
  createVocabularyRepository,
  VocabularyRepositoryError,
} from "@/lib/vocabulary/repository";
import { normalizeVocabularyMeaning, VOCABULARY_LIMITS } from "@/lib/vocabulary/contracts";
import { cardGroupGuard, editPracticePhrase, personalMeaningJoin, practiceContext, practiceTranslation, readPracticePhrase } from "@/lib/vocabulary/edit-practice-phrase";
import { readPracticeCards, savePracticeCards } from "@/lib/vocabulary/practice-cards";
import { findCard, storageKey } from "@/lib/vocabulary/card-match";
import { DeepLError, translateEnglishToNativeLanguage } from "@/lib/deepl";
import { MIN_PRACTICE_TIMESTAMP_MS } from "@/lib/practice-time-groups";

export const dynamic = "force-dynamic";

const statuses = new Set(["pick", "to_learn", "learning_now", "learnt"]);

type EmbeddedExampleRow = {
  example_id: string | null;
  example_phrase_id: string | null;
  example_provider: "youglish" | "tatoeba" | null;
  example_external_id: string | null;
  example_query: string | null;
  example_caption: string | null;
  example_accent: string | null;
  example_metadata: string | null;
  example_created_at: string | null;
};

type ExampleMetadata = {
  sentenceId?: string;
  author?: string;
  license?: string;
  attributionUrl?: string;
};

function parseExampleMetadata(value: string | null): ExampleMetadata {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value) as Record<string, unknown>;
    return {
      ...(typeof parsed.sentenceId === "string" ? { sentenceId: parsed.sentenceId } : {}),
      ...(typeof parsed.author === "string" ? { author: parsed.author } : {}),
      ...(typeof parsed.license === "string" ? { license: parsed.license } : {}),
      ...(typeof parsed.attributionUrl === "string" ? { attributionUrl: parsed.attributionUrl } : {}),
    };
  } catch {
    return {};
  }
}

function publicUser(user: Awaited<ReturnType<typeof getCurrentUser>>) {
  if (!user) return null;
  return {
    id: user.subject,
    email: user.email,
    name: user.name,
    legacyStateAvailable: user.email === LEGACY_OWNER_EMAIL,
  };
}

function embeddedExamples(rows: EmbeddedExampleRow[]) {
  return rows.flatMap((row) => row.example_id && row.example_phrase_id && row.example_provider && row.example_external_id && row.example_query
    ? [{
        id: row.example_id,
        phrase_id: row.example_phrase_id,
        provider: row.example_provider,
        external_id: row.example_external_id,
        query: row.example_query,
        caption: row.example_caption || "",
        accent: row.example_accent || "",
        metadata: parseExampleMetadata(row.example_metadata),
        created_at: row.example_created_at || "",
      }]
    : []);
}

export async function backfillTranslations(userId: string, request: Request) {
  try {
    const db = getD1();
    const missing = await db.prepare(`
      SELECT p.id, p.text, p.source_type
      FROM phrases AS p
      LEFT JOIN phrase_progress AS progress
        ON progress.phrase_id = p.id AND progress.user_id = ?
      WHERE (p.source_type = 'preset' OR p.owner_id = ?)
        AND COALESCE(progress.status, 'pick') != 'pick'
        AND progress.practice_meaning_id IS NULL
        AND p.translation = ''
        AND NOT EXISTS (
          SELECT 1
          FROM phrase_meanings AS meaning
          WHERE meaning.user_id = ? AND meaning.phrase_id = p.id
        )
      ORDER BY p.updated_at ASC
    `).bind(userId, userId, userId).all<{
      id: string;
      text: string;
      source_type: "preset" | "custom";
    }>();
    if (!missing.results.length) return;

    for (let offset = 0; offset < missing.results.length; offset += 50) {
      const rows = missing.results.slice(offset, offset + 50);
      const translations = await translateEnglishToNativeLanguage(rows.map((row) => row.text), "", { request });
      for (const [index, row] of rows.entries()) {
        await savePracticeCards(db, userId, [{
          text: row.text, translation: translations[index], automatic: true, sourceId: row.id,
        }]);
      }
    }
  } catch (error) {
    if (error instanceof DeepLError && (error.code === "plan_required" || error.code === "quota_exhausted"
      || error.code === "unsupported_language")) return;
    console.error("Phrase translation backfill failed:", error);
  }
}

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

function cleanText(value: unknown) {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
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

const phraseProjection = `
  SELECT
    p.id, p.text, p.pattern, p.ipa,
    ${practiceTranslation} AS translation,
    ${practiceContext} AS context,
    p.source_type, p.catalog_order,
    COALESCE(progress.status, 'pick') AS status, progress.practice_meaning_id,
    p.created_at, COALESCE(progress.updated_at, p.updated_at) AS updated_at,
    analysis.kind AS analysis_kind,
    analysis.rank AS analysis_rank,
    analysis.pattern AS analysis_pattern,
    analysis.ipa AS analysis_ipa,
    analysis.search_query AS analysis_search_query,
    analysis.alternate_query AS analysis_alternate_query,
    CASE WHEN count(mechanisms.mechanism) > 0
      THEN json_group_array(json_array(mechanisms.mechanism, mechanisms.display_order))
      ELSE '[]'
    END AS mechanisms_json
  FROM phrases AS p
  LEFT JOIN phrase_progress AS progress
    ON progress.phrase_id = p.id AND progress.user_id = ?
  ${personalMeaningJoin}
  LEFT JOIN catalog_phrase_analysis AS analysis
    ON analysis.phrase_id = p.id AND analysis.active = 1
  LEFT JOIN phrase_mechanisms AS mechanisms
    ON mechanisms.phrase_id = p.id
`;

export async function GET(request: Request) {
  const user = await getCurrentUser(request);
  if (!user) return unauthorizedResponse();

  try {
    const db = getD1();
    const phraseId = cleanText(new URL(request.url).searchParams.get("id")).slice(0, 120);
    if (phraseId) {
      const result = await db.prepare(`${phraseProjection}
        WHERE p.id = ? AND (p.source_type = 'preset' OR p.owner_id = ?)
        GROUP BY p.id
      `).bind(user.subject, user.subject, phraseId, user.subject).all<CatalogJoinedRow>();
      const examples = await db.prepare(`
        SELECT
          id AS example_id,
          phrase_id AS example_phrase_id,
          provider AS example_provider,
          external_id AS example_external_id,
          query AS example_query,
          caption AS example_caption,
          accent AS example_accent,
          metadata AS example_metadata,
          created_at AS example_created_at
        FROM phrase_examples
        WHERE user_id = ? AND phrase_id = ?
        ORDER BY created_at DESC
      `).bind(user.subject, phraseId).all<EmbeddedExampleRow>();
      return Response.json({
        phrases: mapPhraseRows(result.results),
        examples: embeddedExamples(examples.results),
        user: publicUser(user),
      });
    }

    const result = await db.prepare(`${phraseProjection}
      WHERE p.source_type = 'preset' OR p.owner_id = ?
      GROUP BY p.id
      ORDER BY
        CASE WHEN COALESCE(progress.status, 'pick') = 'pick' THEN 0 ELSE 1 END,
        CASE WHEN COALESCE(progress.status, 'pick') = 'pick' THEN p.catalog_order END ASC,
        p.updated_at DESC
    `).bind(user.subject, user.subject, user.subject).all<CatalogJoinedRow & { practice_meaning_id: string | null }>();
    const phrases = mapPhraseRows(result.results);
    if (new URL(request.url).searchParams.get("export") === "words") {
      const words = phrases.filter(row => row.status !== "pick")
        .map(({ text, translation, context, status }) => ({ text, translation, context, status }));
      return Response.json({ words }, { headers: {
        "Cache-Control": "private, no-store",
        "Content-Disposition": 'attachment; filename="unmumble-words.json"',
      } });
    }
    const needsBackfill = result.results.some((row) =>
      row.status !== "pick" && !row.translation && row.practice_meaning_id === null);
    const body = JSON.stringify({ phrases, user: publicUser(user) });
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body));
    const hash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
    const etag = `W/"phrases-${user.subject}-${hash}"`;
    const cacheHeaders: Record<string, string> = {
      "Cache-Control": "private, no-cache",
      ETag: etag,
    };
    if (needsBackfill) {
      cacheHeaders["X-Unmumble-Backfill"] = "1";
    } else if (request.headers.get("if-none-match") === etag) {
      return new Response(null, { status: 304, headers: cacheHeaders });
    }
    return new Response(body, {
      headers: {
        ...cacheHeaders,
        "Content-Type": "application/json",
      },
    });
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

function parseClientUpdatedAt(value: unknown, nowMs: number): string | null {
  if (typeof value !== "string") return null;
  const parsedMs = Date.parse(value);
  if (!Number.isFinite(parsedMs) || parsedMs < MIN_PRACTICE_TIMESTAMP_MS || parsedMs > nowMs + 5 * 60_000) {
    return null;
  }
  return new Date(Math.min(parsedMs, nowMs)).toISOString();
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
    };
    const nowMs = Date.now();
    const createdAt = new Date(nowMs).toISOString();

    if (payload.reorders !== undefined) {
      if (!Array.isArray(payload.reorders) || payload.reorders.length === 0 || payload.reorders.length > 200) {
        return Response.json({ error: "Invalid phrase reorder request." }, { status: 400 });
      }
      const entries: Array<{ id: string; status: string; updated_at: string }> = [];
      const seenIds = new Set<string>();
      for (const raw of payload.reorders) {
        const entry = raw && typeof raw === "object" ? raw as { id?: unknown; status?: unknown; updated_at?: unknown } : null;
        const entryId = cleanText(entry?.id);
        const entryStatus = cleanText(entry?.status);
        const entryUpdatedAt = parseClientUpdatedAt(entry?.updated_at, nowMs);
        if (!entryId || seenIds.has(entryId) || !statuses.has(entryStatus) || entryStatus === "pick" || !entryUpdatedAt) {
          return Response.json({ error: "Invalid phrase reorder request." }, { status: 400 });
        }
        seenIds.add(entryId);
        entries.push({ id: entryId, status: entryStatus, updated_at: entryUpdatedAt });
      }

      const db = getD1();
      const statements = [];
      for (const entry of entries) {
        const phrase = await readPracticePhrase(db, user.subject, entry.id);
        if (!phrase || phrase.status !== entry.status) {
          return Response.json({ error: "Phrase not found." }, { status: 404 });
        }
        statements.push(
          upsertPhraseProgressStatement(db, user.subject, entry.id, entry.status, createdAt, entry.updated_at),
        );
      }
      await db.batch(statements);
      return Response.json({ ok: true, reorders: entries });
    }

    const id = cleanText(payload.id);
    const status = cleanText(payload.status);
    if (!id || !statuses.has(status)) {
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
    const translation = status === "pick" || reorderingOnly || phrase.practice_meaning_id === ""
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
