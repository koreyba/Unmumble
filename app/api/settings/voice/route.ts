import { z } from "zod";
import { getD1 } from "@/db";
import { readBoundedJsonObject } from "@/lib/http/request";
import { getCurrentUser, unauthorizedResponse } from "@/lib/auth";
import { preferenceSchema, readVoice } from "@/lib/chat-audio/contract";
import { privateJson, requireSameOrigin } from "../../practice-memory/shared";

export const dynamic = "force-dynamic";
const change = z.strictObject({ accountId: z.string(), preference: preferenceSchema.nullable() });

export async function GET(request: Request) {
  const user = await getCurrentUser(request);
  if (!user) return unauthorizedResponse();
  if (user.subject.startsWith("demo:")) return privateJson({ error: "Shared account." }, 403);
  const row = await getD1().prepare("SELECT chat_voice FROM users WHERE id = ?")
    .bind(user.subject).first<{ chat_voice: string | null }>();
  if (!row) return unauthorizedResponse();
  return privateJson({ accountId: user.subject, preference: readVoice(row.chat_voice) });
}

// Only the user's confirmation button can invoke this route. There is no model
// tool for writes. Bind the request to the account that rendered the button.
export async function PUT(request: Request) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const user = await getCurrentUser(request);
  if (!user) return unauthorizedResponse();
  if (user.subject.startsWith("demo:")) return privateJson({ error: "Shared account." }, 403);
  const body = await readBoundedJsonObject(request, 1024);
  if (!body.ok) return privateJson({ error: "Invalid request." }, body.error.status);
  const result = change.safeParse(body.value);
  if (!result.success) return privateJson({ error: "Invalid voice." }, 400);
  const { accountId, preference } = result.data;
  if (accountId !== user.subject) return privateJson({ error: "Account changed." }, 409);
  const update = await getD1().prepare("UPDATE users SET chat_voice = ?, updated_at = ? WHERE id = ?")
    .bind(preference && JSON.stringify(preference), new Date().toISOString(), user.subject).run();
  if (!update.meta.changes) return unauthorizedResponse();
  return privateJson({ accountId, preference });
}
