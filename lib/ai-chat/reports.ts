import { languageFilter } from "../learning-context.ts";
import { hasSameOrigin, readBoundedJsonObject } from "./contracts.ts";

const headers = { "Cache-Control": "no-store" };
const error = (status: number) => Response.json({ ok: false }, { status, headers });

export async function reportReply(request: Request, db: D1Database, userId: string) {
  if (request.method !== "POST" || !hasSameOrigin(request)) return error(403);
  const input = await readBoundedJsonObject(request, 512);
  if (!input.ok) return error(input.error.status);
  const { chatId, messageId } = input.value;
  if (typeof chatId !== "string" || typeof messageId !== "string" ||
      !chatId || chatId.length > 128 || !messageId || messageId.length > 128 ||
      Object.keys(input.value).length !== 2) return error(400);

  // The feedback inbox stores a reference, never a copy of the conversation.
  // Ownership and message type are checked in the same statement as the insert.
  const result = await db.prepare(`
    INSERT INTO feedback_submissions (id, category, message, page_url, user_agent, telegram_status, created_at)
    SELECT 'ai-report:' || m.id, 'other', 'Flagged AI response', '/chat', '', 'not_configured', ?
    FROM ai_chat_messages m JOIN ai_chats c ON c.id = m.chat_id
    WHERE c.user_id = ? AND ${languageFilter("c")} AND m.chat_id = ? AND m.id = ?
      AND m.role = 'assistant' AND length(trim(m.content)) > 0
    ON CONFLICT(id) DO UPDATE SET message = excluded.message
  `).bind(new Date().toISOString(), userId, chatId, messageId).run();
  if (!result.meta.changes) return error(404);
  return Response.json({ ok: true }, { headers });
}
