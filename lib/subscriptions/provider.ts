import { z } from "zod";
import { day, includesPlan, paidPlans } from "./plans";
import { resolveAccess, type PaidSource } from "./access";

// Adapters provide complete authoritative snapshots, never client-supplied
// checkout metadata. The revision is monotonic within one external subscription.
export type SubscriptionSnapshot = PaidSource & {
  externalId: string;
  user: string;
  accountCreatedAt: string;
};

type Audit = { actor: string; createdAt: string; reason: string; details: string };

export async function syncSubscription(db: D1Database, source: SubscriptionSnapshot, audit?: Audit) {
  const { provider, externalId, user, accountCreatedAt, revision, plan, status, periodEnd, nextPlan } = source;
  const statement = db.prepare(`
    INSERT INTO billing_sources(provider, external_id, user_id, revision, plan, status, period_end, next_plan)
      SELECT ?, ?, id, ?, ?, ?, ?, ? FROM users WHERE id = ? AND created_at = ?
    ON CONFLICT(provider, external_id) DO UPDATE SET revision = excluded.revision,
      plan = excluded.plan, status = excluded.status, period_end = excluded.period_end, next_plan = excluded.next_plan
    WHERE billing_sources.user_id = excluded.user_id AND billing_sources.revision < excluded.revision`)
    .bind(provider, externalId, revision, plan, status, periodEnd, nextPlan, user, accountCreatedAt);
  if (!audit) return (await statement.run()).meta.changes === 1;
  const [result] = await db.batch([statement, db.prepare(`
    INSERT INTO access_audit(user_id, actor, at, action, details, reason)
    SELECT ?, ?, ?, 'simulate', ?, ? WHERE changes() = 1`)
    .bind(user, audit.actor, Date.now(), audit.details, audit.reason)]);
  return result.meta.changes === 1;
}

export const simulation = z.object({
  action: z.enum(["start", "upgrade", "downgrade", "cancel", "resume", "renew", "fail", "expire", "refund"]),
  revision: z.number().int().positive(),
  plan: z.enum(paidPlans).optional(),
}).strict();

export async function simulate(db: D1Database, user: string, input: z.infer<typeof simulation>, now = Date.now(), audit?: Audit) {
  const { revision, action, plan } = input;
  const account = await db.prepare("SELECT created_at FROM users WHERE id = ?").bind(user).first<{ created_at: string }>();
  if (!account || (audit && account.created_at !== audit.createdAt)) return false;
  const old = await db.prepare(`SELECT provider, revision, plan, status, period_end AS periodEnd, next_plan AS nextPlan
    FROM billing_sources WHERE provider = 'mock' AND external_id = ? AND user_id = ?`).bind(user, user).first<PaidSource>();
  if (revision !== (old?.revision ?? 0) + 1) return false;
  const active = old && resolveAccess([old], null, now).paid[0].active;
  const base = { provider: "mock", externalId: user, user, accountCreatedAt: account.created_at, revision };
  if (action === "start") {
    if (!plan || active) return false;
    return syncSubscription(db, { ...base, plan, status: "active", periodEnd: now + 30 * day, nextPlan: null }, audit);
  }
  if (!old || !active) return false;
  const next: SubscriptionSnapshot = { ...old, ...base };
  switch (action) {
    case "upgrade":
    case "downgrade":
      if (!plan || plan === old.plan || old.status !== "active"
        || includesPlan(plan, old.plan) !== (action === "upgrade")) return false;
      if (action === "upgrade") next.plan = plan;
      next.nextPlan = action === "downgrade" ? plan : null;
      break;
    case "cancel":
      if (old.status !== "active") return false;
      next.status = "canceling";
      next.nextPlan = null;
      break;
    case "resume":
      if (old.status !== "canceling" && !(old.status === "active" && old.nextPlan)) return false;
      next.status = "active";
      next.nextPlan = null;
      break;
    case "renew":
      if (old.status === "canceling") return false;
      next.status = "active";
      next.plan = old.nextPlan ?? old.plan;
      next.nextPlan = null;
      next.periodEnd = Math.max(old.periodEnd, now) + 30 * day;
      break;
    case "fail":
      if (old.status !== "active") return false;
      next.status = "grace";
      next.periodEnd = now;
      break;
    case "expire":
      next.status = "canceling";
      next.periodEnd = now;
      next.nextPlan = null;
      break;
    case "refund":
      next.status = "revoked";
      next.nextPlan = null;
      break;
  }
  return syncSubscription(db, next, audit);
}
