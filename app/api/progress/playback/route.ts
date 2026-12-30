import { getD1 } from "@/db";
import { isYouTubeVideoId } from "@/lib/youtube-player";
import { PRIVATE_NO_STORE_HEADERS, privateJson, readBoundedId } from "../../practice-memory/shared";
import { readProgressWrite } from "../write";

export const dynamic = "force-dynamic";

// Count unique played items, never a seek position or a client-supplied duration.
// Duplicate or unavailable items are indistinguishable and have no side effects.
export async function POST(request: Request) {
  const write = await readProgressWrite(request);
  if (write instanceof Response) return write;
  const { userId, payload } = write;
  const phraseId = readBoundedId(payload.phraseId);
  const videoId = payload.videoId;
  if (Object.keys(payload).length !== 1 || (!phraseId && !isYouTubeVideoId(videoId))) {
    return privateJson({ error: "Provide a phrase or video." }, 400);
  }

  try {
    const db = getD1();
    if (phraseId) {
      await db.prepare(`
        INSERT INTO progress_listens (user_id, phrase_id)
        SELECT ?1, id FROM phrases WHERE id = ?2 AND (source_type = 'preset' OR owner_id = ?1)
        ON CONFLICT(user_id, phrase_id) DO NOTHING
      `).bind(userId, phraseId).run();
    } else {
      await db.prepare(`
        UPDATE saved_videos SET first_played_at = ?
        WHERE user_id = ? AND youtube_video_id = ? AND first_played_at IS NULL
      `).bind(new Date().toISOString(), userId, videoId).run();
    }
    return new Response(null, { status: 204, headers: PRIVATE_NO_STORE_HEADERS });
  } catch {
    return privateJson({ error: "Could not record playback." }, 500);
  }
}
