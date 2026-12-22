import { getD1 } from "@/db";
import { getCurrentUser, unauthorizedResponse } from "@/lib/auth";
import {
  getReviewBoard,
  PRACTICE_RATINGS,
  recordPracticeReviews,
  type PracticeRating,
} from "@/lib/vocabulary/spaced-repetition";

export const dynamic = "force-dynamic";

function isRating(value: unknown): value is PracticeRating {
  return typeof value === "string" && (PRACTICE_RATINGS as readonly string[]).includes(value);
}

export async function GET(request: Request) {
  const user = await getCurrentUser(request);
  if (!user) return unauthorizedResponse();

  try {
    const board = await getReviewBoard(getD1(), user.subject);
    return Response.json(board, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("Practice memory GET failed:", error);
    return Response.json({ error: "Could not load review queue." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const user = await getCurrentUser(request);
  if (!user) return unauthorizedResponse();

  try {
    const payload = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const phraseId = typeof payload?.phraseId === "string" ? payload.phraseId.trim() : "";
    const rating = payload?.rating;
    const errorContext = payload?.errorContext === undefined || payload?.errorContext === null
      ? undefined
      : typeof payload.errorContext === "string"
        ? payload.errorContext
        : null;
    if (!phraseId || phraseId.length > 120 || !isRating(rating) || errorContext === null) {
      return Response.json({ error: "Provide a valid phraseId and rating." }, { status: 400 });
    }

    const db = getD1();
    const recorded = await recordPracticeReviews(db, user.subject, [
      { phraseId, rating, ...(errorContext !== undefined ? { errorContext } : {}) },
    ]);
    const item = recorded.results[0];
    if (!item?.ok) {
      return Response.json({ error: item?.error || "Could not save review." }, { status: 400 });
    }
    const board = await getReviewBoard(db, user.subject);
    return Response.json({ result: item, board });
  } catch (error) {
    console.error("Practice memory POST failed:", error);
    return Response.json({ error: "Could not save review." }, { status: 500 });
  }
}
