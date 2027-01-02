import { catalogAnalysisSql } from "@/lib/catalog/analysis-sql";
import { languageFilter, learningLanguage } from "@/lib/learning-context";
import { languages } from "@/lib/learning-language";
import { getD1 } from "@/db";
import {
  mapCatalogRows,
  type CatalogProjectionRow,
} from "@/lib/catalog/catalog-api";
import {
  CONNECTED_SPEECH_MECHANISMS,
  PRACTICE_FORMATS,
} from "@/lib/catalog/connected-speech-catalog";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { catalog, connectedSpeech } = languages[learningLanguage()];
  if (!catalog) {
    return Response.json({ cards: [], formats: [], mechanisms: [] }, {
      headers: { "Cache-Control": "public, max-age=300" },
    });
  }
  try {
    const analysis = catalogAnalysisSql(connectedSpeech);
    const result = await getD1().prepare(`
      SELECT p.id, p.text, ${analysis.columns}
      FROM phrases AS p
      INNER JOIN catalog_phrase_analysis AS analysis ON analysis.phrase_id = p.id
      ${analysis.join}
      WHERE p.source_type = 'preset' AND analysis.active = 1 AND ${languageFilter("p")}
      ${analysis.group}
      ORDER BY
        CASE analysis.kind WHEN 'atom' THEN 1 WHEN 'lexicon' THEN 2 ELSE 3 END,
        analysis.rank
    `).all<CatalogProjectionRow>();

    const cards = mapCatalogRows(result.results);
    const body = JSON.stringify({
      cards,
      formats: connectedSpeech ? PRACTICE_FORMATS : { lexicon: PRACTICE_FORMATS.lexicon },
      mechanisms: connectedSpeech ? CONNECTED_SPEECH_MECHANISMS : {},
    });
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body));
    const hash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
    const etag = `W/"catalog-${hash}"`;
    const cacheHeaders = {
      "Cache-Control": "public, max-age=300, stale-while-revalidate=86400",
      ETag: etag,
    };

    if (request.headers.get("if-none-match") === etag) {
      return new Response(null, { status: 304, headers: cacheHeaders });
    }

    return new Response(body, {
      headers: {
        ...cacheHeaders,
        "Content-Type": "application/json",
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load the catalog.";
    return Response.json({ error: message }, {
      status: 500,
      headers: { "Cache-Control": "no-store" },
    });
  }
}
