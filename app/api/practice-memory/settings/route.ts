import { getD1 } from "@/db";
import { getCurrentUser, unauthorizedResponse } from "@/lib/auth";
import { setAutoMoveToLearned } from "@/lib/vocabulary/spaced-repetition";
import { privateJson, requireSameOrigin, reviewRequest } from "../shared";

export const dynamic = "force-dynamic";

export async function PUT(request: Request) {
  const csrfError = requireSameOrigin(request);
  if (csrfError) return csrfError;
  const user = await getCurrentUser(request);
  if (!user) return unauthorizedResponse();
  const client = await reviewRequest(request, user.subject);
  if (client instanceof Response) return client;

  try {
    const payload = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const autoMoveToLearned = payload?.autoMoveToLearned;
    if (typeof autoMoveToLearned !== "boolean") {
      return privateJson({ error: "Provide autoMoveToLearned as true or false." }, 400);
    }
    await setAutoMoveToLearned(getD1(), user.subject, autoMoveToLearned);
    return privateJson({ autoMoveToLearned });
  } catch (error) {
    console.error("Practice settings PUT failed:", error);
    return privateJson({ error: "Could not save the setting." }, 500);
  }
}
