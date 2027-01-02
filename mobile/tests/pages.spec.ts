import { existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { catalogFixture } from "../../tests/e2e/helpers/catalog";
import { buildProgress, DEFAULT_GOAL } from "../../lib/progress/model";

const packaged = "https://localhost";
const www = fileURLToPath(new URL("../www/", import.meta.url));
const routes = readdirSync(new URL("../../app/", import.meta.url), { recursive: true, encoding: "utf8" })
  .filter(file => /(^|\/)page\.tsx$/.test(file))
  .map(file => "/" + file.replace(/\/?page\.tsx$/, ""));
routes.push("/trainer?phrase=did+you");
// Direct navigation to a browser-only route falls back to Home in the app.
const webOnly = new Map([["/admin", 401], ["/plans", 401], ["/beta", 200]]);

// Compare the actual production builds, excluding the website's floating feedback
// widget and mobile app invitations. Both pages receive the same test data.
async function content(page: Page) {
  return page.evaluate(() => {
    const visible = (el: HTMLElement) => el.getClientRects().length && getComputedStyle(el).visibility !== "hidden";
    const blocks = Array.from(document.querySelectorAll<HTMLElement>("main, body > footer, #root > footer"));
    const controls = Array.from(document.querySelectorAll<HTMLElement>(
      "main :is(button, input, select, textarea, a), footer a, .site-primary-links a"
    )).filter(el => visible(el) && !el.matches('.speech-model input[type="checkbox"]'));
    // The browser installs WASM, while the Android shell offers a Wi-Fi constraint.
    // These platforms have different download sizes, asserted separately below.
    const normalize = (text: string) => text.replace(/\s+/g, " ").replace(/(?:369|384) MB/g, "# MB")
      .replace("Wi-Fi only ", "").trim();
    return {
      text: blocks.map(el => normalize(el.innerText)),
      actions: controls.map(el => [el.tagName, el.getAttribute("href"), el.getAttribute("aria-label")]),
    };
  });
}

// A section can exist in the DOM but still be cut off by a scroll container or the tab bar.
async function endIsReachable(page: Page) {
  return page.evaluate(() => {
    const bottom = document.querySelector(".site-primary-links");
    const items = document.querySelectorAll<HTMLElement>("main :is(h1,h2,p,a,button,textarea,select,li,summary), footer a");
    const last = Array.from(items).reverse().find(el => el.offsetWidth > 1 && el.offsetHeight > 1 && el.checkVisibility({ visibilityProperty: true }));
    if (!last) return false;
    last.scrollIntoView({ block: "center", behavior: "instant" });
    const rect = last.getBoundingClientRect();
    const limit = bottom && getComputedStyle(bottom).position === "fixed" ? bottom.getBoundingClientRect().top : innerHeight;
    return rect.bottom <= limit + 1 && rect.bottom > 0;
  });
}

for (const [locale, width, signedIn] of [["ru-RU", 320, false], ["en-US", 412, true]] as const) {
  test.describe(locale, () => {
    test.use({ locale, viewport: { width, height: 740 } });
    for (const path of routes) {
      const webStatus = webOnly.get(path);
      const title = webStatus ? "web responds with " + webStatus + " and native falls back to Home at " : "packaged page matches the website at ";
      test(title + path, async ({ page, context, baseURL }) => {
        const app = await context.newPage();
        await app.addInitScript(() => {
          Object.assign(window, { unmumbleKokoro: { state: async () => ({
            supported: true, native: true, ready: false, loaded: 0, total: 368444206,
            downloading: false, waitingForWifi: false,
          }) } });
        });
        const errors: string[] = [];
        const user = signedIn ? { id: "reader", name: "Reader", email: "reader@example.com" } : null;
        const now = new Date();
        let retryLogout = false;
        const billingRequests: string[] = [];
        await context.route("**/*", route => {
          const { origin, pathname } = new URL(route.request().url());
          if (origin !== packaged && origin !== baseURL) return route.abort();
          if (origin === packaged && /^\/api\/(admin|subscription)(\/|$)/.test(pathname)) billingRequests.push(pathname);
          if (pathname === "/api/catalog") return route.fulfill({ json: { cards: catalogFixture, formats: {}, mechanisms: {} } });
          if (pathname === "/api/settings/name" && user) return route.fulfill({ json: { accountId: user.id, name: user.name } });
          if (pathname === "/api/settings/voice" && user) return route.fulfill({ json: { accountId: user.id, preference: null } });
          if (pathname === "/api/progress") {
            return route.fulfill({ json: { personal: buildProgress([], now, "UTC", DEFAULT_GOAL), league: null } });
          }
          if (pathname === "/api/logout") return route.fulfill({ status: retryLogout ? 200 : 503, json: {} });
          if (pathname.startsWith("/api/")) return route.fulfill({
            json: { user, phrases: [], videos: [], languages: [], integrations: [], conversations: [] },
          });
          if (origin !== packaged) return route.continue();
          const file = www + (pathname.includes(".") ? pathname.slice(1) : "index.html");
          return existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404 });
        });

        if (webStatus) {
          const response = await page.goto(path);
          expect(response?.status()).toBe(webStatus);
          if (path === "/beta") {
            await expect(page.locator("main .ui-button--primary")).toHaveCount(2);
            expect(await endIsReachable(page)).toBe(true);
          }
        }
        const webPath = webStatus ? "/" : path;
        await Promise.all([page, app].map(async current => {
          current.on("pageerror", e => errors.push(e.message));
          await current.goto(current === app ? packaged + path : webPath);
          await expect(current.locator("main").first()).toBeVisible();
          if (path === "/logout") await expect(current.locator(".page-actions button")).toBeVisible();
          if (path.startsWith("/trainer")) {
            await expect(current.locator("#viewerPhrase")).toHaveText("did you");
            if (current === app) await current.locator("#allowMedia").click();
          }
          if (path === "/chat") await expect(current.locator("main")).toHaveAttribute("data-chat-state", signedIn ? "signed-in" : "guest");
          if (path === "/settings" && signedIn) {
            await expect(current.getByLabel("What should we call you?")).toHaveValue("Reader");
          }
          if (signedIn && (path === "/settings" || path === "/integrations")) {
            await expect(current.locator(".speech-model button")).toHaveText("Download model · " + (current === app ? 369 : 384) + " MB");
            const wifi = current.getByRole("checkbox", { name: "Wi-Fi only" });
            if (current === app) await expect(wifi).toBeChecked();
            else await expect(wifi).toHaveCount(0);
          }
          if (path === "/progress") {
            if (signedIn) {
              await expect(current.locator(".site-progress")).toHaveAttribute("aria-current", "page");
              await expect(current.locator("main h1")).toHaveText("Progress");
            } else {
              await expect(current.locator("main a[href='/sign-in?returnTo=%2Fprogress']")).toBeVisible();
              await expect(current.locator(".site-progress")).toHaveCount(0);
            }
          }
          if (path === "/ai" || path === "/extension") {
            await current.locator("main details").last().locator("summary").click();
          }
        }));
        await expect(page.locator("[data-install]")).toHaveCount(0);
        await expect(app.locator('[data-install], .home-apps, a[href="/beta"]')).toHaveCount(0);
        if (webPath === "/") {
          await expect(page.locator('.home-actions a[href="/beta"]')).toBeVisible();
          await expect(page.locator(".home-apps button")).toBeVisible();
          await page.addStyleTag({ content: ".home-focus .home-apps { display: none; }" });
        }
        await expect(async () => {
          const [web, mobile] = await Promise.all([content(page), content(app)]);
          expect(web.text.join(" ").trim().length).toBeGreaterThan(0);
          expect(mobile).toEqual(web);
          expect(await app.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
          if (path === "/extension") {
            expect(await app.locator(".ext-popover").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
          }
          expect(await endIsReachable(app), "last content should be above the tab bar").toBe(true);
        }).toPass({ timeout: 5000 });

        if (path === "/logout") {
          retryLogout = true;
          await app.locator(".page-actions button").click();
          await expect(app).toHaveURL(packaged + "/");
          await expect(app.locator(".landing-final")).toBeVisible();
        }
        if (webStatus) expect(billingRequests).toEqual([]);
        expect(errors).toEqual([]);
      });
    }
  });
}
