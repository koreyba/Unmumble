import { access } from "./access";
import { allowances, includesPlan, mode, resetAt, type BillingEnv, type Metric, type Plan } from "./plans";

type Denied = { ok: false; status: 403 | 429; message: string; resetAt: number };
export type Reservation = { ok: true; release: () => Promise<void> } | Denied;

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
