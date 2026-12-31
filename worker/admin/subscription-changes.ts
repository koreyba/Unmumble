import { z } from "zod";
import { metrics, paidPlans, resetAt } from "@/lib/subscriptions/plans";
import { reject } from "../subscription-http";
import { support } from "./support";

const metric = z.enum(metrics);
export const mutation = z.discriminatedUnion("action", [
  support.extend({ action: z.literal("grant"), plan: z.enum(paidPlans),
    until: z.number().int().max(8640000000000000).nullable() }).strict(),
  support.extend({ action: z.literal("revoke") }).strict(),
  support.extend({ action: z.literal("reset"), metric, period: z.number().int().positive(), operationId: z.string().uuid() }).strict(),
  support.extend({ action: z.literal("limit"), metric, limit: z.number().int().min(0).max(100_000_000).nullable() }).strict(),
]);

type SupportChange = z.infer<typeof mutation>;

function supportWrite(db: D1Database, input: SupportChange, now: number) {
  const id = input.target.id;
  switch (input.action) {
    case "grant":
      if (input.until !== null && input.until <= now) return reject(400, "Select a future expiry.");
      return db.prepare(`INSERT INTO access_gifts(user_id, plan, until) VALUES (?, ?, ?)
        ON CONFLICT(user_id) DO UPDATE SET plan = excluded.plan, until = excluded.until`)
        .bind(id, input.plan, input.until);
    case "revoke":
      return db.prepare("DELETE FROM access_gifts WHERE user_id = ?").bind(id);
    case "reset":
      if (input.period !== resetAt(input.metric, now)) return reject(409, "Period changed. Reopen the user.");
      return input.metric === "youglish"
        ? db.prepare("DELETE FROM daily_examples WHERE user_id = ? AND period = ?").bind(id, input.period)
        : db.prepare("DELETE FROM usage_counters WHERE user_id = ? AND metric = ? AND period = ?")
          .bind(id, input.metric, input.period);
    case "limit":
      return input.limit === null
        ? db.prepare("DELETE FROM usage_limits WHERE user_id = ? AND metric = ?").bind(id, input.metric)
        : db.prepare(`INSERT INTO usage_limits(user_id, metric, allowance) VALUES (?, ?, ?)
          ON CONFLICT(user_id, metric) DO UPDATE SET allowance = excluded.allowance`)
          .bind(id, input.metric, input.limit);
  }
}

export async function applySupportChange(db: D1Database, actor: string, input: SupportChange) {
  const { target, reason, action, ...details } = input;
  const { id } = target;
  const now = Date.now();
  const write = supportWrite(db, input, now);
  if (write instanceof Response) return write;
  // The NOT NULL constraint rolls the entire batch back on account recreation.
  const audit = db.prepare(`INSERT INTO access_audit(user_id, actor, at, action, details, reason)
    VALUES ((SELECT id FROM users WHERE id = ? AND created_at = ?), ?, ?, ?, ?, ?)`)
    .bind(id, target.createdAt, actor, now, action, JSON.stringify(details), reason);
  try {
    const changes = [audit, write];
    if (input.action === "reset" && input.metric === "turns") {
      changes.push(db.prepare("DELETE FROM ai_reply_slots WHERE user_id = ? AND period = ?").bind(id, input.period));
    }
    await db.batch(changes);
  } catch (error) {
    // A unique audit entry fences concurrent retries in the same transaction.
    const current = await db.prepare("SELECT created_at FROM users WHERE id = ?").bind(id).first<{ created_at: string }>();
    if (current?.created_at !== target.createdAt) return reject(409, "Account changed. Reopen the user.");
    if (input.action === "reset") {
      const prior = await db.prepare(`SELECT details FROM access_audit WHERE user_id = ? AND actor = ?
        AND action = 'reset' AND json_extract(details, '$.operationId') = ?`)
        .bind(id, actor, input.operationId).first<string>("details");
      if (prior) return prior === JSON.stringify(details) ? target : reject(409, "Already used reset ID.");
    }
    throw error;
  }
  return target;
}
