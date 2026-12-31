import { expect, type BrowserContext } from "@playwright/test";
import { APP_SESSION_COOKIE, issueAppSession } from "../../../lib/app-session";
import { d1AppSessionStore } from "../../../lib/d1-app-sessions";
import type { startWorker } from "./worker";

// Only this test's newly migrated local D1. Shared demo accounts skip credit and badge delivery.
export async function newLearner(
  app: Awaited<ReturnType<typeof startWorker>>, context: BrowserContext, name: string,
) {
  const user = { subject: `learner-${name}`, email: `${name}@journey.invalid`, name };
  const now = new Date().toISOString();
  await app.db.prepare(`INSERT INTO users
    (id, email, display_name, created_at, updated_at, practice_tour, trainer_tour)
    VALUES (?, ?, ?, ?, ?, 'skipped', 'skipped')`).bind(user.subject, user.email, name, now, now).run();
  const session = await issueAppSession(new Request(app.origin), user, d1AppSessionStore(app.db));
  await context.addCookies([{
    url: app.origin + "/", name: APP_SESSION_COOKIE, value: session.token,
    secure: true, httpOnly: true, sameSite: "Lax",
  }]);
  const result = await context.request.get("/api/session");
  expect(await result.json()).toMatchObject({ user: { id: user.subject } });
  return user.subject;
}
