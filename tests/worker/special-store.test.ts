/// <reference types="@cloudflare/vitest-plugin/types" />
import { env } from "cloudflare:workers";
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { beforeAll, beforeEach, expect, it } from "vitest";
import { specialBadgeIds, type SpecialBadgeId } from "@/lib/progress/special-badges";
import {
  acknowledgeSpecialBadge, changeOwnerBadge, grantAutomaticBadges, listBadgeHolders,
  readOwnerBadges, readSpecialCollection, type OwnerBadgeCommand,
} from "@/lib/progress/special-store";

const now = new Date("2026-12-31T12:00:00Z");
const expired = new Date(now.getTime() + 60_000);
const createdAt = "2024-06-15T00:00:00Z";
const alice = { id: "alice", createdAt };
const bob = { id: "bob", createdAt };
const command = (badgeId: SpecialBadgeId, target = alice): OwnerBadgeCommand => ({
  target, action: "grant", operationId: crypto.randomUUID(), reason: "Contribution", badgeId,
});
const correction = (action: "revoke" | "reissue", grantId: string): OwnerBadgeCommand => ({
  target: alice, action, grantId, operationId: crypto.randomUUID(), reason: "Correction",
});
const owner = (input: OwnerBadgeCommand) => changeOwnerBadge(env.DB, "admin", input, now);
const claim = (at = now, ids = specialBadgeIds) => readSpecialCollection(env.DB, alice.id, ids, at);
const auto = (...ids: SpecialBadgeId[]) => grantAutomaticBadges(env.DB, alice.id, ids, now, createdAt);
const history = () => readOwnerBadges(env.DB, alice.id);
const createUser = (id: string, created = createdAt) => env.DB.prepare(`
  INSERT INTO users (id, email, display_name, created_at, updated_at) VALUES (?, 'shared@example.org', ?, ?, ?)
`).bind(id, id, created, created);

