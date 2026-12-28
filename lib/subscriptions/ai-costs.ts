import { resetAt } from "./plans";

export type AiCost = { usd: number | null; reported: number; attempts: number };
export type AiCosts = { month: AiCost; history: AiCost };
type CostRow = {
  user_id: string;
  month_usd: number | null;
  month_reported: number;
  month_attempts: number;
  usd: number | null;
  reported: number;
  attempts: number;
};

const empty: AiCost = { usd: null, reported: 0, attempts: 0 };

// Owner-only. Query the current directory page in one pass. Each stored attempt
// already totals its model steps. The message carries a copy of the same cost.
export async function accountAiCosts(db: D1Database, userIds: string[], now = Date.now()) {
  const costs = new Map<string, AiCosts>(userIds.map(id => [id, { month: empty, history: empty }]));
  if (!userIds.length) return costs;
  const monthStart = new Date(now);
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);
  const nextMonth = new Date(resetAt("turns", now));
  const result = await db.prepare(`
    WITH attempts AS (
      SELECT user_id, COALESCE(completed_at, updated_at) AS ended,
        CASE WHEN COALESCE(provider, configured_provider) = 'openrouter'
          AND json_type(usage_json, '$.cost') IN ('integer', 'real')
          AND json_extract(usage_json, '$.cost') >= 0
          THEN json_extract(usage_json, '$.cost') END AS cost
      FROM ai_chat_assistant_attempts
      WHERE status <> 'pending' AND user_id IN (${userIds.map(() => "?").join(",")})
    ), periods AS (
      SELECT user_id, cost, ended >= ? AND ended < ? AS in_month FROM attempts
    )
    SELECT user_id, SUM(cost) AS usd, COUNT(cost) AS reported, COUNT(*) AS attempts,
      SUM(cost) FILTER (WHERE in_month) AS month_usd,
      COUNT(cost) FILTER (WHERE in_month) AS month_reported,
      COUNT(*) FILTER (WHERE in_month) AS month_attempts
    FROM periods GROUP BY user_id`)
    .bind(...userIds, monthStart.toISOString(), nextMonth.toISOString()).all<CostRow>();

  for (const row of result.results) {
    costs.set(row.user_id, {
      month: { usd: row.month_usd, reported: row.month_reported, attempts: row.month_attempts },
      history: { usd: row.usd, reported: row.reported, attempts: row.attempts },
    });
  }
  return costs;
}
