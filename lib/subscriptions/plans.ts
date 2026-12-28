export const plans = ["free", "chrome", "core", "pro"] as const;
export type Plan = typeof plans[number];
export const paidPlans = ["chrome", "core", "pro"] as const;
export type PaidPlan = typeof paidPlans[number];
export const metrics = ["characters", "youglish", "turns"] as const;
export type Metric = typeof metrics[number];

// Test allowances. Set final quantities after measuring costs in observe mode.
export const allowances: Record<Plan, Record<Metric, number>> = {
  free:   { characters: 0,       youglish: 3,   turns: 0 },
  chrome: { characters: 10_000,  youglish: 3,   turns: 0 },
  core:   { characters: 50_000,  youglish: 30,  turns: 0 },
  pro:    { characters: 100_000, youglish: 100, turns: 300 },
};

export const includesPlan = (plan: Plan, minimum: Plan) => plans.indexOf(plan) >= plans.indexOf(minimum);
export const day = 86_400_000;
export const gracePeriod = 3 * day;

export function resetAt(metric: Metric, now: number) {
  if (metric === "youglish") return (Math.floor(now / day) + 1) * day;
  const date = new Date(now);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
}

export type BillingEnv = {
  DB: D1Database;
  BILLING_MODE?: string;
  BILLING_UI?: string;
  BILLING_DEFAULT_PLAN?: string;
  BILLING_ADMIN_ID_SHA256?: string;
  // A synthetic subject can be supplied for loopback simulations only.
  BILLING_ADMIN_ID?: string;
  BILLING_MOCK?: string;
};

// A shared entitlement never creates a paid source or changes a user's gift.
export function defaultPlan(env: BillingEnv) {
  return env.BILLING_DEFAULT_PLAN === "pro" ? "pro" : "free";
}

export function subscriptionsVisible(env: BillingEnv) {
  return env.BILLING_UI === "on";
}

export function mode(env: BillingEnv) {
  const value = env.BILLING_MODE;
  return value === "enforce" || value === "observe" ? value : "off";
}

// Every entry point (including routes using the global Worker env) must apply
// the same loopback boundary to reads as it does to simulation writes.
export function billingForRequest<T extends BillingEnv>(env: T, url: URL): T {
  return env.BILLING_MOCK === "local" && !localSimulation(env, url) ? { ...env, BILLING_MOCK: undefined } : env;
}

export function localSimulation(env: BillingEnv, url: URL) {
  return env.BILLING_MOCK === "local" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
}