beforeAll(async () => {
  await applyD1Migrations(env.DB, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
});

beforeEach(async () => {
  await env.DB.prepare("DELETE FROM users").run();
  await env.DB.batch([createUser(alice.id), createUser(bob.id), createUser("demo:shared")]);
});

it("deduplicates retries of one owner action and rejects changed payloads or a second single grant", async () => {
  const grant = command("betaTester");
  expect(await Promise.all([owner(grant), owner(grant)])).toEqual(["ok", "ok"]);
  expect(await owner({ ...grant, reason: "Different" })).toBe("conflict");
  expect(await owner({ ...grant, target: bob })).toBe("conflict");
  expect(await changeOwnerBadge(env.DB, "other", grant, now)).toBe("conflict");
  expect(await owner({ ...command("ambassador"), operationId: grant.operationId })).toBe("conflict");
  expect(await owner(command("betaTester"))).toBe("conflict");
  const [g] = await history();
  expect(g).toMatchObject({ actor: "admin", reason: "Contribution", replaced: false, revokedAt: null });
  const result = await claim();
  expect(result.grants).toEqual([{
    grantId: g.grantId, badgeId: "betaTester", source: "owner", awardedAt: now.toISOString(),
  }]);
  expect(result.pending).toEqual([{ ...result.grants[0], count: 1 }]);
  expect(await readOwnerBadges(env.DB, bob.id)).toEqual([]);
});

it("shares single occurrence keys across automatic and owner grants and survives corrections", async () => {
  await Promise.all([auto("explorer", "explorer", "supporter"), owner(command("explorer"))]);
  const [g] = await history();
  expect(await history()).toHaveLength(1);
  expect(await owner(correction("reissue", g.grantId))).toBe("conflict");
  expect(await owner({ ...correction("revoke", g.grantId), target: bob })).toBe("conflict");
  const revoke = correction("revoke", g.grantId);
  expect(await owner(revoke)).toBe("ok");
  expect(await owner(revoke)).toBe("ok");
  expect(await owner(correction("revoke", g.grantId))).toBe("conflict");
  await auto("explorer");
  expect(await owner(command("explorer"))).toBe("conflict");
  expect(await claim()).toEqual({ grants: [], pending: [] });

  const reissue = correction("reissue", g.grantId);
  expect(await owner(reissue)).toBe("ok");
  expect(await owner(reissue)).toBe("ok");
  expect(await owner(correction("reissue", g.grantId))).toBe("conflict");
  await auto("explorer");
  const [replacement, revoked] = await history();
  expect(revoked).toMatchObject({ revokedBy: "admin", revokedAt: now.toISOString(), revokeReason: "Correction", replaced: true });
  expect(replacement.grantId).not.toBe(g.grantId);
  expect((await claim()).pending).toMatchObject([{ grantId: replacement.grantId, count: 1 }]);
  const events = await env.DB.prepare(`
    SELECT event_type, count_after, reference_id FROM special_badge_events ORDER BY sequence
  `).all();
  expect(events.results).toEqual([
    { event_type: "badge.awarded.v1", count_after: 1, reference_id: null },
    { event_type: "badge.revoked.v1", count_after: 0, reference_id: g.grantId },
    { event_type: "badge.awarded.v1", count_after: 1, reference_id: g.grantId },
  ]);
});

it.each(["bugHunter", "coCreator"] as const)("counts distinct %s contributions and corrects one at a time", async badge => {
  const grant = command(badge);
  await Promise.all([owner(grant), owner(grant), owner(command(badge))]);
  const result = await claim();
  expect(result.pending.map(g => g.count)).toEqual([1, 2]);
  expect(result.grants.map(g => g.grantId)).toEqual([result.pending[1].grantId, result.pending[0].grantId]);
  const revoke = correction("revoke", result.pending[0].grantId);
  expect(await owner(revoke)).toBe("ok");
  expect(await owner(grant)).toBe("ok");
  expect(await acknowledgeSpecialBadge(env.DB, alice.id, result.leaseId!, result.pending[0].grantId, now)).toBe(false);
  expect((await claim(expired)).pending).toMatchObject([{ grantId: result.pending[1].grantId, count: 1 }]);
  expect((await listBadgeHolders(env.DB, badge, 1)).holders).toMatchObject([{ id: alice.id, count: 1 }]);
  expect(await owner(correction("revoke", result.pending[1].grantId))).toBe("ok");
  expect(await listBadgeHolders(env.DB, badge, 1)).toEqual({ holders: [], total: 0 });
  expect(await owner(command(badge))).toBe("ok");
  expect((await claim()).pending).toMatchObject([{ badgeId: badge, count: 1 }]);
});

it("leases once per account, retries missed reveals and acknowledges only the exact active grant", async () => {
  await auto("unstoppable", "centurion");
  const tabs = await Promise.all([claim(), claim(), claim()]);
  expect(tabs.map(t => t.pending.length).sort()).toEqual([0, 0, 2]);
  const { leaseId, pending } = tabs.find(t => t.leaseId)!;
  const [first, second] = pending;
  expect(await acknowledgeSpecialBadge(env.DB, bob.id, leaseId!, first.grantId, now)).toBe(false);
  expect(await acknowledgeSpecialBadge(env.DB, alice.id, "wrong", first.grantId, now)).toBe(false);
  expect(await acknowledgeSpecialBadge(env.DB, alice.id, leaseId!, first.grantId, now)).toBe(true);
  await owner(command("betaTester"));
  expect((await claim()).pending).toEqual([]);
  expect(await acknowledgeSpecialBadge(env.DB, alice.id, leaseId!, first.grantId, expired)).toBe(true);
  expect(await acknowledgeSpecialBadge(env.DB, alice.id, leaseId!, second.grantId, expired)).toBe(false);

  const resumed = await claim(expired);
  expect(resumed.pending).toMatchObject([second, { badgeId: "betaTester" }]);
  expect(resumed.leaseId).not.toBe(leaseId);
  expect(await acknowledgeSpecialBadge(env.DB, alice.id, leaseId!, second.grantId, expired)).toBe(false);
  for (const grant of resumed.pending) {
    expect(await acknowledgeSpecialBadge(env.DB, alice.id, resumed.leaseId!, grant.grantId, expired)).toBe(true);
  }
  expect((await claim(expired)).pending).toEqual([]);
});

it("limits batches and preserves unsupported grants until a compatible refresh", async () => {
  await auto("explorer");
  for (let i = 0; i < 11; i++) await owner(command("coCreator"));
  const old = await claim(now, ["coCreator"]);
  expect(old.grants).toHaveLength(11);
  expect(old.grants.every(g => g.badgeId === "coCreator")).toBe(true);
  expect(old.pending).toHaveLength(10);
  for (const grant of old.pending) {
    await acknowledgeSpecialBadge(env.DB, alice.id, old.leaseId!, grant.grantId, now);
  }
  expect((await claim()).pending).toMatchObject([
    { badgeId: "explorer", count: 1 }, { badgeId: "coCreator", count: 11 },
  ]);
});

it("resumes a partial batch on another device after a lost ack and a mid-batch revocation", async () => {
  await auto("explorer");
  const [explorer] = await history();
  for (let i = 0; i < 11; i++) await owner(command("coCreator"));
  const first = await claim(now, ["coCreator"]);
  const [acked, revoked] = first.pending;
  expect(first.pending).toHaveLength(10);
  const acknowledge = (at: Date) => acknowledgeSpecialBadge(env.DB, alice.id, first.leaseId!, acked.grantId, at);
  await acknowledge(now); // Discard the response, as on a disconnect after commit.
  expect(await owner(correction("revoke", revoked.grantId))).toBe("ok");
  expect((await claim(new Date(expired.getTime() - 1))).pending).toEqual([]);
  const resumed = await claim(expired);
  expect(resumed.pending.map(g => g.grantId)).toEqual([
    explorer.grantId,
    ...first.pending.slice(2).map(g => g.grantId),
    first.grants[0].grantId,
  ]);
  expect(resumed.pending.map(g => g.count)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  expect(await acknowledge(expired)).toBe(true);
  expect(await env.DB.prepare("SELECT acknowledged_at FROM special_badge_events WHERE event_id = ?")
    .bind(acked.grantId).first("acknowledged_at")).toBe(now.toISOString());
  expect(await acknowledgeSpecialBadge(env.DB, alice.id, first.leaseId!, revoked.grantId, expired)).toBe(false);
  expect((await claim(expired, ["coCreator"])).pending).toEqual([]);
});

it("paginates distinct holders with a deterministic order even if email and award time coincide", async () => {
  const more = Array.from({ length: 19 }, (_, i) => ({ id: "c" + i, createdAt }));
  await env.DB.batch(more.map(target => createUser(target.id)));
  for (const target of [alice, bob, ...more, alice]) await owner(command("bugHunter", target));
  const first = await listBadgeHolders(env.DB, "bugHunter", 1);
  const next = await listBadgeHolders(env.DB, "bugHunter", 2);
  expect(first.total).toBe(21);
  expect(first.holders).toHaveLength(20);
  expect(first.holders[0]).toEqual({
    id: alice.id, name: alice.id, email: "shared@example.org", createdAt, count: 2, latestAt: now.toISOString(),
  });
  expect(next.holders).toMatchObject([{ id: "c9", count: 1 }]);
  expect(new Set([...first.holders, ...next.holders].map(row => row.id)).size).toBe(21);
  expect(await listBadgeHolders(env.DB, "bugHunter", 3)).toEqual({ holders: [], total: 21 });
});

it("isolates deleted and recreated accounts and excludes demo accounts", async () => {
  const demo = { id: "demo:shared", createdAt };
  expect(await owner(command("betaTester", demo))).toBe("conflict");
  await grantAutomaticBadges(env.DB, demo.id, ["explorer"], now, createdAt);
  const old = command("supporter");
  await owner(old);
  const lease = await claim();
  await env.DB.prepare("DELETE FROM users WHERE id = ?").bind(alice.id).run();
  expect(await env.DB.prepare("SELECT * FROM special_badge_events").first()).toBeNull();

  const fresh = { id: alice.id, createdAt: now.toISOString() };
  await createUser(fresh.id, fresh.createdAt).run();
  await auto("explorer");
  expect(await owner(old)).toBe("conflict");
  expect(await acknowledgeSpecialBadge(env.DB, alice.id, lease.leaseId!, lease.pending[0].grantId, now)).toBe(false);
  expect(await claim()).toEqual({ grants: [], pending: [] });
  await owner(command("ambassador", fresh));
  expect(await readOwnerBadges(env.DB, alice.id, createdAt)).toEqual([]);
  expect(await readSpecialCollection(env.DB, alice.id, specialBadgeIds, now, createdAt))
    .toEqual({ grants: [], pending: [] });
  expect((await claim()).pending).toMatchObject([{ badgeId: "ambassador" }]);
});

it("rolls back an interrupted automatic batch and retries every eligible grant", async () => {
  await env.DB.prepare(`
    CREATE TRIGGER interrupt_badge_batch BEFORE INSERT ON special_badge_events
    WHEN NEW.badge_id = 'centurion' BEGIN SELECT RAISE(ABORT, 'interrupted'); END
  `).run();
  try {
    await expect(auto("unstoppable", "centurion")).rejects.toThrow("interrupted");
    expect(await history()).toEqual([]);
  } finally {
    await env.DB.prepare("DROP TRIGGER interrupt_badge_batch").run();
  }
  await auto("unstoppable", "centurion");
  expect((await claim()).pending.map(g => g.badgeId)).toEqual(["unstoppable", "centurion"]);
});
