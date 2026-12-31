import { getD1 } from "@/db";
import { isSpecialBadgeId } from "@/lib/progress/special-badges";
import { acknowledgeSpecialBadge, readSpecialCollection } from "@/lib/progress/special-store";
import { privateJson, readBoundedId } from "../../practice-memory/shared";
import { readProgressWrite } from "../write";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const write = await readProgressWrite(request);
  if (write instanceof Response) return write;
  const { userId, payload } = write;
  const { action, ...params } = payload;
  const invalid = () => privateJson({ error: "Invalid badge request." }, 400);

  try {
    const db = getD1();
    const now = new Date();
    if (action === "ack" && Object.keys(params).length === 2) {
      const leaseId = readBoundedId(params.leaseId);
      const grantId = readBoundedId(params.grantId);
      if (!leaseId || !grantId) return invalid();
      const ok = await acknowledgeSpecialBadge(db, userId, leaseId, grantId, now);
      return ok ? privateJson({ ok }) : privateJson({ error: "Award no longer pending." }, 409);
    }

    const { supported } = params;
    if (action !== "claim" || Object.keys(params).length !== 1 ||
        !Array.isArray(supported) || !supported.length || supported.length > 64 ||
        !supported.every(id => typeof id === "string")) return invalid();
    // An OTA can arrive before a Worker rollout, or outlive a rollback.
    // Unknown IDs never lease a reveal or authorize a grant.
    const ids = [...new Set(supported.filter(isSpecialBadgeId))];
    if (!ids.length) return invalid();
    return privateJson(await readSpecialCollection(db, userId, ids, now));
  } catch {
    return privateJson({ error: "Could not load special badges." }, 500);
  }
}
