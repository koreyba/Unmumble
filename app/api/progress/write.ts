import { readBoundedJsonObject } from "@/lib/ai-chat/contracts";
import { getCurrentUser, unauthorizedResponse } from "@/lib/auth";
import { isSharedDemo } from "@/lib/progress/store";
import { privateJson, requireSameOrigin } from "../practice-memory/shared";

export async function readProgressWrite(request: Request) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const user = await getCurrentUser(request);
  if (!user) return unauthorizedResponse();
  if (isSharedDemo(user.subject)) return privateJson({ error: "Shared demo is read-only." }, 403);
  if (!/^application\/json(?:;|$)/i.test(request.headers.get("Content-Type") ?? "")) {
    return privateJson({ error: "JSON required." }, 415);
  }
  const body = await readBoundedJsonObject(request, 2048);
  if (!body.ok) return privateJson({ error: "Invalid request." }, body.error.status);
  const { accountId, ...payload } = body.value;
  if (accountId !== user.subject) return privateJson({ error: "Account changed." }, 409);
  return { userId: user.subject, payload };
}
