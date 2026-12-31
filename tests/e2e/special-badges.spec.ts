import { expect, test, type Page } from "@playwright/test";
import { buildProgress } from "../../lib/progress/model";
import { specialBadgeIds, type BadgeAward } from "../../lib/progress/special-badges";
import { stubAccount } from "./helpers/account";

const first: BadgeAward = { grantId: "1", badgeId: "bugHunter", source: "owner", count: 1, awardedAt: "2026-12-10T12:15:00Z" };
const second: BadgeAward = { ...first, grantId: "2", count: 2, awardedAt: "2026-12-15T12:15:00Z" };
const beta: BadgeAward = { ...first, grantId: "4", badgeId: "betaTester" };
const secret: BadgeAward = { ...first, grantId: "3", badgeId: "explorer", source: "automatic" };

// Keep the synthetic account and badge routes active after a WebKit reload.
test.use({ serviceWorkers: "block" });

test.beforeEach(async ({ page, isMobile }) => {
  if (isMobile) await page.setViewportSize({ width: 320, height: 640 });
});

async function progress(page: Page, grants: BadgeAward[] = [], pending = grants) {
  await stubAccount(page);
  const state = { grants, pending, claims: 0, progressClaims: 0, ack: [] as string[], fail: false, readOnly: false };
  await page.route(/\/api\/progress\?/, route => {
    state.progressClaims++;
    return route.fulfill({ json: {
      personal: buildProgress([], new Date(), "UTC", 5), league: null, readOnly: state.readOnly,
    } });
  });
  await page.route("**/api/progress/badges", route => {
    const body = route.request().postDataJSON();
    expect(route.request().method()).toBe("POST");
    if (body.action === "ack") {
      expect(body).toEqual({ action: "ack", accountId: "learner", leaseId: "lease", grantId: expect.any(String) });
      state.ack.push(body.grantId);
      state.pending = state.pending.filter(award => award.grantId !== body.grantId);
      return route.fulfill({ json: { ok: true } });
    }
    expect(body).toEqual({ action: "claim", accountId: "learner", supported: specialBadgeIds });
    state.claims++;
    if (state.fail) return route.fulfill({ status: 503, json: {} });
    return route.fulfill({ json: { grants: state.grants, pending: state.pending, leaseId: state.pending.length ? "lease" : undefined } });
  });
  return state;
}

test("browse locked badges, return to the tile and keep secrets undiscoverable", async ({ page }) => {
  const state = await progress(page);
  await page.goto("/progress");
  const opener = page.getByRole("button", { name: "Explore badges" });
  await expect(page.locator(".progress-badges button")).toHaveCount(6);
  await opener.click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.locator(".special-tile")).toHaveCount(8);
  await expect(sheet).not.toContainText(/Explorer|Happy Anniversary/);
  const tile = sheet.getByRole("button", { name: "Beta Tester · Locked" });
  await expect(tile.getByText("Help test the beta version of Unmumble.")).toBeVisible();
  await expect(tile).toHaveAccessibleDescription("Help test the beta version of Unmumble.");
  await tile.click();
  await expect(sheet).toContainText("Help test the beta version of Unmumble.");
  await expect(sheet).toContainText("Awarded by the Unmumble team");
  await sheet.getByRole("button", { name: "Back to collection" }).click();
  await expect(tile).toBeFocused();
  await sheet.getByRole("button", { name: "Centurion · Locked" }).click();
  await expect(sheet).toContainText("Practise for 100 days");
  await page.keyboard.press("Escape");
  await expect(opener).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(state.ack).toEqual([]);
});

test("reveal each occurrence, offer the correct detail and keep one tile with its dates", async ({ page }) => {
  const state = await progress(page, [first, second, secret], [first, second]);
  await page.goto("/progress");
  const banner = page.locator(".special-awards");
  const hint = "Report a bug the team can confirm. Each confirmed bug counts.";
  await expect(banner).toContainText("You earned Bug Hunter!");
  await expect(banner.getByText(hint)).toBeVisible();
  await expect(page.locator(".special-recent").getByText(hint)).toBeVisible();
  await expect(banner.locator("b")).toHaveText("×1");
  await expect.poll(() => state.ack).toEqual(["1"]);
  // The server returns ownership without another lease while this queue is active.
  state.pending = [];
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect.poll(() => state.claims).toBe(2);
  await expect(banner).toContainText("You earned Bug Hunter again!");
  await expect(banner.locator("b")).toHaveText("×2");
  await expect.poll(() => state.ack).toEqual(["1", "2"]);
  await expect(banner.getByRole("button", { name: "Bug Hunter" })).toBeVisible();
  await expect(banner.getByRole("button", { name: "Bug Hunter" }).getByText(hint)).toBeVisible();
  await banner.getByRole("button", { name: "Bug Hunter" }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByRole("heading", { name: "Bug Hunter" })).toBeVisible();
  await expect(sheet.locator("time")).toHaveCount(2);
  await expect(sheet.locator("time").first()).toHaveAttribute("datetime", second.awardedAt);
  await page.keyboard.press("Escape");
  await banner.getByRole("button", { name: "Close" }).click();
  await expect(banner).toHaveCount(0);
  await page.reload();
  await page.getByRole("button", { name: "View all", exact: true }).click();
  await expect(sheet.getByRole("button", { name: "Bug Hunter · Times earned · 2" })).toHaveCount(1);
  await expect(sheet.getByRole("button", { name: "Explorer · Earned" })).toBeVisible();
  await expect(sheet.getByText("Earn at least one star on each of the six achievement tracks.")).toBeVisible();
  await expect(sheet).not.toContainText("Happy Anniversary");
  await expect(banner).toHaveCount(0);
  expect(state.ack).toEqual(["1", "2"]);
});

