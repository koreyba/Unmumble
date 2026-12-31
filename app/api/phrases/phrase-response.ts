import { LEGACY_OWNER_EMAIL } from "@/lib/auth";
import type { AuthenticatedUser } from "@/lib/user-context";
import { mapPhraseRows, type CatalogJoinedRow } from "@/lib/catalog/catalog-api";
import type { EmbeddedExampleRow, PhraseListRow } from "@/lib/vocabulary/phrase-list-query";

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

function publicUser(user: AuthenticatedUser) {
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

export function detailResponse(user: AuthenticatedUser, rows: CatalogJoinedRow[], examples: EmbeddedExampleRow[]) {
  return Response.json({
    phrases: mapPhraseRows(rows),
    examples: embeddedExamples(examples),
    user: publicUser(user),
  });
}

export async function listResponse(request: Request, user: AuthenticatedUser, rows: PhraseListRow[]) {
  const phrases = mapPhraseRows(rows);
  if (new URL(request.url).searchParams.get("export") === "words") {
    const words = phrases.filter(row => row.status !== "pick")
      .map(({ text, translation, context, status }) => ({ text, translation, context, status }));
    return Response.json({ words }, { headers: {
      "Cache-Control": "private, no-store",
      "Content-Disposition": 'attachment; filename="unmumble-words.json"',
    } });
  }
  const needsBackfill = rows.some((row) =>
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
}
