import { env } from "cloudflare:workers";

export async function addAiAttempt(id: string, user: string, when: string, cost: unknown, status = "complete") {
  const usage = JSON.stringify({ cost, upstreamInferenceCost: 123 });
  const sql = (query: string, ...args: string[]) => env.DB.prepare(query).bind(...args);
  await env.DB.batch([
    sql("INSERT INTO ai_chats (id, user_id, created_at, updated_at) VALUES (?1, ?2, ?3, ?3)", id, user, when),
    sql(`INSERT INTO ai_chat_messages (id,chat_id,role,sequence,status,client_message_id,created_at,updated_at,usage_json)
      VALUES ('u:'||?1,?1,'user',0,'complete',?1,?2,?2,NULL),
        ('a:'||?1,?1,'assistant',1,'complete',?1,?2,?2,?3)`, id, when, usage),
    sql(`INSERT INTO ai_chat_assistant_attempts (id,user_id,chat_id,user_message_id,assistant_message_id,
      attempt_number,status,lease_expires_at,created_at,updated_at,completed_at,provider,usage_json)
      VALUES (?1,?2,?1,'u:'||?1,'a:'||?1,1,?3,?4,?4,?4,?4,'openrouter',?5)`, id, user, status, when, usage),
  ]);
}
