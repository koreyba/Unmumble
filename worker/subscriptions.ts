import { createHash } from "node:crypto";
import { z } from "zod";
import { readBoundedJsonObject } from "@/lib/ai-chat/contracts";
import { listAccounts, type Profile } from "@/lib/subscriptions/directory";
import { access, requirePlan, summary } from "@/lib/subscriptions/access";
import { admitExample } from "@/lib/subscriptions/meter";
import { includesPlan, localSimulation, metrics, mode, paidPlans, plans, resetAt, subscriptionsVisible, type BillingEnv } from "@/lib/subscriptions/plans";
import { simulate, simulation } from "@/lib/subscriptions/provider";

const headers = { "Cache-Control": "private, no-store" };
const json = (data: unknown, status = 200) => Response.json(data, { headers, status });
const reject = (status: number, error: string) => json({ error }, status);
const adminPath = "/api/admin/subscriptions";
function owner(env: BillingEnv, subject: string, local: boolean) {
  if (!subject || subject.startsWith("demo:") || subject.startsWith("legacy:")) return false;
  if (local) return env.BILLING_ADMIN_ID === subject;
  if (!env.BILLING_ADMIN_ID_SHA256) return false;
  // Hash the authenticated Access subject to keep the raw account ID out of version control.
  return createHash("sha256").update(subject).digest("hex") === env.BILLING_ADMIN_ID_SHA256;
}

const list = z.object({ action: z.literal("list"), query: z.string().trim().max(254), page: z.number().int().min(0).max(1_000_000) }).strict();
const detail = z.object({ action: z.literal("detail"), id: z.string().min(1).max(300) }).strict();
const lookup = z.object({ action: z.literal("lookup"), email: z.string().trim().email().max(254) }).strict();
const support = z.object({
  target: z.object({ id: z.string().min(1), createdAt: z.string() }).strict(),
  reason: z.string().trim().min(1).max(240),
});
const metric = z.enum(metrics);
const choice = z.object({ plan: z.enum(plans), revision: z.number().int().positive() }).strict();
const simulateChange = support.extend({ action: z.literal("simulate"), event: simulation }).strict();
const mutation = z.discriminatedUnion("action", [
  support.extend({ action: z.literal("grant"), plan: z.enum(paidPlans),
    until: z.number().int().max(8640000000000000).nullable() }).strict(),
  support.extend({ action: z.literal("revoke") }).strict(),
  support.extend({ action: z.literal("reset"), metric }).strict(),
  support.extend({ action: z.literal("limit"), metric, limit: z.number().int().min(0).max(100_000_000).nullable() }).strict(),
]);

async function admin(env: BillingEnv, actor: string, body: Record<string, unknown>, mock: boolean) {
  const db = env.DB;
  const directory = list.safeParse(body);
  if (directory.success) return json(await listAccounts(env, directory.data.query, directory.data.page));
  const selected = detail.safeParse(body);
  const query = lookup.safeParse(body);
  let target: { id: string; createdAt: string };
  if (body.action === "simulate") {
    if (!mock) return reject(404, "Not found.");
    const parsed = simulateChange.safeParse(body);
    if (!parsed.success) return reject(400, "Invalid simulation.");
    const { event, reason } = parsed.data;
    target = parsed.data.target;
    const updated = await simulate(db, target.id, event, Date.now(), {
      actor, createdAt: target.createdAt, reason, details: JSON.stringify(event),
    });
    if (!updated) return reject(409, "Invalid or stale transition.");
  } else if (selected.success) {
    const match = await db.prepare("SELECT id, created_at AS createdAt FROM users WHERE id = ?")
      .bind(selected.data.id).first<typeof target>();
    if (!match) return reject(404, "Account not found.");
    target = match;
  } else if (query.success) {
    const rows = await db.prepare(`SELECT id, created_at AS createdAt FROM users
      WHERE email = ? COLLATE NOCASE LIMIT 2`).bind(query.data.email).all<typeof target>();
    if (!rows.results.length) return reject(404, "Account not found.");
    if (rows.results.length > 1) return reject(409, "Multiple accounts share this email.");
    target = rows.results[0];
  } else {
    const parsed = mutation.safeParse(body);
    if (!parsed.success) return reject(400, "Invalid change. Include a reason.");
    const input = parsed.data;
    target = input.target;
    const now = Date.now();
    const id = target.id;
    let write: D1PreparedStatement;
    switch (input.action) {
      case "grant":
        if (input.until !== null && input.until <= now) return reject(400, "Select a future expiry.");
        write = db.prepare(`INSERT INTO access_gifts(user_id, plan, until) VALUES (?, ?, ?)
          ON CONFLICT(user_id) DO UPDATE SET plan = excluded.plan, until = excluded.until`)
          .bind(id, input.plan, input.until);
        break;
      case "revoke":
        write = db.prepare("DELETE FROM access_gifts WHERE user_id = ?").bind(id);
        break;
      case "reset":
        write = input.metric === "youglish"
          ? db.prepare("DELETE FROM daily_examples WHERE user_id = ? AND period = ?").bind(id, resetAt(input.metric, now))
          : db.prepare("DELETE FROM usage_counters WHERE user_id = ? AND metric = ? AND period = ?")
            .bind(id, input.metric, resetAt(input.metric, now));
        break;
      case "limit":
        write = input.limit === null
          ? db.prepare("DELETE FROM usage_limits WHERE user_id = ? AND metric = ?").bind(id, input.metric)
          : db.prepare(`INSERT INTO usage_limits(user_id, metric, allowance) VALUES (?, ?, ?)
            ON CONFLICT(user_id, metric) DO UPDATE SET allowance = excluded.allowance`)
            .bind(id, input.metric, input.limit);
    }
    const { reason, action, ...details } = input;
    // The NOT NULL constraint rolls the entire batch back on account recreation.
    const audit = db.prepare(`INSERT INTO access_audit(user_id, actor, at, action, details, reason)
      VALUES ((SELECT id FROM users WHERE id = ? AND created_at = ?), ?, ?, ?, ?, ?)`)
      .bind(id, target.createdAt, actor, now, action, JSON.stringify({ ...details, target: undefined }), reason);
    try {
      await db.batch([audit, write]);
    } catch (error) {
      // Only a stale selection is a conflict. Preserve storage failures.
      const current = await db.prepare("SELECT created_at FROM users WHERE id = ?").bind(id).first<{ created_at: string }>();
      if (current?.created_at !== target.createdAt) return reject(409, "Account changed. Reopen the user.");
      throw error;
    }
  }
  const profile = await db.prepare("SELECT id, created_at AS createdAt, display_name AS name, email FROM users WHERE id = ? AND created_at = ?")
    .bind(target.id, target.createdAt).first<Profile>();
  if (!profile) return reject(404, "Account not found.");
  const history = await db.prepare(`SELECT actor, at, action, details, reason FROM access_audit
    WHERE user_id = ? ORDER BY id DESC LIMIT 50`).bind(target.id).all();
  return json({ target, profile, mock, history: history.results, ...await summary(env, target.id) });
}

