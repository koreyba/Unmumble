import { z } from "zod";
import { isSpecialBadgeId, type SpecialBadgeId } from "@/lib/progress/special-badges";
import { BADGE_HOLDER_PAGE_SIZE, changeOwnerBadge, listBadgeHolders, readOwnerBadges } from "@/lib/progress/special-store";
import { json, reject } from "../subscription-http";
import { support } from "./support";

const badgeId = z.custom<SpecialBadgeId>(isSpecialBadgeId);
const badgeChange = support.extend({ operationId: z.string().uuid() });
const badgeAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("list"), badgeId, page: z.number().int().min(1).max(1_000_000) }).strict(),
  z.object({ action: z.literal("detail"), target: support.shape.target }).strict(),
  badgeChange.extend({ action: z.literal("grant"), badgeId }).strict(),
  badgeChange.extend({ action: z.enum(["revoke", "reissue"]), grantId: z.string().uuid() }).strict(),
]);

export async function adminBadges(db: D1Database, actor: string, body: Record<string, unknown>) {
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