test("static reveal with reduced motion, retry on outage, refresh ownership after correction", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const state = await progress(page, [first, second], [second]);
  state.fail = true;
  await page.goto("/progress");
  await expect(page.locator(".special-strip")).toContainText("Couldn’t load your special badges.");
  await expect(page.locator(".progress-goal")).toBeVisible();
  state.fail = false;
  await page.locator(".special-strip button").click();
  const banner = page.locator(".special-awards");
  await banner.scrollIntoViewIfNeeded();
  await expect.poll(() => state.ack).toEqual(["2"]);
  expect(await banner.evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0);
  await banner.getByRole("button", { name: "View badge" }).click();
  await expect(page.getByRole("dialog")).toContainText("Times earned · 2");
  await page.keyboard.press("Escape");
  state.grants = [first];
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.locator(".special-strip b")).toHaveText("×1");
  await expect(banner).toHaveCount(0);
});

test("shared read-only progress never claims personal awards", async ({ page }) => {
  const state = await progress(page);
  state.readOnly = true;
  await page.goto("/progress");
  await expect(page.locator(".progress-goal")).toBeVisible();
  await expect(page.locator(".special-strip")).toHaveCount(0);
  expect(state.claims).toBe(0);
});

test("dismissing a batch leaves the next grant for a later visit", async ({ page }) => {
  const state = await progress(page, [first, secret]);
  await page.goto("/progress");
  const banner = page.locator(".special-awards");
  await expect.poll(() => state.ack).toEqual(["1"]);
  await banner.getByRole("button", { name: "Close" }).click();
  await expect(banner).toHaveCount(0);
  expect(state.pending).toEqual([secret]);
  await page.reload();
  await expect(banner).toContainText("You earned Explorer!");
  await expect.poll(() => state.ack).toEqual(["1", "3"]);
});

