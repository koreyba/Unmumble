import { z } from "zod";
import { access, requirePlan, summary, type PaidSource } from "@/lib/subscriptions/access";
import { admitExample } from "@/lib/subscriptions/meter";
import {
  includesPlan, localSimulation, mode, plans, resetAt, subscriptionsVisible, type BillingEnv, type Plan,
} from "@/lib/subscriptions/plans";
import { simulate } from "@/lib/subscriptions/provider";
import { adminRequest, adminRoute } from "./admin/routes";
import { json, readSubscriptionPost, reject } from "./subscription-http";

export { isAdminPage } from "./admin/routes";

export function isPlansPage(path: string) {
  return path === "/plans" || path === "/plans/" || path === "/plans.rsc";
}

const choice = z.object({ plan: z.enum(plans), revision: z.number().int().positive() }).strict();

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
  const body = await readSubscriptionPost(request);
  if (body instanceof Response) return body;
  if (url.pathname === "/api/subscription/plan" && mock) return changePlan(env, user, body);
  if (url.pathname === "/api/subscription/youglish") return checkExample(env, user, body);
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
  const route = adminRoute(path);
  if (route) return adminRequest(route, request, env, user, mock);

  const customerUI = isPlansPage(path) || path === "/api/subscription" || path === "/api/subscription/plan";
  if (customerUI && !subscriptionsVisible(env)) return reject(404, "Not found.");
  if (path === "/api/subscription") {
    if (request.method !== "GET") return reject(405, "GET required.");
    return json({ ...await summary(env, user), mock });
  }
  if (path.startsWith("/api/subscription/")) return subscriptionPost(request, url, env, user, mock);
  return checkFeature(env, user, path, request.method);
}
