import { getD1 } from "@/db";
import { readBoundedJsonObject } from "@/lib/ai-chat/contracts";
import { getCurrentUser, unauthorizedResponse } from "@/lib/auth";
import { normalizeName, preferredName, type NameFields } from "@/lib/preferred-name";
import { privateJson, requireSameOrigin } from "../../practice-memory/shared";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const user = await getCurrentUser(request);
  if (!user) return unauthorizedResponse();
  if (user.subject.startsWith("demo:")) return privateJson({ error: "Shared account." }, 403);
  const profile = await getD1().prepare("SELECT display_name, given_name, preferred_name FROM users WHERE id = ?")
    .bind(user.subject).first<NameFields>();
  if (!profile) return unauthorizedResponse();
  return privateJson({ accountId: user.subject, name: preferredName(profile) });
}

export async function PUT(request: Request) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const user = await getCurrentUser(request);
  if (!user) return unauthorizedResponse();
  if (user.subject.startsWith("demo:")) return privateJson({ error: "Shared account." }, 403);
  const body = await readBoundedJsonObject(request, 1024);
  if (!body.ok) return privateJson({ error: "Invalid request." }, body.error.status);
  if (body.value.accountId !== user.subject) return privateJson({ error: "Account changed." }, 409);
  const name = normalizeName(body.value.name);
  if (name === null) return privateJson({ error: "Invalid name." }, 400);
  const result = await getD1().prepare("UPDATE users SET preferred_name = ?, updated_at = ? WHERE id = ?")
    .bind(name, new Date().toISOString(), user.subject).run();
  if (!result.meta.changes) return unauthorizedResponse();
  return privateJson({ name });
}
