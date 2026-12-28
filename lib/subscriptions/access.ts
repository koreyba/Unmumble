import { allowances, defaultPlan, gracePeriod, includesPlan, metrics, mode, resetAt,
  type BillingEnv, type Metric, type PaidPlan, type Plan } from "./plans";

export type PaidSource = {
  provider: string;
  revision: number;
  plan: PaidPlan;
  status: "active" | "canceling" | "grace" | "revoked";
  periodEnd: number;
  nextPlan: PaidPlan | null;
};
type Gift = { plan: PaidPlan; until: number | null };
type Limit = { metric: Metric; allowance: number };
type Counter = { metric: Metric; used: number; period: number };

export function resolveAccess<T extends PaidSource>(sources: T[], grant: Gift | null, now: number, basePlan: Plan = "free") {
  const gift = grant && (grant.until === null || grant.until > now) ? grant : null;
  let plan = basePlan;
  if (gift && includesPlan(gift.plan, plan)) plan = gift.plan;
  const paid = sources.map(source => {
    const until = source.periodEnd + (source.status === "grace" ? gracePeriod : 0);
    const active = source.status !== "revoked" && now < until;
    if (active && includesPlan(source.plan, plan)) plan = source.plan;
    return { ...source, until, active };
  });
  return { plan, defaultPlan: basePlan, paid, gift };
}

export async function access(env: BillingEnv, user: string, now = Date.now()) {
  const db = env.DB;
  const [paid, gifts] = await db.batch([
    db.prepare(`SELECT rowid AS sourceKey, provider, revision, plan, status, period_end AS periodEnd, next_plan AS nextPlan
      FROM billing_sources WHERE user_id = ? AND (provider <> 'mock' OR ? = 1)`)
      .bind(user, Number(env.BILLING_MOCK === "local")),
    db.prepare("SELECT plan, until FROM access_gifts WHERE user_id = ?").bind(user),
  ]);
  return resolveAccess(paid.results as (PaidSource & { sourceKey: number })[], gifts.results[0] as Gift | undefined ?? null, now, defaultPlan(env));
}

export async function summary(env: BillingEnv, user: string, now = Date.now()) {
  const current = await access(env, user, now);
  const dailyReset = resetAt("youglish", now);
  const monthlyReset = resetAt("turns", now);
  const [limits, counters] = await env.DB.batch([
    env.DB.prepare("SELECT metric, allowance FROM usage_limits WHERE user_id = ?").bind(user),
    env.DB.prepare(`SELECT metric, used, period FROM usage_counters WHERE user_id = ? AND period > ? AND metric = 'characters'
      UNION ALL SELECT 'turns', COALESCE(sum(used), 0), ? FROM ai_reply_usage WHERE user_id = ? AND period = ? AND expires_at > ?
      UNION ALL SELECT 'youglish', count(*), ? FROM daily_examples WHERE user_id = ? AND period = ?`)
      .bind(user, now, monthlyReset, user, monthlyReset, now, dailyReset, user, dailyReset),
  ]);
  const usage = {} as Record<Metric, { used: number; limit: number; override: number | null; resetAt: number }>;
  for (const metric of metrics) {
    const reset = resetAt(metric, now);
    const override = (limits.results as Limit[]).find(row => row.metric === metric)?.allowance ?? null;
    const used = (counters.results as Counter[]).find(row => row.metric === metric && row.period === reset)?.used ?? 0;
    usage[metric] = { used, limit: override ?? allowances[current.plan][metric], override, resetAt: reset };
  }
  return { ...current, mode: mode(env), usage };
}

export type Subscription = Awaited<ReturnType<typeof summary>> & { mock: boolean };

export function denied(required: Plan) {
  return Response.json({ code: "plan_required", required, error: "This feature requires " + required.toUpperCase() + "." },
    { status: 403, headers: { "Cache-Control": "no-store" } });
}

export async function requirePlan(env: BillingEnv, user: string, minimum: Plan) {
  if (mode(env) !== "enforce") return null;
  const { plan } = await access(env, user);
  return includesPlan(plan, minimum) ? null : denied(minimum);
}
