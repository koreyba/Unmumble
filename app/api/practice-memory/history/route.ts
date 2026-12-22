import { getD1 } from "@/db";
import { getCurrentUser, unauthorizedResponse } from "@/lib/auth";
import {
  cleanErrorContext,
  deletePracticeEvent,
  getReviewBoard,
  isPracticeTimestamp,
  listPracticeHistory,
  PRACTICE_RATINGS,
  PRACTICE_READ_LIMIT,
  restorePracticeEvent,
  type PracticeRating,
} from "@/lib/vocabulary/spaced-repetition";

function isRating(value: unknown): value is PracticeRating {
  return typeof value === "string" && (PRACTICE_RATINGS as readonly string[]).includes(value);
}

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const user = await getCurrentUser(request);
  if (!user) return unauthorizedResponse();

  try {
    const params = new URL(request.url).searchParams;
    const phraseId = (params.get("phraseId") ?? "").trim();
    if (!phraseId || phraseId.length > 120) {
      return Response.json({ error: "Phrase is required." }, { status: 400 });
    }
    const rawLimit = params.get("limit");
    const parsedLimit = rawLimit ? Number(rawLimit) : PRACTICE_READ_LIMIT;
    const limit = Number.isSafeInteger(parsedLimit) && parsedLimit >= 1
      ? Math.min(parsedLimit, PRACTICE_READ_LIMIT)
      : PRACTICE_READ_LIMIT;
    const practicedAt = params.get("practicedAt");
    const eventId = params.get("eventId");
    if (Boolean(practicedAt) !== Boolean(eventId)) {
      return Response.json({ error: "Incomplete cursor." }, { status: 400 });
    }
    const cursor = practicedAt && eventId
      ? { phraseId, practicedAt, eventId }
      : undefined;
    if (cursor && (!isPracticeTimestamp(cursor.practicedAt) || cursor.eventId.length > 120)) {
      return Response.json({ error: "Invalid cursor." }, { status: 400 });
    }

    const page = await listPracticeHistory(getD1(), user.subject, phraseId, { limit, cursor });
    if (!page.ok) {
      return Response.json({ error: page.error }, { status: 404 });
    }
    return Response.json(page, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("Practice history GET failed:", error);
    return Response.json({ error: "Could not load practice history." }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  const user = await getCurrentUser(request);
  if (!user) return unauthorizedResponse();

  try {
    const payload = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const phraseId = typeof payload?.phraseId === "string" ? payload.phraseId.trim() : "";
    const eventId = typeof payload?.eventId === "string" ? payload.eventId.trim() : "";
    if (!phraseId || phraseId.length > 120 || !eventId || eventId.length > 120) {
      return Response.json({ error: "Provide a valid phraseId and eventId." }, { status: 400 });
    }

    const db = getD1();
    const deleted = await deletePracticeEvent(db, user.subject, phraseId, eventId);
    if (!deleted) {
      return Response.json({ error: "Practice event not found." }, { status: 404 });
    }
    const board = await getReviewBoard(db, user.subject);
    return Response.json({ ...deleted, board });
  } catch (error) {
    console.error("Practice history DELETE failed:", error);
    return Response.json({ error: "Could not delete practice entry." }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const user = await getCurrentUser(request);
  if (!user) return unauthorizedResponse();

  try {
    const payload = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const phraseId = typeof payload?.phraseId === "string" ? payload.phraseId.trim() : "";
    const eventId = typeof payload?.eventId === "string" ? payload.eventId.trim() : "";
    const rating = payload?.rating;
    const rawErrorContext = payload?.errorContext === undefined || payload?.errorContext === null
      ? ""
      : typeof payload.errorContext === "string"
        ? payload.errorContext
        : null;
    if (!phraseId || phraseId.length > 120 || !eventId || eventId.length > 120 || !isRating(rating) || rawErrorContext === null) {
      return Response.json({ error: "Provide valid phraseId, eventId, and rating." }, { status: 400 });
    }
    const cleaned = cleanErrorContext(rating, rawErrorContext);
    if (!cleaned.ok) {
      return Response.json({ error: cleaned.error }, { status: 400 });
    }

    const db = getD1();
    const restored = await restorePracticeEvent(db, user.subject, phraseId, eventId, rating, cleaned.value);
    if (!restored) {
      return Response.json({ error: "Practice event not found." }, { status: 404 });
    }
    const board = await getReviewBoard(db, user.subject);
    return Response.json({ ...restored, board });
  } catch (error) {
    console.error("Practice history PATCH failed:", error);
    return Response.json({ error: "Could not restore practice entry." }, { status: 500 });
  }
}
