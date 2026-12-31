import { createHash } from "node:crypto";
import { z } from "zod";
import { readBoundedJsonObject } from "@/lib/ai-chat/contracts";
import { isSpecialBadgeId, type SpecialBadgeId } from "@/lib/progress/special-badges";
import { BADGE_HOLDER_PAGE_SIZE, changeOwnerBadge, listBadgeHolders, readOwnerBadges } from "@/lib/progress/special-store";
import { accountAiCosts } from "@/lib/subscriptions/ai-costs";
import { accountDictationUsage } from "@/lib/dictation/usage";
import { listAccounts, type Profile } from "@/lib/subscriptions/directory";
import { access, requirePlan, summary, type PaidSource } from "@/lib/subscriptions/access";
import { admitExample } from "@/lib/subscriptions/meter";
import { includesPlan, localSimulation, metrics, mode, paidPlans, plans, resetAt, subscriptionsVisible, type BillingEnv, type Plan } from "@/lib/subscriptions/plans";
import { simulate, simulation } from "@/lib/subscriptions/provider";

const headers = { "Cache-Control": "private, no-store" };
const json = (data: unknown, status = 200) => Response.json(data, { headers, status });
const reject = (status: number, error: string) => json({ error }, status);
const adminPath = "/api/admin/subscriptions";
const badgesPath = "/api/admin/badges";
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
const badgeId = z.custom<SpecialBadgeId>(isSpecialBadgeId);
const badgeChange = support.extend({ operationId: z.string().uuid() });
const badgeAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("list"), badgeId, page: z.number().int().min(1).max(1_000_000) }).strict(),
  z.object({ action: z.literal("detail"), target: support.shape.target }).strict(),
  badgeChange.extend({ action: z.literal("grant"), badgeId }).strict(),
  badgeChange.extend({ action: z.enum(["revoke", "reissue"]), grantId: z.string().uuid() }).strict(),
]);

async function adminBadges(db: D1Database, actor: string, body: Record<string, unknown>) {
  const parsed = badgeAction.safeParse(body);
  if (!parsed.success) return reject(400, "Invalid badge request.");
  const input = parsed.data;
  if (input.action === "list") {
    const result = await listBadgeHolders(db, input.badgeId, input.page);
    return json({ ...result, pageSize: BADGE_HOLDER_PAGE_SIZE });
  }
  if (input.action !== "detail") {
    const result = await changeOwnerBadge(db, actor, input, new Date());
    return result === "conflict" ? reject(409, "Account or award changed.") : json({ ok: true });
  }
  const { id, createdAt } = input.target;
  const exists = await db.prepare("SELECT 1 FROM users WHERE id = ? AND created_at = ?").bind(id, createdAt).first();
  if (!exists) return reject(409, "Account changed.");
  return json({ grants: await readOwnerBadges(db, id, createdAt) });
}

const metric = z.enum(metrics);
const choice = z.object({ plan: z.enum(plans), revision: z.number().int().positive() }).strict();
const simulateChange = support.extend({ action: z.literal("simulate"), event: simulation }).strict();
const mutation = z.discriminatedUnion("action", [
  support.extend({ action: z.literal("grant"), plan: z.enum(paidPlans),
    until: z.number().int().max(8640000000000000).nullable() }).strict(),
  support.extend({ action: z.literal("revoke") }).strict(),
  support.extend({ action: z.literal("reset"), metric, period: z.number().int().positive(), operationId: z.string().uuid() }).strict(),
  support.extend({ action: z.literal("limit"), metric, limit: z.number().int().min(0).max(100_000_000).nullable() }).strict(),
]);

const adminAction = z.discriminatedUnion("action", [list, detail, lookup, simulateChange, ...mutation.options]);
type SupportChange = z.infer<typeof mutation>;
type Target = SupportChange["target"];

function supportWrite(db: D1Database, input: SupportChange, now: number) {
  const id = input.target.id;
  switch (input.action) {
    case "grant":
      if (input.until !== null && input.until <= now) return reject(400, "Select a future expiry.");
      return db.prepare(`INSERT INTO access_gifts(user_id, plan, until) VALUES (?, ?, ?)
        ON CONFLICT(user_id) DO UPDATE SET plan = excluded.plan, until = excluded.until`)
        .bind(id, input.plan, input.until);
    case "revoke":
      return db.prepare("DELETE FROM access_gifts WHERE user_id = ?").bind(id);
    case "reset":
      if (input.period !== resetAt(input.metric, now)) return reject(409, "Period changed. Reopen the user.");
      return input.metric === "youglish"
        ? db.prepare("DELETE FROM daily_examples WHERE user_id = ? AND period = ?").bind(id, input.period)
        : db.prepare("DELETE FROM usage_counters WHERE user_id = ? AND metric = ? AND period = ?")
          .bind(id, input.metric, input.period);
    case "limit":
      return input.limit === null
        ? db.prepare("DELETE FROM usage_limits WHERE user_id = ? AND metric = ?").bind(id, input.metric)
        : db.prepare(`INSERT INTO usage_limits(user_id, metric, allowance) VALUES (?, ?, ?)
          ON CONFLICT(user_id, metric) DO UPDATE SET allowance = excluded.allowance`)
          .bind(id, input.metric, input.limit);
  }
}

