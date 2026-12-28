import { existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { catalogFixture } from "../../tests/e2e/helpers/catalog";

const packaged = "https://localhost";
const www = fileURLToPath(new URL("../www/", import.meta.url));
const routes = readdirSync(new URL("../../app/", import.meta.url), { recursive: true, encoding: "utf8" })
  .filter(file => /(^|\/)page\.tsx$/.test(file))
  .map(file => "/" + file.replace(/\/?page\.tsx$/, ""));
routes.push("/trainer?phrase=did+you");
// The native shell has neither owner tools nor checkout. Direct navigation
// to either web-only path must keep the standard mobile landing page.
const webOnly = new Set(["/admin", "/plans"]);

// Compare the actual production builds, excluding the website's floating feedback
// widget and the browser install prompt. Both pages receive the same test data.
async function content(page: Page) {
  return page.evaluate(() => {
    const visible = (el: HTMLElement) => el.getClientRects().length && getComputedStyle(el).visibility !== "hidden";
    const blocks = Array.from(document.querySelectorAll<HTMLElement>("main, body > footer, #root > footer"));
    const controls = Array.from(document.querySelectorAll<HTMLElement>(
      "main :is(button, input, select, textarea, a), footer a, .site-primary-links a"
    )).filter(el => visible(el) && !el.closest("[data-install]"));
    return {
      text: blocks.map(el => el.innerText.replace(/\s+/g, " ").trim()),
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
      const restricted = webOnly.has(path);
      const title = restricted ? "web requires a session and native falls back to Home at " : "packaged page matches the website at ";
      test(title + path, async ({ page, context, baseURL }) => {
        const app = await context.newPage();
        const errors: string[] = [];
        const user = signedIn ? { id: "reader", name: "Reader", email: "reader@example.com" } : null;
        let retryLogout = false;
        const billingRequests: string[] = [];
        await context.route("**/*", route => {
          const { origin, pathname } = new URL(route.request().url());
          if (origin !== packaged && origin !== baseURL) return route.abort();
          if (origin === packaged && /^\/api\/(admin|subscription)(\/|$)/.test(pathname)) billingRequests.push(pathname);
          if (pathname === "/api/catalog") return route.fulfill({ json: { cards: catalogFixture, formats: {}, mechanisms: {} } });
          if (pathname === "/api/logout") return route.fulfill({ status: retryLogout ? 200 : 503, json: {} });
          if (pathname.startsWith("/api/")) return route.fulfill({
            json: { user, phrases: [], videos: [], languages: [], integrations: [], conversations: [] },
          });
          if (origin !== packaged) return route.continue();
          const file = www + (pathname.includes(".") ? pathname.slice(1) : "index.html");
          return existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404 });
        });

        if (restricted) {
          const denied = await page.goto(path);
          expect(denied?.status()).toBe(401);
        }
        const webPath = restricted ? "/" : path;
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
          if (path === "/ai" || path === "/extension") {
            await current.locator("main details").last().locator("summary").click();
          }
        }));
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
        if (restricted) expect(billingRequests).toEqual([]);
        expect(errors).toEqual([]);
      });
    }
  });
}
