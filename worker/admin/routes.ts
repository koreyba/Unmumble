import { isAccountOwner } from "@/lib/account-owner";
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

export async function adminRequest(
  route: AdminRoute, request: Request, env: BillingEnv, user: string, mock: boolean,
) {
  if (!isAccountOwner(env, user, mock)) return reject(403, "Owner access required.");
  if (route === "page") return null;
  const body = await readSubscriptionPost(request);
  if (body instanceof Response) return body;
  switch (route) {
    case "subscriptions": return adminSubscriptions(env, user, body, mock);
    case "badges": return adminBadges(env.DB, user, body);
  }
}