async function applySupportChange(db: D1Database, actor: string, input: SupportChange) {
  const { target, reason, action, ...details } = input;
  const { id } = target;
  const now = Date.now();
  const write = supportWrite(db, input, now);
  if (write instanceof Response) return write;
  // The NOT NULL constraint rolls the entire batch back on account recreation.
  const audit = db.prepare(`INSERT INTO access_audit(user_id, actor, at, action, details, reason)
    VALUES ((SELECT id FROM users WHERE id = ? AND created_at = ?), ?, ?, ?, ?, ?)`)
    .bind(id, target.createdAt, actor, now, action, JSON.stringify(details), reason);
  try {
    const changes = [audit, write];
    if (input.action === "reset" && input.metric === "turns") {
      changes.push(db.prepare("DELETE FROM ai_reply_slots WHERE user_id = ? AND period = ?").bind(id, input.period));
    }
    await db.batch(changes);
  } catch (error) {
    // A unique audit entry fences concurrent retries in the same transaction.
    const current = await db.prepare("SELECT created_at FROM users WHERE id = ?").bind(id).first<{ created_at: string }>();
    if (current?.created_at !== target.createdAt) return reject(409, "Account changed. Reopen the user.");
    if (input.action === "reset") {
      const prior = await db.prepare(`SELECT details FROM access_audit WHERE user_id = ? AND actor = ?
        AND action = 'reset' AND json_extract(details, '$.operationId') = ?`)
        .bind(id, actor, input.operationId).first<string>("details");
      if (prior) return prior === JSON.stringify(details) ? target : reject(409, "Already used reset ID.");
    }
    throw error;
  }
  return target;
}

async function adminTarget(db: D1Database, actor: string, input: Exclude<z.infer<typeof adminAction>, { action: "list" }>) {
  switch (input.action) {
    case "detail":
      return await db.prepare("SELECT id, created_at AS createdAt FROM users WHERE id = ?")
        .bind(input.id).first<Target>() ?? reject(404, "Account not found.");
    case "lookup": {
      const rows = await db.prepare(`SELECT id, created_at AS createdAt FROM users
        WHERE email = ? COLLATE NOCASE LIMIT 2`).bind(input.email).all<Target>();
      if (!rows.results.length) return reject(404, "Account not found.");
      if (rows.results.length > 1) return reject(409, "Multiple accounts share this email.");
      return rows.results[0];
    }
    case "simulate": {
      const { event, reason, target } = input;
      const updated = await simulate(db, target.id, event, Date.now(), {
        actor, createdAt: target.createdAt, reason, details: JSON.stringify(event),
      });
      return updated ? target : reject(409, "Invalid or stale transition.");
    }
    default:
      return applySupportChange(db, actor, input);
  }
}

async function admin(env: BillingEnv, actor: string, body: Record<string, unknown>, mock: boolean) {
  if (body.action === "simulate" && !mock) return reject(404, "Not found.");
  const parsed = adminAction.safeParse(body);
  if (!parsed.success) return reject(400, "Invalid request. Include a reason for changes.");
  const input = parsed.data;
  if (input.action === "list") return json(await listAccounts(env, input.query, input.page));

  const db = env.DB;
  const target = await adminTarget(db, actor, input);
  if (target instanceof Response) return target;
  const profile = await db.prepare("SELECT id, created_at AS createdAt, display_name AS name, email FROM users WHERE id = ? AND created_at = ?")
    .bind(target.id, target.createdAt).first<Profile>();
  if (!profile) return reject(404, "Account not found.");
  const history = await db.prepare(`SELECT id, actor, at, action, details, reason FROM access_audit
    WHERE user_id = ? ORDER BY id DESC LIMIT 50`).bind(target.id).all();
  const now = Date.now();
  const [accessSummary, costs, voiceUsage] = await Promise.all([
    summary(env, target.id, now), accountAiCosts(db, [target.id], now),
    accountDictationUsage(db, target.id, now).catch(() => {
      console.warn("Could not read dictation usage.");
      return null;
    }),
  ]);
  return json({ target, profile, mock, history: history.results, aiCosts: costs.get(target.id), voiceUsage, ...accessSummary });
}

