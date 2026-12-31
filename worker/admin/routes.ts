import { createHash } from "node:crypto";
import type { BillingEnv } from "@/lib/subscriptions/plans";
import { readSubscriptionPost, reject } from "../subscription-http";
import { adminBadges } from "./badges";
import { adminSubscriptions } from "./subscriptions";

export function isAdminPage(path: string) {
  return path === "/admin" || path === "/admin/" || path === "/admin.rsc";
}

type AdminRoute = "page" | "subscriptions" | "badges";

export function adminRoute(path: string): AdminRoute | null {
  if (isAdminPage(path)) return "page";
  if (path === "/api/admin/subscriptions") return "subscriptions";
  if (path === "/api/admin/badges") return "badges";
  return null;
}

function owner(env: BillingEnv, subject: string, local: boolean) {
  if (!subject || subject.startsWith("demo:") || subject.startsWith("legacy:")) return false;
  if (local) return env.BILLING_ADMIN_ID === subject;
  if (!env.BILLING_ADMIN_ID_SHA256) return false;
  // Hash the authenticated Access subject to keep the raw account ID out of version control.
  return createHash("sha256").update(subject).digest("hex") === env.BILLING_ADMIN_ID_SHA256;
}

export async function adminRequest(
  route: AdminRoute, request: Request, env: BillingEnv, user: string, mock: boolean,
) {
  if (!owner(env, user, mock)) return reject(403, "Owner access required.");
  if (route === "page") return null;
  const body = await readSubscriptionPost(request);
  if (body instanceof Response) return body;
  switch (route) {
    case "subscriptions": return adminSubscriptions(env, user, body, mock);
    case "badges": return adminBadges(env.DB, user, body);
  }
}
