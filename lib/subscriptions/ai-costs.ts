import { resetAt } from "./plans";

export type AiCost = { usd: number | null; reported: number; attempts: number };
export type AiCosts = { month: AiCost; history: AiCost };
type CostRow = AiCost & {
  user_id: string;
  month_usd: number | null;
  month_reported: number;
  month_attempts: number;
};

const empty: AiCost = { usd: null, reported: 0, attempts: 0 };

// Only terminal attempts count. A message contains a copy of the same cost.
const terminalAttempts = `
  SELECT user_id, COALESCE(completed_at, updated_at) AS ended,
    CASE WHEN COALESCE(provider, configured_provider) = 'openrouter'
      AND json_type(usage_json, '$.cost') IN ('integer', 'real')
      AND json_extract(usage_json, '$.cost') >= 0
      THEN json_extract(usage_json, '$.cost') END AS cost
  FROM ai_chat_assistant_attempts WHERE status <> 'pending'`;
const inMonth = "ended >= ? AND ended < ?";

export function monthBounds(now: number) {
  const start = new Date(now);
  start.setUTCDate(1);
  start.setUTCHours(0, 0, 0, 0);
  return [start.toISOString(), new Date(resetAt("turns", now)).toISOString()];
}

// Filter by month before evaluating cost JSON. The caller restricts user_id
// to the accounts on the current page. Full history is for detail only.
export const monthlyAttempts = `
  SELECT user_id, cost FROM (${terminalAttempts}) WHERE ${inMonth}`;

export async function accountAiCosts(db: D1Database, userIds: string[], now = Date.now()) {
  const costs = new Map<string, AiCosts>(userIds.map(id => [id, { month: empty, history: empty }]));
  if (!userIds.length) return costs;
  const result = await db.prepare(`
    WITH attempts AS (
      ${terminalAttempts} AND user_id IN (${userIds.map(() => "?").join(",")})
    ), periods AS (
      SELECT user_id, cost, ${inMonth} AS in_month FROM attempts
    )
    SELECT user_id, SUM(cost) AS usd, COUNT(cost) AS reported, COUNT(*) AS attempts,
      SUM(cost) FILTER (WHERE in_month) AS month_usd,
      COUNT(cost) FILTER (WHERE in_month) AS month_reported,
      COUNT(*) FILTER (WHERE in_month) AS month_attempts
    FROM periods GROUP BY user_id`)
    .bind(...userIds, ...monthBounds(now)).all<CostRow>();

  for (const row of result.results) {
    costs.set(row.user_id, {
      month: { usd: row.month_usd, reported: row.month_reported, attempts: row.month_attempts },
      history: { usd: row.usd, reported: row.reported, attempts: row.attempts },
    });
  }
  return costs;
}
