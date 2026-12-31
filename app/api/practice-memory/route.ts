import { getD1 } from "@/db";
import { getCurrentUser, unauthorizedResponse } from "@/lib/auth";
import { getTodayProgress } from "@/lib/progress/today";
import { INVALID_TIME_ZONE_ERROR } from "@/lib/vocabulary/page-filters";
import { getReviewBoard, recordPracticeReviews } from "@/lib/vocabulary/spaced-repetition";
import { boardAfterCommit } from "./after-commit";
import { isRating, privateJson, readBoundedId, readErrorContext, readTimeZone, requireSameOrigin, reviewRequest } from "./shared";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const user = await getCurrentUser(request);
  if (!user) return unauthorizedResponse();
  const client = await reviewRequest(request, user.subject);
  if (client instanceof Response) return client;

  try {
    const timeZoneValues = new URL(request.url).searchParams.getAll("timeZone");
    if (timeZoneValues.length > 1) {
      return privateJson({ error: INVALID_TIME_ZONE_ERROR }, 400);
    }
    const timeZone = readTimeZone(timeZoneValues.length === 0 ? undefined : timeZoneValues[0]);
    if (!timeZone.ok) {
      return privateJson({ error: timeZone.error }, 400);
    }

    const board = await getReviewBoard(getD1(), user.subject, new Date(), timeZone.value);
    return privateJson(board);
  } catch (error) {
    console.error("Practice memory GET failed:", error);
    return privateJson({ error: "Could not load review queue." }, 500);
  }
}

export async function POST(request: Request) {
  const csrfError = requireSameOrigin(request);
  if (csrfError) return csrfError;
  const user = await getCurrentUser(request);
  if (!user) return unauthorizedResponse();
  const client = await reviewRequest(request, user.subject);
  if (client instanceof Response) return client;

  try {
    const payload = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const phraseId = readBoundedId(payload?.phraseId);
    const rating = payload?.rating;
    if (!phraseId || !isRating(rating)) {
      return privateJson({ error: "Provide a valid phraseId and rating." }, 400);
    }
    const errorContext = readErrorContext(rating, payload?.errorContext);
    if (!errorContext.ok) {
      return privateJson({ error: errorContext.error }, 400);
    }
    const timeZone = readTimeZone(payload?.timeZone);
    if (!timeZone.ok) {
      return privateJson({ error: timeZone.error }, 400);
    }

    const db = getD1();
    const now = new Date();
    const recorded = await recordPracticeReviews(
      db,
      user.subject,
      [{ phraseId, rating, ...(errorContext.value !== undefined ? { errorContext: errorContext.value } : {}) }],
      now,
      { includeUndoMeta: true },
    );
    const item = recorded.results[0];
    if (!item?.ok) {
      const status = item?.error?.includes("not found") ? 404 : item?.error?.includes("changed") ? 409 : 400;
      return privateJson({ error: item?.error || "Could not save review." }, status);
    }
    const [board, progress] = await Promise.all([
      boardAfterCommit(db, user.subject, now, timeZone.value, client.requestId),
      // The review is already saved. Optional feedback must never turn it into a failed write.
      getTodayProgress(db, user.subject, item, timeZone.value, now).catch(() => undefined),
    ]);
    return privateJson({ result: item, ...board, progress });
  } catch (error) {
    console.error("Practice memory POST failed:", error);
    return privateJson({ error: "Could not save review." }, 500);
  }
}