export function isPlansPage(path: string) {
  return path === "/plans" || path === "/plans/" || path === "/plans.rsc";
}

export function isAdminPage(path: string) {
  return path === "/admin" || path === "/admin/" || path === "/admin.rsc";
}

export async function subscriptionRequest(request: Request, env: BillingEnv, user: string) {
  const url = new URL(request.url);
  const path = url.pathname;
  const mock = localSimulation(env, url);
  if (isAdminPage(path) || path === adminPath) {
    if (!owner(env, user, mock)) return reject(403, "Owner access required.");
    if (isAdminPage(path)) return null;
  }
  if (isPlansPage(path) || path === "/api/subscription" || path === "/api/subscription/plan") {
    if (!subscriptionsVisible(env)) return reject(404, "Not found.");
    if (isPlansPage(path)) return null;
    if (path === "/api/subscription") {
      if (request.method !== "GET") return reject(405, "GET required.");
      return json({ ...await summary(env, user), mock });
    }
  }
  if (path === adminPath || path.startsWith("/api/subscription/")) {
    if (request.method !== "POST") return reject(405, "POST required.");
    if (request.headers.get("Origin") !== url.origin ||
      !/^application\/json(?:;|$)/i.test(request.headers.get("Content-Type") || "")) return reject(403, "Invalid origin or content type.");
    const data = await readBoundedJsonObject(request, 4096);
    if (!data.ok) return reject(data.error.status, "Invalid request.");
    if (path === adminPath) return admin(env, user, data.value, mock);
    if (path === "/api/subscription/plan" && mock) {
      const input = choice.safeParse(data.value);
      if (!input.success) return reject(400, "Invalid choice.");
      const { plan, revision } = input.data;
      const current = await access(env, user);
      const source = current.paid.find(row => row.provider === "mock" && row.active);
      if (current.paid.some(row => row.provider !== "mock" && row.active) ||
          (!source && (plan === "free" || includesPlan(current.plan, plan)))) {
        return reject(409, "Plan unavailable.");
      }
      const action = !source ? "start" : plan === "free" ? "cancel" : plan === source.plan ? "resume"
        : includesPlan(plan, source.plan) ? "upgrade" : "downgrade";
      const changed = await simulate(env.DB, user, { action, revision, plan: plan === "free" ? undefined : plan });
      if (!changed) return reject(409, "Invalid or stale transition.");
      return json({ ...await summary(env, user), mock });
    }
    if (path === "/api/subscription/youglish") {
      const clip = z.string().trim().min(1).max(200).safeParse(data.value.clip);
      if (!clip.success) return reject(400, "Invalid example.");
      if (mode(env) === "off") return json({ ok: true });
      // Keep video references out of the usage history. Deduplication is private
      // to one account and UTC day, including when a request crosses midnight.
      const now = Date.now();
      const input = JSON.stringify([user, resetAt("youglish", now), clip.data]);
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
      const reference = btoa(String.fromCharCode(...new Uint8Array(digest)));
      const result = await admitExample(env, user, reference, now);
      return result.ok ? json({ ok: true }) : json({ error: result.message, resetAt: result.resetAt }, result.status);
    }
    return reject(404, "Not found.");
  }
  if (mode(env) !== "enforce") return null;
  const canonical = decodeURIComponent(path).replace(/\/{2,}/g, "/").replace(/\/$/, "").toLowerCase();
  if (["POST", "PATCH"].includes(request.method) && /^\/api\/ai\/chats(?:\/[^/]+\/(?:messages|targets))?$/.test(canonical)) {
    return requirePlan(env, user, "pro");
  }
  if (canonical === "/api/practice-memory" ||
    (canonical === "/api/practice-memory/settings" && request.method === "PUT") ||
    (canonical === "/api/practice-memory/history" && request.method === "PATCH") ||
    (canonical === "/api/videos" && request.method === "POST")) {
    return requirePlan(env, user, "core");
  }
  return null;
}
