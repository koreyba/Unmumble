import { expect, test as base, type Page } from "@playwright/test";
import { startWorker } from "./worker";

// Avoid a local midnight while checking today's point and tomorrow's first review.
export const timeZone = new Date().getUTCHours() === 23 ? "Asia/Tokyo" : "UTC";

export const test = base.extend<{ app: Awaited<ReturnType<typeof startWorker>> }>({
  app: async ({}, provide) => {
    const app = await startWorker();
    try {
      await provide(app);
      expect(app.unexpected, "Unexpected Worker provider request").toEqual([]);
    } finally {
      await app.close();
    }
  },
  baseURL: async ({ app }, provide) => provide(app.origin),
  ignoreHTTPSErrors: true,
  serviceWorkers: "block",
  timezoneId: timeZone,
  context: async ({ context, app }, provide) => {
    await context.route(url => url.origin !== app.origin, route => route.abort());
    const login = await context.request.post("/api/demo-access", {
      headers: { Origin: app.origin }, data: { access: app.access },
    });
    expect(login.ok()).toBe(true);
    await app.db.prepare("UPDATE users SET practice_tour='skipped', trainer_tour='skipped' WHERE email=?")
      .bind("play-demo@unmumble.invalid").run();

    // A Playwright route.fulfill() has no socket to the local Worker.
    const sockets: Promise<string | null>[] = [];
    context.on("response", response => {
      const url = new URL(response.url());
      if (!url.pathname.startsWith("/api/")) return;
      sockets.push(response.serverAddr().then(address =>
        url.origin === app.origin && address?.ipAddress === url.hostname && address.port === Number(url.port)
          ? null : url.pathname,
      ));
    });
    await provide(context);
    expect(sockets.length).toBeGreaterThan(0);
    expect((await Promise.all(sockets)).filter(Boolean), "API response outside the built Worker").toEqual([]);
  },
});

export async function write(page: Page, method: string, path: string, action: () => Promise<void>) {
  const [response] = await Promise.all([
    page.waitForResponse(r => r.request().method() === method && new URL(r.url()).pathname === path),
    action(),
  ]);
  expect(response.ok(), `${method} ${path} returned ${response.status()}`).toBe(true);
  return response.json();
}
