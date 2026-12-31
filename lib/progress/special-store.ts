import {
  isSpecialBadgeId, SPECIAL_BADGE_LEASE_MS, specialBadges,
  type BadgeAward, type SpecialBadgeId, type SpecialCollection, type SpecialGrant,
} from "./special-badges.ts";

type Target = { id: string; createdAt: string };
type Change = { action: "grant"; badgeId: SpecialBadgeId } | { action: "revoke" | "reissue"; grantId: string };
type Audit = { actor: string; operationId: string; reason: string };
export type OwnerBadgeCommand = { target: Target; operationId: string; reason: string } & Change;

export type OwnerGrant = SpecialGrant & {
  actor: string;
  reason: string | null;
  revokedAt: string | null;
  revokedBy: string | null;
  revokeReason: string | null;
  replaced: boolean;
};

export type BadgeHolder = {
  id: string; createdAt: string; name: string; email: string; count: number; latestAt: string;
};

export const BADGE_HOLDER_PAGE_SIZE = 20;
const AWARD = "badge.awarded.v1";
const REVOKE = "badge.revoked.v1";
const GRANT_FIELDS = `g.event_id AS grantId, g.badge_id AS badgeId, g.created_at AS awardedAt,
  CASE WHEN g.actor IS NULL THEN 'automatic' ELSE 'owner' END AS source`;
const REVOKED = `EXISTS (
  SELECT 1 FROM special_badge_events r WHERE r.reference_id = g.event_id AND r.event_type = '${REVOKE}'
)`;
const ACTIVE = `g.event_type = '${AWARD}' AND NOT ${REVOKED}`;

function occurrenceKey(change: Change, audit?: Audit) {
  if (change.action !== "grant") return null;
  return audit && specialBadges[change.badgeId].counted ? audit.operationId : "once";
}

// Each award is a durable event. Its original key survives revocation. Each correction
// references a specific grant and can happen only once, including under concurrent retries.
function appendEvent(db: D1Database, target: Target, change: Change, at: string, audit?: Audit) {
  const grant = change.action === "grant";
  const revoke = change.action === "revoke";
  const badge = grant ? "?1" : "g.badge_id";
  const correctionAllowed = revoke ? ACTIVE : `g.event_type = '${AWARD}' AND ${REVOKED}`;
  const eligible = grant
    ? `NOT EXISTS (SELECT 1 FROM special_badge_events WHERE user_id = u.id AND badge_id = ?1 AND occurrence = ?2)`
    : correctionAllowed;
  return db.prepare(`
    INSERT INTO special_badge_events
      (event_id, user_id, badge_id, event_type, created_at, count_after, occurrence, reference_id, operation_id, actor, reason)
    SELECT ?3, u.id, ${badge}, ?4, ?5,
      coalesce((SELECT count_after FROM special_badge_events WHERE user_id = u.id AND badge_id = ${badge}
                ORDER BY sequence DESC LIMIT 1), 0) + ?6,
      ?2, ${grant ? "NULL" : "g.event_id"}, ?7, ?8, ?9
    FROM users u
    ${grant ? "" : "JOIN special_badge_events g ON g.event_id = ?1 AND g.user_id = u.id"}
    WHERE u.id = ?10 AND u.created_at = ?11 AND u.id NOT GLOB 'demo:*' AND ${eligible}
    ON CONFLICT DO NOTHING
  `).bind(grant ? change.badgeId : change.grantId, occurrenceKey(change, audit), crypto.randomUUID(), revoke ? REVOKE : AWARD, at,
    revoke ? -1 : 1, audit?.operationId ?? null, audit?.actor ?? null, audit?.reason ?? null, target.id, target.createdAt);
}

export async function grantAutomaticBadges(
  db: D1Database, accountId: string, ids: SpecialBadgeId[], now: Date, createdAt: string,
) {
  const eligible = [...new Set(ids)].filter(id => specialBadges[id].automatic);
  if (!eligible.length) return;
  await db.batch(eligible.map(badgeId =>
    appendEvent(db, { id: accountId, createdAt }, { action: "grant", badgeId }, now.toISOString())));
}

export async function changeOwnerBadge(
  db: D1Database, actor: string, command: OwnerBadgeCommand, now: Date,
): Promise<"ok" | "conflict"> {
  const { target, reason, operationId } = command;
  const write = appendEvent(db, target, command, now.toISOString(), { actor, operationId, reason });
  // Only an identical accepted request can succeed again, even after a later correction.
  const receipt = db.prepare(`
    SELECT 1 FROM special_badge_events e JOIN users u ON e.user_id = u.id
    WHERE e.operation_id = ? AND e.actor = ? AND e.reason = ? AND u.id = ? AND u.created_at = ?
      AND e.event_type = ? AND e.reference_id IS ? AND (? IS NULL OR e.badge_id = ?)
  `);
  const badge = command.action === "grant" ? command.badgeId : null;
  const [, prior] = await db.batch([write, receipt.bind(operationId, actor, reason, target.id, target.createdAt,
    command.action === "revoke" ? REVOKE : AWARD, command.action === "grant" ? null : command.grantId, badge, badge)]);
  return prior.results.length ? "ok" : "conflict";
}

