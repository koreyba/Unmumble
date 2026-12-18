import { getD1 } from "@/db";
import { getCurrentUser, unauthorizedResponse } from "@/lib/auth";
import { VOCABULARY_LIMITS } from "@/lib/vocabulary/contracts";
import { translationKey } from "@/lib/vocabulary/card-match";
import { lookupPracticeCard } from "@/lib/vocabulary/practice-cards";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const user = await getCurrentUser(request);
  if (!user) return unauthorizedResponse();
  const body = await request.json().catch(() => null) as { text?: unknown; translation?: unknown } | null;
  const text = typeof body?.text === "string" ? body.text.normalize("NFC").trim().replace(/\s+/gu, " ") : "";
  const translation = typeof body?.translation === "string" ? body.translation.trim() : "";
  if (!text || text.length > VOCABULARY_LIMITS.entryTextCharacters
      || translation.length > VOCABULARY_LIMITS.meaningCharacters || !translationKey(translation)) {
    return Response.json({ error: "Enter a phrase and a translation." }, { status: 400 });
  }
  const match = await lookupPracticeCard(getD1(), user.subject, text, translation);
  return Response.json({ match }, { headers: { "Cache-Control": "private, no-store" } });
}
