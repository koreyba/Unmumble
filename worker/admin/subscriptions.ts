import { z } from "zod";
import { accountAiCosts } from "@/lib/subscriptions/ai-costs";
import { accountDictationUsage } from "@/lib/dictation/usage";
import { listAccounts, type Profile } from "@/lib/subscriptions/directory";
import { summary } from "@/lib/subscriptions/access";
import type { BillingEnv } from "@/lib/subscriptions/plans";
import { simulate, simulation } from "@/lib/subscriptions/provider";
import { json, reject } from "../subscription-http";
import { applySupportChange, mutation } from "./subscription-changes";
import { support } from "./support";

const list = z.object({ action: z.literal("list"), query: z.string().trim().max(254), page: z.number().int().min(0).max(1_000_000) }).strict();
const detail = z.object({ action: z.literal("detail"), id: z.string().min(1).max(300) }).strict();
const lookup = z.object({ action: z.literal("lookup"), email: z.string().trim().email().max(254) }).strict();
const simulateChange = support.extend({ action: z.literal("simulate"), event: simulation }).strict();
const adminAction = z.discriminatedUnion("action", [list, detail, lookup, simulateChange, ...mutation.options]);
type Target = z.infer<typeof support>["target"];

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

export async function adminSubscriptions(env: BillingEnv, actor: string, body: Record<string, unknown>, mock: boolean) {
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
