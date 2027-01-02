import { getD1 } from "@/db";
import { getCurrentUser, unauthorizedResponse } from "@/lib/auth";
import { learningLanguage } from "@/lib/learning-context";
import { languages } from "@/lib/learning-language";
import { normalizeStoredVideoProgress, readVideoProgressInput } from "@/lib/video-history";
import { parseVideoTime } from "@/lib/video-time";
import { visiblePhraseSql } from "@/lib/vocabulary/visibility";
import { isYouTubeVideoId } from "@/lib/youtube-player";

export const dynamic = "force-dynamic";
const MAX_BODY_LENGTH = 16_384;
const videoColumns = `id, youtube_video_id, origin_phrase_id, origin_query, restore_query,
  restore_anchor_seconds, origin_caption, language, accent, resume_seconds, resume_caption_id,
  resume_caption_text, progress_updated_at, created_at, updated_at`;

type SavedVideoRow = {
  id: string;
  youtube_video_id: string;
  origin_phrase_id: string | null;
  origin_query: string;
  restore_query: string;
  restore_anchor_seconds: number;
  origin_caption: string;
  language: string;
  accent: string;
  resume_seconds: number;
  resume_caption_id: string;
  resume_caption_text: string;
  progress_updated_at: string | null;
  created_at: string;
  updated_at: string;
};

function cleanText(value: unknown, limit: number) {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, limit) : "";
}

