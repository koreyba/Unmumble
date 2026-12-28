import { access } from "./access";
import { allowances, includesPlan, mode, resetAt, type BillingEnv, type Metric, type Plan } from "./plans";

type Denied = { ok: false; status: 403 | 429; message: string; resetAt: number };
type ReplySlot = { id: string; bind: (attemptId: string, lease: string) => Promise<void> };
export type Reservation = { ok: true; release: () => Promise<void>; slot?: ReplySlot } | Denied;

function exhausted(period: number): Denied {
  return { ok: false, status: 429, message: "Allowance exhausted.", resetAt: period };
}

// A single row per distinct clip avoids rewriting a growing JSON array.
// The batch serializes admission at the last unit and preserves replays even
// after a downgrade or an owner override reduces today's allowance to zero.
export async function admitExample(env: BillingEnv, user: string, reference: string, now: number):
  Promise<{ ok: true } | Denied> {
  const policy = mode(env);
  if (policy === "off") return { ok: true };
  const period = resetAt("youglish", now);
  const { plan } = await access(env, user, now);
  const db = env.DB;
  const [, , admitted] = await db.batch([
    db.prepare("DELETE FROM daily_examples WHERE user_id = ? AND period < ?").bind(user, period),
    db.prepare(`INSERT INTO daily_examples(user_id, period, reference)
      SELECT ?, ?, ? WHERE ? OR
        (SELECT count(*) FROM daily_examples WHERE user_id = ? AND period = ?) <
        COALESCE((SELECT allowance FROM usage_limits WHERE user_id = ? AND metric = 'youglish'), ?)
      ON CONFLICT DO NOTHING`)
      .bind(user, period, reference, Number(policy === "observe"), user, period, user, allowances[plan].youglish),
    db.prepare("SELECT 1 FROM daily_examples WHERE user_id = ? AND period = ? AND reference = ?")
      .bind(user, period, reference),
  ]);
  return admitted.results.length ? { ok: true } : exhausted(period);
}

// Hold one place before creating a message. The pending attempt determines whether
// it counts, even when the Worker cannot clean up after a cancellation or failure.
async function reserveReply(db: D1Database, user: string, period: number, now: number,
  limit: number, observe: boolean): Promise<Reservation> {
  const id = crypto.randomUUID();
  const [, held] = await db.batch([
    db.prepare(`DELETE FROM ai_reply_slots WHERE user_id = ? AND (period < ? OR expires_at <= ?
      OR EXISTS (SELECT 1 FROM ai_chat_assistant_attempts a WHERE a.id = ai_reply_slots.attempt_id AND a.status <> 'pending'))`)
      .bind(user, period, now),
    db.prepare(`INSERT INTO ai_reply_slots (id, user_id, period, expires_at)
      SELECT ?, ?, ?, ? WHERE ? OR
        (SELECT COALESCE(sum(used), 0) FROM ai_reply_usage WHERE user_id = ? AND period = ? AND expires_at > ?)
        < COALESCE((SELECT allowance FROM usage_limits WHERE user_id = ? AND metric = 'turns'), ?)
      RETURNING id`).bind(id, user, period, now + 60_000, Number(observe), user, period, now, user, limit),
  ]);
  if (!held.results.length) return exhausted(period);
  return {
    ok: true,
    slot: {
      id,
      async bind(attemptId, lease) {
        const bound = await db.prepare(`UPDATE ai_reply_slots SET attempt_id = ?, expires_at = ?
          WHERE id = ? AND user_id = ? AND expires_at > ? AND attempt_id IS NULL
            AND EXISTS (SELECT 1 FROM ai_chat_assistant_attempts WHERE id = ? AND user_id = ? AND status = 'pending')
          RETURNING id`).bind(attemptId, Date.parse(lease), id, user, Date.now(), attemptId, user).first();
        if (!bound) throw new Error("Reply reservation expired.");
      },
    },
    async release() {
      // Safe to retry even if D1 committed the deletion but lost its response.
      await db.prepare("DELETE FROM ai_reply_slots WHERE id = ? AND user_id = ?")
        .bind(id, user).run();
    },
  };
}

export async function reserve(env: BillingEnv, user: string, metric: Exclude<Metric, "youglish">, amount: number,
  minimum: Plan, now = Date.now()): Promise<Reservation> {
  const policy = mode(env);
  if (policy === "off") return { ok: true, release: async () => {} };
  const period = resetAt(metric, now);
  const { plan } = await access(env, user, now);
  if (policy === "enforce" && !includesPlan(plan, minimum)) {
    return { ok: false, status: 403, message: "This feature requires " + minimum.toUpperCase() + ".", resetAt: period };
  }
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error("Invalid reservation");
  if (metric === "turns") {
    if (amount !== 1) throw new Error("Reserve one reply per attempt.");
    return reserveReply(env.DB, user, period, now, allowances[plan].turns, policy === "observe");
  }
  // Check and increment in one write. Resetting the counter also changes
  // its generation so a late release cannot touch new usage.
  const row = await env.DB.prepare(`
    WITH budget AS (SELECT CASE WHEN ? THEN 9007199254740991 ELSE COALESCE(
      (SELECT allowance FROM usage_limits WHERE user_id = ? AND metric = ?), ?) END AS cap)
    INSERT INTO usage_counters(user_id, metric, period, generation, used)
      SELECT ?, ?, ?, ?, ? WHERE ? <= (SELECT cap FROM budget)
    ON CONFLICT(user_id, metric, period) DO UPDATE SET used = used + excluded.used
      WHERE used + excluded.used <= (SELECT cap FROM budget)
    RETURNING generation`)
    .bind(Number(policy === "observe"), user, metric, allowances[plan][metric],
      user, metric, period, crypto.randomUUID(), amount, amount)
    .first<{ generation: string }>();
  if (!row) return exhausted(period);
  let released = false;
  return { ok: true, async release() {
    if (released) return;
    released = true;
    await env.DB.prepare(`UPDATE usage_counters SET used = MAX(0, used - ?)
      WHERE user_id = ? AND metric = ? AND period = ? AND generation = ?`)
      .bind(amount, user, metric, period, row.generation).run();
  } };
}
