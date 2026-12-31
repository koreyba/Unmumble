import { expect, test, type Page } from "@playwright/test";
import { build } from "esbuild";

const target = { id: "student", createdAt: "2026-02-01T10:00:00Z" };
const profile = { ...target, name: "Student", email: "student@example.org" };
const award = {
  badgeId: "betaTester", grantId: "1a38b35d-ce40-4b86-a30d-60308a8033c2", actor: "owner", reason: "Beta",
  source: "owner", awardedAt: "2026-12-01T09:00:00Z", revokedAt: null, replaced: false,
};

// The Worker authenticates /admin before any browser mocks run. Exercise its
// gate in subscriptions.test.ts and mount the real client here with local data.
let client: string;
test.beforeAll(async () => {
  const bundle = await build({
    stdin: { resolveDir: process.cwd(), loader: "tsx", contents: `
      import { createRoot } from "react-dom/client";
      import Admin from "./app/admin/page";
      createRoot(document.getElementById("root")).render(<Admin />);
    ` },
    bundle: true, write: false, jsx: "automatic", define: { "process.env": "{}", "process.env.NODE_ENV": '"production"' },
  });
  client = bundle.outputFiles[0].text;
});

async function openDirectory(page: Page) {
  await page.route("**/directory-fixture", route => route.fulfill({ contentType: "text/html",
    body: `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
      <link rel="stylesheet" href="/app/globals.css?direct"><div id="root"></div>`,
  }));
  await page.goto("/directory-fixture");
  await page.addScriptTag({ content: client });
}

test.beforeEach(async ({ page }) => {
  const quota = { used: 0, limit: 30, resetAt: Date.now(), override: null };
  const costs = { usd: 0, attempts: 0, reported: 0 };
  await page.route("**/api/admin/subscriptions", route => {
    const input = route.request().postDataJSON();
    if (input.action === "list") return route.fulfill({ json: {
      users: [{ ...profile, plan: "free", source: "free", aiMonth: costs }], total: 1, pageSize: 20,
    } });
    expect(input).toEqual({ action: "detail", id: target.id });
    return route.fulfill({ json: {
      target, profile, history: [], plan: "free", paid: [], gift: null, aiCosts: { month: costs, history: costs },
      voiceUsage: null, usage: { youglish: quota, characters: quota, turns: quota },
    } });
  });
});

async function confirm(page: Page, count: number, reason: string) {
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(profile.email);
  await expect(dialog).toContainText("Awards after change · " + count);
  await dialog.getByLabel("Private reason").fill(reason);
  await dialog.getByRole("button", { name: "Confirm change" }).click();
}

test("owner confirms a single grant, retries a lost reply and corrects that exact award", async ({ page }) => {
  const revoked = { ...award, revokedAt: "2026-12-02T09:00:00Z", revokedBy: "owner", revokeReason: "Mistake" };
  const fresh = { ...award, reason: "Confirmed", grantId: crypto.randomUUID() };
  const snapshots = [[], [award], [revoked], [fresh, { ...revoked, replaced: true }]];
  let accepted = 0;
  let retry: unknown;
  await page.route("**/api/admin/badges", route => {
    const input = route.request().postDataJSON();
    expect(input.target).toEqual(target);
    if (input.action === "detail") return route.fulfill({ json: { grants: snapshots[accepted] } });
    if (!retry) {
      expect(input).toMatchObject({ action: "grant", badgeId: "betaTester", reason: "Beta", operationId: expect.any(String) });
      retry = input;
      return route.abort();
    }
    if (accepted === 0) expect(input).toEqual(retry);
    else expect(input).toMatchObject({ action: accepted === 1 ? "revoke" : "reissue",
      grantId: award.grantId, reason: accepted === 1 ? "Mistake" : "Confirmed" });
    accepted++;
    return route.fulfill({ json: { ok: true } });
  });
  await openDirectory(page);
  await page.getByRole("link", { name: /student@example.org/ }).click();
  const panel = page.getByRole("region", { name: "Special badges" });
  const button = panel.getByRole("button", { name: "Award badge" });
  await button.click();
  await page.keyboard.press("Escape");
  await expect(button).toBeFocused();
  expect(accepted).toBe(0);
  await button.click();
  await expect(page.getByRole("dialog")).toContainText("Beta Tester");
  await confirm(page, 1, "Beta");
  await expect(page.getByLabel("Private reason")).toHaveJSProperty("readOnly", true);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(button).toBeDisabled();
  await panel.getByRole("button", { name: "Revoke award" }).click();
  await confirm(page, 0, "Mistake");
  await panel.getByRole("button", { name: "Reissue award" }).click();
  await confirm(page, 1, "Confirmed");
  await expect(panel).toContainText("Confirmed");
  await expect(panel).toContainText("Mistake");
  await expect(panel.getByRole("button", { name: "Reissue award" })).toHaveCount(0);
  expect(accepted).toBe(3);
});

test("owner browses counted holders, refreshes a conflicting award and returns to the same page", async ({ page }) => {
  let changed = false;
  const first = { ...award, badgeId: "bugHunter", reason: "First report" };
  const latest = { ...first, reason: "Latest report", grantId: crypto.randomUUID() };
  await page.route("**/api/admin/badges", route => {
    const input = route.request().postDataJSON();
    if (input.action === "list") {
      expect(input.badgeId).toBe("bugHunter");
      const holder = input.page === 1 ? { ...profile, name: "Other", id: "other", email: "other@example.org" } : profile;
      return route.fulfill({ json: {
        holders: [{ ...holder, count: changed ? 2 : 1, latestAt: award.awardedAt }], total: 2, pageSize: 1,
      } });
    }
    if (input.action === "detail") return route.fulfill({ json: { grants: changed ? [latest, first] : [first] } });
    expect(input).toMatchObject({ target, action: "grant", badgeId: "bugHunter", reason: "Report" });
    changed = true;
    return route.fulfill({ status: 409 });
  });
  await openDirectory(page);
  const filter = page.getByRole("combobox", { name: "Filter by badge" });
  await filter.selectOption("bugHunter");
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("link", { name: /student@example.org/ }).click();
  await expect(page.getByRole("combobox", { name: "Badge" })).toHaveValue("bugHunter");
  await page.getByRole("button", { name: "Award again" }).click();
  await confirm(page, 2, "Report");
  await expect(page.getByText(/account or award changed/)).toBeVisible();
  await expect(page.getByText(/Latest report/)).toBeVisible();
  await page.getByRole("link", { name: "Users" }).click();
  await expect(filter).toHaveValue("bugHunter");
  await expect(page.getByText("2 / 2")).toBeVisible();
  await expect(page.getByRole("link", { name: /student@example.org/ }).getByText("2", { exact: true })).toBeVisible();
});