function publicVideo(row: SavedVideoRow) {
  return {
    id: row.id,
    videoId: row.youtube_video_id,
    originPhraseId: row.origin_phrase_id || "",
    originQuery: row.origin_query,
    restoreQuery: row.restore_query,
    restoreAnchorTime: row.restore_anchor_seconds,
    originCaption: row.origin_caption,
    language: row.language,
    accent: row.accent,
    progress: normalizeStoredVideoProgress({
      seconds: row.resume_seconds,
      captionId: row.resume_caption_id,
      captionText: row.resume_caption_text,
      updatedAt: row.progress_updated_at,
    }),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function json(value: unknown, init: ResponseInit = {}) {
  const headers = new Headers(init.headers);
  headers.set("Cache-Control", "no-store");
  return Response.json(value, { ...init, headers });
}

// An origin can be cleared by a foreign key without changing the saved video's timestamp.
async function videoListEtag(subject: string, body: string) {
  const bytes = new TextEncoder().encode(`${JSON.stringify([subject, learningLanguage()])}\n${body}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const hash = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
  return `W/"videos-${hash}"`;
}

export async function GET(request: Request) {
  const user = await getCurrentUser(request);
  if (!user) return unauthorizedResponse();

  try {
    // Trainer only needs membership to disable Save. Avoid sending up to 200
    // transcripts and resume positions on every open of a phrase.
    const idsOnly = new URL(request.url).searchParams.get("fields") === "id";
    const query = getD1().prepare(`
      SELECT ${idsOnly ? "youtube_video_id" : videoColumns}
      FROM saved_videos
      WHERE user_id = ? AND language = ? AND restore_query <> '' AND restore_anchor_seconds >= 0
      ORDER BY updated_at DESC, id ASC
      LIMIT 200
    `).bind(user.subject, languages[learningLanguage()].youglish);
    if (idsOnly) {
      const result = await query.all<Pick<SavedVideoRow, "youtube_video_id">>();
      return json({ videos: result.results.map(row => ({ videoId: row.youtube_video_id })) });
    }
    const result = await query.all<SavedVideoRow>();
    const body = JSON.stringify({ videos: result.results.map(publicVideo) });
    const etag = await videoListEtag(user.subject, body);
    const cacheHeaders: Record<string, string> = {
      "Cache-Control": "private, no-cache",
      ETag: etag,
    };
    if (request.headers.get("if-none-match") === etag) {
      return new Response(null, { status: 304, headers: cacheHeaders });
    }
    return new Response(body, { headers: { ...cacheHeaders, "Content-Type": "application/json" } });
  } catch (error) {
    console.error("Videos GET failed:", error instanceof Error ? error.message : "unknown error");
    return json({ error: "Could not load saved videos." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const user = await getCurrentUser(request);
  if (!user) return unauthorizedResponse();

  try {
    const declaredLength = Number(request.headers.get("content-length") || 0);
    if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_LENGTH) {
      return json({ error: "Request body is too large." }, { status: 413 });
    }
    const rawBody = await request.text();
    if (rawBody.length > MAX_BODY_LENGTH) {
      return json({ error: "Request body is too large." }, { status: 413 });
    }
    let payload: Record<string, unknown>;
    try {
      const parsed = JSON.parse(rawBody) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("invalid body");
      payload = parsed as Record<string, unknown>;
    } catch {
      return json({ error: "Invalid JSON body." }, { status: 400 });
    }
    const videoId = cleanText(payload.videoId, 20);
    const originPhraseId = cleanText(payload.originPhraseId, 120);
    const originQuery = cleanText(payload.originQuery, 240);
    const restoreQuery = cleanText(payload.restoreQuery, 240);
    const restoreAnchorTime = parseVideoTime(payload.restoreAnchorTime);
    const originCaption = cleanText(payload.originCaption, 1_000);
    const study = learningLanguage();
    const language = languages[study].youglish;
    const requestedLanguage = cleanText(payload.language, 20).toLocaleLowerCase("en");
    const accent = cleanText(payload.accent, 20).toLocaleLowerCase("en");
    const progressResult = readVideoProgressInput(payload.progress);
    const validLanguage = !requestedLanguage || requestedLanguage === language;
    const validAccent = !accent || (languages[study].accents && (accent === "us" || accent === "uk"));
    if (!isYouTubeVideoId(videoId) || !originQuery || !restoreQuery || restoreAnchorTime === null) {
      return json({ error: "A valid YouTube video, display query, restore query, and restore anchor are required." }, { status: 400 });
    }
    if (!validLanguage || !validAccent) {
      return json({ error: "Unsupported YouGlish language or accent." }, { status: 400 });
    }
    if (!progressResult.ok) {
      return json({ error: progressResult.error }, { status: 400 });
    }

    const db = getD1();
    const now = new Date().toISOString();
    const progress = progressResult.value;
    const progressProvided = progress !== null;
    // Validate the optional phrase and return the canonical row in the same statement.
    // During the key transition either unique index may be active. Restrict
    // updates to the same account, course and video, even on an id collision.
    const id = "video-" + crypto.randomUUID();
    const row = await db.prepare(`
      INSERT INTO saved_videos
        (id, user_id, youtube_video_id, origin_phrase_id, origin_query, restore_query, restore_anchor_seconds,
          origin_caption, language, accent,
          resume_seconds, resume_caption_id, resume_caption_text, progress_updated_at, created_at, updated_at)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
      WHERE ?4 IS NULL OR EXISTS (
        SELECT 1 FROM phrases AS p
        WHERE p.id = ?4 AND ${visiblePhraseSql()}
      )
      ON CONFLICT DO UPDATE SET
        origin_phrase_id = CASE
          WHEN excluded.origin_phrase_id IS NOT NULL THEN excluded.origin_phrase_id
          ELSE saved_videos.origin_phrase_id
        END,
        origin_query = CASE
          WHEN excluded.origin_query <> '' THEN excluded.origin_query
          ELSE saved_videos.origin_query
        END,
        restore_query = excluded.restore_query,
        restore_anchor_seconds = excluded.restore_anchor_seconds,
        origin_caption = CASE
          WHEN excluded.origin_caption <> '' THEN excluded.origin_caption
          ELSE saved_videos.origin_caption
        END,
        accent = excluded.accent,
        resume_seconds = CASE
          WHEN excluded.progress_updated_at IS NOT NULL THEN excluded.resume_seconds
          ELSE saved_videos.resume_seconds
        END,
        resume_caption_id = CASE
          WHEN excluded.progress_updated_at IS NOT NULL THEN excluded.resume_caption_id
          ELSE saved_videos.resume_caption_id
        END,
        resume_caption_text = CASE
          WHEN excluded.progress_updated_at IS NOT NULL THEN excluded.resume_caption_text
          ELSE saved_videos.resume_caption_text
        END,
        progress_updated_at = CASE
          WHEN excluded.progress_updated_at IS NOT NULL THEN excluded.progress_updated_at
          ELSE saved_videos.progress_updated_at
        END,
        updated_at = excluded.updated_at
      WHERE saved_videos.user_id = excluded.user_id AND saved_videos.language = excluded.language
        AND saved_videos.youtube_video_id = excluded.youtube_video_id
      RETURNING ${videoColumns}
    `).bind(
      id,
      user.subject,
      videoId,
      originPhraseId || null,
      originQuery,
      restoreQuery,
      restoreAnchorTime,
      originCaption,
      language,
      accent,
      progress?.seconds || 0,
      progress?.captionId || "",
      progress?.captionText || "",
      progressProvided ? now : null,
      now,
      now,
      user.subject,
    ).first<SavedVideoRow>();
    if (!row) return json({ error: "Origin phrase not found." }, { status: 404 });
    const created = row.id === id;
    return json({ video: publicVideo(row), created }, { status: created ? 201 : 200 });
  } catch (error) {
    console.error("Videos POST failed:", error instanceof Error ? error.message : "unknown error");
    return json({ error: "Could not save the video." }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  const user = await getCurrentUser(request);
  if (!user) return unauthorizedResponse();

  try {
    const id = cleanText(new URL(request.url).searchParams.get("id"), 160);
    if (!id) return json({ error: "Saved video is required." }, { status: 400 });
    const result = await getD1().prepare(`
      DELETE FROM saved_videos
      WHERE id = ? AND user_id = ? AND language = ?
    `).bind(id, user.subject, languages[learningLanguage()].youglish).run();
    if (!result.meta.changes) return json({ error: "Saved video not found." }, { status: 404 });
    return json({ deleted: true });
  } catch (error) {
    console.error("Videos DELETE failed:", error instanceof Error ? error.message : "unknown error");
    return json({ error: "Could not delete the saved video." }, { status: 500 });
  }
}
