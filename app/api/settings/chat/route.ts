import { z } from "zod";
import { getD1 } from "@/db";
import { getCurrentUser, unauthorizedResponse } from "@/lib/auth";
import { readBoundedJsonObject } from "@/lib/http/request";
import { customizationPatch, readCustomization, storedCustomizationPatch } from "@/lib/ai-chat/customization/settings";
import { learningLanguage } from "@/lib/learning-context";
import { privateJson, requireSameOrigin } from "../../practice-memory/shared";

export const dynamic = "force-dynamic";
const change = z.strictObject({ accountId: z.string(), patch: customizationPatch });
type SettingsRow = { chat_customization: string };

function settingsResponse(accountId: string, row: SettingsRow | null) {
  if (!row) return unauthorizedResponse();
  return privateJson({ accountId, settings: readCustomization(row.chat_customization, learningLanguage()) });
}

export async function GET(request: Request) {
  const user = await getCurrentUser(request);
  if (!user) return unauthorizedResponse();
  if (user.subject.startsWith("demo:")) return privateJson({ error: "Shared account." }, 403);
  const row = await getD1().prepare("SELECT chat_customization FROM users WHERE id = ?")
    .bind(user.subject).first<SettingsRow>();
  return settingsResponse(user.subject, row);
}

export async function PATCH(request: Request) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const user = await getCurrentUser(request);
  if (!user) return unauthorizedResponse();
  if (user.subject.startsWith("demo:")) return privateJson({ error: "Shared account." }, 403);
  const body = await readBoundedJsonObject(request, 1024);
  if (!body.ok) return privateJson({ error: "Invalid request." }, body.error.status);
  const parsed = change.safeParse(body.value);
  if (!parsed.success) return privateJson({ error: "Invalid chat settings." }, 400);
  const { accountId, patch } = parsed.data;
  if (accountId !== user.subject) return privateJson({ error: "Account changed." }, 409);

  // Merge only the edited fields so older clients and other devices keep independent choices.
  const row = await getD1().prepare(`
    UPDATE users SET chat_customization = json_patch(chat_customization, ?), updated_at = ?
    WHERE id = ? RETURNING chat_customization
  `).bind(storedCustomizationPatch(patch, learningLanguage()), new Date().toISOString(), accountId).first<SettingsRow>();
  return settingsResponse(accountId, row);
}
