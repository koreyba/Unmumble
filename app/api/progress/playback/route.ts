import { visiblePhraseSql } from "@/lib/vocabulary/visibility";
import { learningLanguage } from "@/lib/learning-context";
import { languages } from "@/lib/learning-language";
import { getD1 } from "@/db";
import { localDateOf } from "@/lib/vocabulary/page-filters";
import { isYouTubeVideoId } from "@/lib/youtube-player";
import { PRIVATE_NO_STORE_HEADERS, privateJson, readBoundedId, readTimeZone } from "../../practice-memory/shared";
import { readProgressWrite } from "../write";

export const dynamic = "force-dynamic";

// A new play of the same phrase tomorrow extends the streak without earning a second phrase.
export async function POST(request: Request) {
  const write = await readProgressWrite(request);
  if (write instanceof Response) return write;
  const { userId, payload } = write;
  const { timeZone, ...item } = payload;
  const zone = readTimeZone(timeZone);
  if (!zone.ok) return privateJson({ error: zone.error }, 400);
  const phraseId = readBoundedId(item.phraseId);
  const { videoId, listened } = item;
  if (Object.keys(item).length !== 1 || (!phraseId && !isYouTubeVideoId(videoId) && listened !== true)) {
    return privateJson({ error: "Provide a phrase, video or listening event." }, 400);
  }

  try {
    const db = getD1();
    const now = new Date().toISOString();
    const day = localDateOf(now, zone.value);
    const recordDay = "INSERT INTO progress_playback_days (user_id, learning_language, day)";
    const once = "ON CONFLICT(user_id, learning_language, day) DO NOTHING";
    if (phraseId) {
      // Invalid or inaccessible items must not qualify as practice.
      await db.batch([
        db.prepare(`
          INSERT INTO progress_listens (user_id, phrase_id)
          SELECT ?1, id FROM phrases WHERE id = ?2 AND ${visiblePhraseSql("phrases", "?1")}
          ON CONFLICT(user_id, phrase_id) DO NOTHING
        `).bind(userId, phraseId),
        db.prepare(`
          ${recordDay}
          SELECT ?1, '${learningLanguage()}', ?2 FROM phrases WHERE id = ?3
            AND ${visiblePhraseSql("phrases", "?1")}
          ${once}
        `).bind(userId, day, phraseId),
      ]);
    } else {
      // Free searches and spoken selections need no saved item or transcript.
      const playback = db.prepare(`${recordDay} VALUES (?, '${learningLanguage()}', ?) ${once}`).bind(userId, day);
      if (isYouTubeVideoId(videoId)) {
        await db.batch([playback, db.prepare(`
          UPDATE saved_videos SET first_played_at = ?
          WHERE user_id = ? AND language = '${languages[learningLanguage()].youglish}' AND youtube_video_id = ? AND first_played_at IS NULL
        `).bind(now, userId, videoId)]);
      } else {
        await playback.run();
      }
    }
    return new Response(null, { status: 204, headers: PRIVATE_NO_STORE_HEADERS });
  } catch {
    return privateJson({ error: "Could not record playback." }, 500);
  }
}
