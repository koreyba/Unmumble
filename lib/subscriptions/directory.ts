import { directoryFilter } from "./directory-filter";
import { monthBounds, monthlyAttempts, type AiCost } from "./ai-costs";
import { resolveAccess, type PaidSource } from "./access";
import { defaultPlan, type BillingEnv, type PaidPlan } from "./plans";

export type Profile = { id: string; createdAt: string; name: string; email: string };
export const pageSize = 20;
type Row = Profile & AiCost & { giftPlan: PaidPlan | null; until: number | null; sources: string };

export async function listAccounts(env: BillingEnv, search: string, page: number) {
  // Select IDs first so only the visible page joins attempts. Keep billing
  // sources in their own subquery to avoid counting costs once per subscription.
  const now = Date.now();
  const { where, parameters } = directoryFilter(search);
  const total = env.DB.prepare("SELECT count(*) AS total FROM users" + where);
  const [count, rows] = await env.DB.batch([
    parameters.length ? total.bind(...parameters) : total,
    env.DB.prepare(`
      SELECT u.id, u.created_at AS createdAt, u.display_name AS name, u.email, g.plan AS giftPlan, g.until,
        SUM(a.cost) AS usd, COUNT(a.cost) AS reported, COUNT(a.user_id) AS attempts,
        (SELECT json_group_array(json_object(
          'plan', b.plan, 'periodEnd', b.period_end, 'status', b.status, 'provider', b.provider,
          'revision', b.revision, 'nextPlan', b.next_plan))
          FROM billing_sources b WHERE b.user_id = u.id AND (b.provider <> 'mock' OR ? = 1)) AS sources
      FROM users u LEFT JOIN access_gifts g ON g.user_id = u.id
      LEFT JOIN (${monthlyAttempts}) a ON a.user_id = u.id
      WHERE u.id IN (
        SELECT id FROM users${where}
        ORDER BY created_at DESC, id LIMIT ? OFFSET ?
      )
      GROUP BY u.id
      ORDER BY u.created_at DESC, u.id`).bind(
      Number(env.BILLING_MOCK === "local"), ...monthBounds(now), ...parameters, pageSize, pageSize * page,
    ),
  ]);
  const basePlan = defaultPlan(env);
  const members = rows.results as Row[];
  const users = members.map(({ giftPlan, until, sources, usd, reported, attempts, ...profile }) => {
    const current = resolveAccess(JSON.parse(sources) as PaidSource[], giftPlan ? { plan: giftPlan, until } : null, now, basePlan);
    const paid = current.paid.find(row => row.active && row.plan === current.plan);
    const fallback = basePlan === "pro" ? "default" : "free";
    const source = paid?.status ?? (current.gift?.plan === current.plan ? "gift" : fallback);
    return { ...profile, plan: current.plan, source, aiMonth: { usd, reported, attempts } };
  });
  return { users, total: Number((count.results[0] as { total: number }).total), page, pageSize };
}

export type Directory = Awaited<ReturnType<typeof listAccounts>>;
