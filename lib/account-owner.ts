import { createHash } from "node:crypto";
import type { BillingEnv } from "@/lib/subscriptions/plans";

export function isAccountOwner(env: BillingEnv, subject: string, local = false) {
  if (!subject || subject.startsWith("demo:") || subject.startsWith("legacy:")) return false;
  if (local) return env.BILLING_ADMIN_ID === subject;
  if (!env.BILLING_ADMIN_ID_SHA256) return false;
  // Hash the authenticated Access subject to keep the raw account ID out of version control.
  return createHash("sha256").update(subject).digest("hex") === env.BILLING_ADMIN_ID_SHA256;
}