test("hidden visits wait for a verified visible account before claiming", async ({ page }) => {
  const state = await progress(page, [first]);
  await page.addInitScript(() => Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" }));
  await page.goto("/progress");
  await expect(page.locator(".progress-goal")).toBeVisible();
  expect(state.claims).toBe(0);
  await page.evaluate(() => {
    Reflect.deleteProperty(document, "visibilityState");
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect.poll(() => state.ack).toEqual(["1"]);
  expect(state.claims).toBe(1);
  await page.route("**/api/session", route => route.fulfill({ json: { user: null } }));
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.locator(".progress-guest")).toBeVisible();
  await expect(page.locator(".special-strip")).toHaveCount(0);
  await expect(page.locator(".special-awards")).toHaveCount(0);
});

test("preview a locked pin in colour and keep the header controls inside the scroll area", async ({ page, isMobile }) => {
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  const state = await progress(page);
  await page.goto("/progress");
  await page.getByRole("button", { name: "Explore badges" }).click();
  const sheet = page.getByRole("dialog");
  const tile = sheet.getByRole("button", { name: "Beta Tester · Locked" });
  const art = tile.locator(".special-emblem > svg");
  await expect(art).toHaveCSS("filter", /grayscale/);
  if (!isMobile) {
    await tile.hover();
    await expect(art).toHaveCSS("opacity", "1");
    await expect(art).not.toHaveCSS("filter", /grayscale/);
    await expect(tile.locator("b")).toBeVisible();
    await page.mouse.move(0, 0);
    await expect(art).toHaveCSS("filter", /grayscale/);
    await sheet.getByRole("button", { name: "Close" }).focus();
    await page.keyboard.press("Tab");
    await expect(tile).toBeFocused();
    await expect(art).toHaveCSS("opacity", "1");
  }
  await tile.click();
  const back = sheet.getByRole("button", { name: "Back to collection" });
  if (!isMobile) await back.hover();
  await expect(sheet.locator(".special-detail .special-emblem > svg")).toHaveCSS("opacity", "1");
  await expect(sheet.getByText("Locked", { exact: true })).toBeVisible();
  for (const control of [back, sheet.getByRole("button", { name: "Close" })]) {
    const gap = await control.evaluate(button => {
      const area = button.closest(".ui-sheet__body")!.getBoundingClientRect();
      const bounds = button.getBoundingClientRect();
      return Math.min(bounds.top - area.top, bounds.left - area.left, area.right - bounds.right);
    });
    // The 2px focus ring with a 2px offset must fit even during the hover lift.
    expect(gap).toBeGreaterThanOrEqual(4);
  }
  await back.click();
  await expect(tile).toBeVisible();
  expect(state.ack).toEqual([]);
});

test("opening the collection picks up a second manual badge without replacing the first", async ({ page }) => {
  const state = await progress(page, [first], []);
  await page.goto("/progress");
  const strip = page.locator(".special-strip");
  await expect(strip.getByRole("button", { name: /Bug Hunter/ })).toBeVisible();
  state.grants = [beta, first];
  state.pending = [beta];
  await strip.getByRole("button", { name: "View all", exact: true }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByRole("button", { name: "Beta Tester · Earned" })).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Bug Hunter · Times earned · 1" })).toBeVisible();
  expect(state.ack).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(strip.locator(".special-tile")).toHaveCount(2);
  const banner = page.locator(".special-awards");
  await banner.scrollIntoViewIfNeeded();
  await expect(banner).toContainText("You earned Beta Tester!");
  await expect.poll(() => state.ack).toEqual(["4"]);
  expect(state.progressClaims).toBe(1);
});

test("focus, reconnect and history restore refresh only badges and coalesce concurrent signals", async ({ page }) => {
  const state = await progress(page);
  await page.goto("/progress");
  const strip = page.locator(".special-strip");
  await expect(strip.getByRole("button", { name: "Explore badges" })).toBeVisible();
  state.grants = [first];
  state.pending = [first];
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect.poll(() => state.ack).toEqual(["1"]);
  state.grants = [second, first];
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(strip.locator("b")).toHaveText("×2");
  state.grants = [beta, second, first];
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
  await expect(strip.locator(".special-tile")).toHaveCount(2);
  expect(state.claims).toBe(4);
  state.grants = [beta];
  await page.evaluate(() => {
    window.dispatchEvent(new Event("focus"));
    window.dispatchEvent(new Event("online"));
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
  });
  await expect(strip.locator(".special-tile")).toHaveCount(1);
  await expect(page.locator(".special-awards")).toHaveCount(0);
  expect(state.claims).toBe(5);
  expect(state.progressClaims).toBe(1);
  expect(state.ack).toEqual(["1"]);
});

test("a background failure preserves the open collection and a session conflict clears it", async ({ page }) => {
  const state = await progress(page, [first], []);
  await page.goto("/progress");
  const strip = page.locator(".special-strip");
  await expect(strip.getByRole("button", { name: /Bug Hunter/ })).toBeVisible();
  state.fail = true;
  const failed = page.waitForResponse(response => response.url().endsWith("/api/progress/badges") && response.status() === 503);
  await strip.getByRole("button", { name: "View all", exact: true }).click();
  await failed;
  await expect(page.getByRole("dialog").getByRole("button", { name: /Bug Hunter/ })).toBeVisible();
  await page.route("**/api/progress/badges", route => route.fulfill({ status: 409, json: { error: "Account changed." } }));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(strip).toHaveCount(0);
});

test("opening the gallery during a slow refresh rechecks ownership once after the old response", async ({ page }) => {
  const state = await progress(page, [first], []);
  await page.goto("/progress");
  const strip = page.locator(".special-strip");
  await expect(strip.getByRole("button", { name: /Bug Hunter/ })).toBeVisible();

  const stale = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  await page.route("**/api/progress/badges", async route => {
    started.resolve();
    await stale.promise;
    await route.fulfill({ json: { grants: [first], pending: [] } });
  }, { times: 1 });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await started.promise;
  state.grants = [beta, first];
  await strip.getByRole("button", { name: "View all", exact: true }).click();
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  stale.resolve();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByRole("button", { name: "Beta Tester · Earned" })).toBeVisible();
  await expect(sheet.getByRole("button", { name: /Bug Hunter/ })).toBeVisible();
  // Only the original request and the follow-up reach the regular handler.
  expect(state.claims).toBe(2);
  expect(state.progressClaims).toBe(1);
});