export async function readOwnerBadges(db: D1Database, accountId: string, createdAt?: string): Promise<OwnerGrant[]> {
  const grants = await db.prepare(`
    SELECT ${GRANT_FIELDS}, coalesce(g.actor, 'automatic') AS actor, g.reason,
           r.created_at AS revokedAt, r.actor AS revokedBy, r.reason AS revokeReason,
           EXISTS (SELECT 1 FROM special_badge_events WHERE reference_id = g.event_id AND event_type = '${AWARD}') AS replaced
    FROM special_badge_events g
    LEFT JOIN special_badge_events r ON r.reference_id = g.event_id AND r.event_type = '${REVOKE}'
    WHERE g.user_id = ?1 AND g.event_type = '${AWARD}'
      AND (?2 IS NULL OR EXISTS (SELECT 1 FROM users WHERE id = ?1 AND created_at = ?2))
    ORDER BY g.sequence DESC
  `).bind(accountId, createdAt ?? null).all<OwnerGrant>();
  return grants.results.filter(row => isSpecialBadgeId(row.badgeId)).map(row => ({ ...row, replaced: !!row.replaced }));
}

export async function listBadgeHolders(db: D1Database, badgeId: SpecialBadgeId, page: number) {
  const where = `FROM special_badge_events g JOIN users u ON u.id = g.user_id WHERE g.badge_id = ? AND ${ACTIVE}`;
  const [total, holders] = await db.batch<Record<string, unknown>>([
    db.prepare(`SELECT count(DISTINCT g.user_id) AS n ${where}`).bind(badgeId),
    db.prepare(`SELECT u.id, u.created_at AS createdAt, u.display_name AS name, u.email,
        count(*) AS count, max(g.created_at) AS latestAt ${where}
      GROUP BY u.id ORDER BY latestAt DESC, u.id LIMIT ? OFFSET ?`)
      .bind(badgeId, BADGE_HOLDER_PAGE_SIZE, (page - 1) * BADGE_HOLDER_PAGE_SIZE),
  ]);
  return { holders: holders.results as BadgeHolder[], total: Number(total.results[0].n) };
}

export async function readSpecialCollection(
  db: D1Database, accountId: string, supported: SpecialBadgeId[], now: Date, createdAt?: string,
): Promise<SpecialCollection> {
  const leaseId = crypto.randomUUID();
  const scope = `g.user_id = ?1 AND ${ACTIVE}
    AND (?2 IS NULL OR EXISTS (SELECT 1 FROM users WHERE id = ?1 AND created_at = ?2))
    AND g.badge_id IN (SELECT value FROM json_each(?3))`;
  const args = [accountId, createdAt ?? null, JSON.stringify(supported.filter(isSpecialBadgeId))];
  // Claim and read in the same transaction. An unacknowledged live lease also
  // blocks another device from claiming newer awards for the same account.
  const claim = db.prepare(`
    UPDATE special_badge_events SET lease_id = ?4, lease_until = ?5
    WHERE sequence IN (
      SELECT g.sequence FROM special_badge_events g
      WHERE ${scope} AND g.acknowledged_at IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM special_badge_events g WHERE g.user_id = ?1 AND ${ACTIVE}
            AND g.acknowledged_at IS NULL AND g.lease_until > ?6
        )
      ORDER BY g.sequence LIMIT 10
    )
  `).bind(...args, leaseId, now.getTime() + SPECIAL_BADGE_LEASE_MS, now.getTime());
  const collection = db.prepare(`
    SELECT ${GRANT_FIELDS}, g.lease_id = ?4 AS claimed,
      row_number() OVER (PARTITION BY g.badge_id ORDER BY g.sequence) AS count
    FROM special_badge_events g WHERE ${scope} ORDER BY g.sequence
  `).bind(...args, leaseId);
  const [, rows] = await db.batch<BadgeAward & { claimed: number }>([claim, collection]);
  const grants: SpecialGrant[] = [];
  const pending: BadgeAward[] = [];
  for (const { count, claimed, ...grant } of rows.results) {
    grants.push(grant);
    if (claimed) pending.push({ ...grant, count });
  }
  // Show recent pins first, but celebrate each batch in the order it was earned.
  grants.reverse();
  return { grants, pending, ...(pending.length ? { leaseId } : {}) };
}

export async function acknowledgeSpecialBadge(
  db: D1Database, accountId: string, leaseId: string, grantId: string, now: Date,
) {
  const result = await db.prepare(`
    UPDATE special_badge_events AS g SET acknowledged_at = coalesce(acknowledged_at, ?)
    WHERE g.user_id = ? AND g.event_id = ? AND g.lease_id = ? AND ${ACTIVE}
      AND (g.lease_until > ? OR g.acknowledged_at IS NOT NULL)
    RETURNING event_id
  `).bind(now.toISOString(), accountId, grantId, leaseId, now.getTime()).first();
  return result !== null;
}
