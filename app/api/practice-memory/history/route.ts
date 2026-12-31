import { getD1 } from "@/db";
import { getCurrentUser, unauthorizedResponse } from "@/lib/auth";
import {
  clampLimit,
  deletePracticeEvent,
  isPracticeTimestamp,
  listPracticeHistory,
  PRACTICE_READ_LIMIT,
  restorePracticeEvent,
} from "@/lib/vocabulary/spaced-repetition";
import { boardAfterCommit } from "../after-commit";
import { isRating, privateJson, readBoundedId, readErrorContext, readTimeZone, requireSameOrigin, reviewRequest } from "../shared";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const user = await getCurrentUser(request);
  if (!user) return unauthorizedResponse();
  const client = await reviewRequest(request, user.subject);
  if (client instanceof Response) return client;

  try {
    const params = new URL(request.url).searchParams;
    const phraseId = readBoundedId(params.get("phraseId"));
    if (!phraseId) {
      return privateJson({ error: "Phrase is required." }, 400);
    }
    const rawLimit = params.get("limit");
    const limit = clampLimit(rawLimit ? Number(rawLimit) : undefined, PRACTICE_READ_LIMIT);
    const practicedAt = params.get("practicedAt");
    const rawEventId = params.get("eventId");
    const eventId = rawEventId ? readBoundedId(rawEventId) : "";
    if (Boolean(practicedAt) !== Boolean(rawEventId)) {
      return privateJson({ error: "Incomplete cursor." }, 400);
    }
    const cursor = practicedAt && rawEventId
      ? { phraseId, practicedAt, eventId }
      : undefined;
    if (cursor && (!isPracticeTimestamp(cursor.practicedAt) || !cursor.eventId)) {
      return privateJson({ error: "Invalid cursor." }, 400);
    }

    const page = await listPracticeHistory(getD1(), user.subject, phraseId, { limit, cursor });
    if (!page.ok) {
      return privateJson({ error: page.error }, 404);
    }
    return privateJson(page);
  } catch (error) {
    console.error("Practice history GET failed:", error);
    return privateJson({ error: "Could not load practice history." }, 500);
  }
}

export async function DELETE(request: Request) {
  const csrfError = requireSameOrigin(request);
  if (csrfError) return csrfError;
  const user = await getCurrentUser(request);
  if (!user) return unauthorizedResponse();
  const client = await reviewRequest(request, user.subject);
  if (client instanceof Response) return client;

  try {
    const payload = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const phraseId = readBoundedId(payload?.phraseId);
    const eventId = readBoundedId(payload?.eventId);
    if (!phraseId || !eventId) {
      return privateJson({ error: "Provide a valid phraseId and eventId." }, 400);
    }
    const timeZone = readTimeZone(payload?.timeZone);
    if (!timeZone.ok) {
      return privateJson({ error: timeZone.error }, 400);
    }

    const db = getD1();
    const now = new Date();
    const deleted = await deletePracticeEvent(db, user.subject, phraseId, eventId, now);
    if (!deleted) {
      return privateJson({ error: "Practice event not found." }, 404);
    }
    const board = await boardAfterCommit(db, user.subject, now, timeZone.value, client.requestId);
    return privateJson({ ...deleted, ...board });
  } catch (error) {
    console.error("Practice history DELETE failed:", error);
    return privateJson({ error: "Could not delete practice entry." }, 500);
  }
}

export async function PATCH(request: Request) {
  const csrfError = requireSameOrigin(request);
  if (csrfError) return csrfError;
  const user = await getCurrentUser(request);
  if (!user) return unauthorizedResponse();
  const client = await reviewRequest(request, user.subject);
  if (client instanceof Response) return client;

  try {
    const payload = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const phraseId = readBoundedId(payload?.phraseId);
    const eventId = readBoundedId(payload?.eventId);
    const rating = payload?.rating;
    const expectedRaw = payload?.expected as Record<string, unknown> | undefined;
    const expectedRating = expectedRaw?.rating;
    if (!phraseId || !eventId || !isRating(rating) || !isRating(expectedRating)) {
      return privateJson({ error: "Provide valid phraseId, eventId, rating, and expected rating." }, 400);
    }
    const nextNote = readErrorContext(rating, payload?.errorContext);
    if (!nextNote.ok) {
      return privateJson({ error: nextNote.error }, 400);
    }
    const expectedNote = readErrorContext(expectedRating, expectedRaw?.errorContext);
    if (!expectedNote.ok) {
      return privateJson({ error: expectedNote.error }, 400);
    }
    const timeZone = readTimeZone(payload?.timeZone);
    if (!timeZone.ok) {
      return privateJson({ error: timeZone.error }, 400);
    }

    const db = getD1();
    const now = new Date();
    const restored = await restorePracticeEvent(
      db,
      user.subject,
      phraseId,
      eventId,
      rating,
      nextNote.value ?? "",
      { rating: expectedRating, errorContext: expectedNote.value ?? "" },
      now,
      payload?.undoMove === true,
    );
    if (!restored.ok) {
      return privateJson(
        { error: restored.reason === "conflict" ? "Practice entry changed in another tab." : "Practice event not found." },
        restored.reason === "conflict" ? 409 : 404,
      );
    }
    const board = await boardAfterCommit(db, user.subject, now, timeZone.value, client.requestId);
    return privateJson({ restored: true, phraseId: restored.phraseId, eventId: restored.eventId, practice: restored.practice, ...board });
  } catch (error) {
    console.error("Practice history PATCH failed:", error);
    return privateJson({ error: "Could not restore practice entry." }, 500);
  }
}