export function isPlansPage(path: string) {
  return path === "/plans" || path === "/plans/" || path === "/plans.rsc";
}

export function isAdminPage(path: string) {
  return path === "/admin" || path === "/admin/" || path === "/admin.rsc";
}

function planAction(source: PaidSource | undefined, plan: Plan) {
  if (!source) return "start";
  if (plan === "free") return "cancel";
  if (plan === source.plan) return "resume";
  return includesPlan(plan, source.plan) ? "upgrade" : "downgrade";
}

async function changePlan(env: BillingEnv, user: string, body: Record<string, unknown>) {
  const input = choice.safeParse(body);
  if (!input.success) return reject(400, "Invalid choice.");
  const { plan, revision } = input.data;
  const current = await access(env, user);
  if (current.defaultPlan === "pro") return reject(409, "Pro is already included.");
  const source = current.paid.find(row => row.provider === "mock" && row.active);
  if (current.paid.some(row => row.provider !== "mock" && row.active) ||
      (!source && includesPlan(current.plan, plan))) {
    return reject(409, "Plan unavailable.");
  }
  const action = planAction(source, plan);
  const changed = await simulate(env.DB, user, { action, revision, plan: plan === "free" ? undefined : plan });
  if (!changed) return reject(409, "Invalid or stale transition.");
  return json({ ...await summary(env, user), mock: true });
}

async function checkExample(env: BillingEnv, user: string, body: Record<string, unknown>) {
  const clip = z.string().trim().min(1).max(200).safeParse(body.clip);
  if (!clip.success) return reject(400, "Invalid example.");
  if (mode(env) === "off") return json({ ok: true });
  // Keep video references private to one account and UTC day.
  const now = Date.now();
  const input = JSON.stringify([user, resetAt("youglish", now), clip.data]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  const reference = btoa(String.fromCodePoint(...new Uint8Array(digest)));
  const result = await admitExample(env, user, reference, now);
  return result.ok ? json({ ok: true }) : json({ error: result.message, resetAt: result.resetAt }, result.status);
}

async function subscriptionPost(request: Request, url: URL, env: BillingEnv, user: string, mock: boolean) {
  if (request.method !== "POST") return reject(405, "POST required.");
  if (request.headers.get("Origin") !== url.origin ||
      !/^application\/json(?:;|$)/i.test(request.headers.get("Content-Type") || "")) return reject(403, "Invalid origin or content type.");
  const data = await readBoundedJsonObject(request, 4096);
  if (!data.ok) return reject(data.error.status, "Invalid request.");
  if (url.pathname === adminPath) return admin(env, user, data.value, mock);
  if (url.pathname === badgesPath) return adminBadges(env.DB, user, data.value);
  if (url.pathname === "/api/subscription/plan" && mock) return changePlan(env, user, data.value);
  if (url.pathname === "/api/subscription/youglish") return checkExample(env, user, data.value);
  return reject(404, "Not found.");
}

function checkFeature(env: BillingEnv, user: string, path: string, method: string) {
  if (mode(env) !== "enforce") return null;
  const canonical = decodeURIComponent(path).replace(/\/{2,}/g, "/").replace(/\/$/, "").toLowerCase();
  if ((canonical === "/api/ai/dictation" && method === "POST") ||
    (["POST", "PATCH"].includes(method) && /^\/api\/ai\/chats(?:\/[^/]+\/(?:messages|targets))?$/.test(canonical))) {
    return requirePlan(env, user, "pro");
  }
  if (canonical === "/api/practice-memory" ||
    (canonical === "/api/practice-memory/settings" && method === "PUT") ||
    (canonical === "/api/practice-memory/history" && method === "PATCH") ||
    (canonical === "/api/videos" && method === "POST")) {
    return requirePlan(env, user, "core");
  }
  return null;
}

export async function subscriptionRequest(request: Request, env: BillingEnv, user: string) {
  const url = new URL(request.url);
  const path = url.pathname;
  const mock = localSimulation(env, url);
  if (isAdminPage(path) || path === adminPath || path === badgesPath) {
    if (!owner(env, user, mock)) return reject(403, "Owner access required.");
    return isAdminPage(path) ? null : subscriptionPost(request, url, env, user, mock);
  }
  const customerUI = isPlansPage(path) || path === "/api/subscription" || path === "/api/subscription/plan";
  if (customerUI && !subscriptionsVisible(env)) return reject(404, "Not found.");
  if (path === "/api/subscription") {
    if (request.method !== "GET") return reject(405, "GET required.");
    return json({ ...await summary(env, user), mock });
  }
  if (path.startsWith("/api/subscription/")) return subscriptionPost(request, url, env, user, mock);
  return checkFeature(env, user, path, request.method);
}
