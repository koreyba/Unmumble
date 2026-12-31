import { expect, test, type Page } from "@playwright/test";
import { build } from "esbuild";
import { specialBadgeIds } from "../../lib/progress/special-badges";
import en from "../../locales/en.json" with { type: "json" };

const target = { id: "student", createdAt: "2026-02-01T10:00:00Z" };
const profile = { ...target, name: "Student", email: "student@example.org" };
const award = {
  badgeId: "betaTester", grantId: "1a38b35d-ce40-4b86-a30d-60308a8033c2", actor: "owner", reason: "Beta",
  source: "owner", awardedAt: "2026-12-01T09:00:00Z", revokedAt: null, replaced: false,
};

// The Worker authenticates /admin before any browser mocks run. Exercise its
// gate in subscriptions.test.ts and mount the real client here with local data.
let client: string;
let css: string | undefined;
test.beforeAll(async () => {
  const bundle = await build({
    stdin: { resolveDir: process.cwd(), loader: "tsx", contents: `
      import { createRoot } from "react-dom/client";
      import Admin from "./app/admin/page";
      import { InterfaceLanguageProvider } from "./app/components/interface-language";
      import fr from "./locales/fr.json";
      const lang = document.documentElement.lang;
      createRoot(document.getElementById("root")).render(
        <InterfaceLanguageProvider lang={lang} catalog={lang === "fr" ? fr : null}><Admin /></InterfaceLanguageProvider>
      );
    ` },
    bundle: true, write: false, outdir: "memory", jsx: "automatic",
    define: { "process.env": "{}", "process.env.NODE_ENV": '"production"' },
  });
  client = bundle.outputFiles.find(file => file.path.endsWith(".js"))!.text;
  css = bundle.outputFiles.find(file => file.path.endsWith(".css"))?.text;
});

async function openDirectory(page: Page, lang = "en") {
  await page.route("**/directory-fixture", route => route.fulfill({ contentType: "text/html",
    body: `<!doctype html><html lang="${lang}"><meta name="viewport" content="width=device-width, initial-scale=1">
      <link rel="stylesheet" href="/app/globals.css?direct"><div id="root"></div>`,
  }));
  await page.goto("/directory-fixture");
  if (css) await page.addStyleTag({ content: css });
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

async function confirm(page: Page, count: number, reason?: string) {
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(profile.email);
  await expect(dialog).toContainText("Awards after change · " + count);
  const field = dialog.getByLabel("Private reason");
  if (reason) await field.fill(reason);
  else await expect(field).toHaveValue("Manual award");
  await dialog.getByRole("button", { name: "Confirm change" }).click();
}

test("owner adds two badges, retries a lost reply and corrects only the selected badge", async ({ page }) => {
  const revoked = { ...award, revokedAt: "2026-12-02T09:00:00Z", revokedBy: "owner", revokeReason: "Mistake" };
  const fresh = { ...award, reason: "Confirmed", grantId: crypto.randomUUID() };
  const explorer = { ...award, badgeId: "explorer", grantId: crypto.randomUUID(), reason: "Manual award" };
  const snapshots = [[], [award], [explorer, award], [explorer, revoked], [fresh, explorer, { ...revoked, replaced: true }]];
  const commands = [
    { action: "grant", badgeId: "betaTester", reason: "Beta" },
    { action: "grant", badgeId: "explorer", reason: explorer.reason },
    { action: "revoke", grantId: award.grantId, reason: "Mistake" },
    { action: "reissue", grantId: award.grantId, reason: "Confirmed" },
  ];
  let accepted = 0;
  const operations = new Set<string>();
  let retry: unknown;
  await page.route("**/api/admin/badges", route => {
    const input = route.request().postDataJSON();
    expect(input.target).toEqual(target);
    if (input.action === "detail") return route.fulfill({ json: { grants: snapshots[accepted] } });
    if (retry) {
      expect(input).toEqual(retry);
      retry = undefined;
    } else {
      expect(input).toEqual({ ...commands[accepted], target, operationId: expect.any(String) });
      expect(operations.has(input.operationId)).toBe(false);
      operations.add(input.operationId);
      accepted++;
      if (accepted === 1) {
        // The server accepted the grant, but its response never arrived.
        retry = input;
        return route.abort();
      }
    }
    return route.fulfill({ json: { ok: true } });
  });
  await openDirectory(page);
  await page.getByRole("link", { name: /student@example.org/ }).click();
  const panel = page.getByRole("region", { name: "Special badges" });
  const button = panel.getByRole("button", { name: "Add badge" });
  const dialog = page.getByRole("dialog");
  const beta = panel.locator('button[data-badge="betaTester"]');
  const other = panel.locator('button[data-badge="explorer"]');
  const chooseBeta = dialog.locator('button[data-badge="betaTester"]');
  await button.click();
  const gallery = dialog.locator("button.special-tile");
  await expect(gallery).toHaveCount(10);
  await expect(gallery.locator(".special-emblem > svg")).toHaveCount(10);
  expect(await gallery.evaluateAll(tiles => tiles.map(tile => tile.getAttribute("data-badge")).sort()))
    .toEqual([...specialBadgeIds].sort());
  await chooseBeta.click();
  await expect(dialog.getByLabel("Private reason")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(button).toBeFocused();
  expect(accepted).toBe(0);
  await button.click();
  await chooseBeta.click();
  await expect(dialog).toContainText("Beta Tester");
  await confirm(page, 1, "Beta");
  await expect(page.getByLabel("Private reason")).toHaveJSProperty("readOnly", true);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(beta).toBeVisible();

  await button.click();
  await expect(chooseBeta).toBeDisabled();
  await dialog.locator('button[data-badge="explorer"]').click();
  await confirm(page, 1);
  await expect(other).toBeVisible();
  await expect(beta).toBeVisible();
  await expect(panel.locator("button[data-badge]")).toHaveCount(2);

  await beta.click();
  await expect(dialog).not.toContainText(explorer.reason);
  await dialog.getByRole("button", { name: "Revoke award" }).click();
  await confirm(page, 0, "Mistake");
  await expect(beta).toHaveCount(0);
  await expect(other).toBeVisible();
  await button.click();
  await chooseBeta.click();
  await dialog.getByRole("button", { name: "Reissue award" }).click();
  await confirm(page, 1, "Confirmed");
  await expect(beta).toBeVisible();
  await expect(other).toBeVisible();
  await beta.click();
  await expect(dialog).toContainText("Confirmed");
  await expect(dialog).toContainText("Mistake");
  await expect(dialog.getByRole("button", { name: "Reissue award" })).toHaveCount(0);
  expect(accepted).toBe(commands.length);
});

test("admin badges explain how to earn them in the collection and picker", async ({ page }) => {
  await page.route("**/api/admin/badges", route => route.fulfill({ json: { grants: [award] } }));
  await openDirectory(page);
  await page.getByRole("link", { name: /student@example.org/ }).click();
  const panel = page.getByRole("region", { name: "Special badges" });
  const beta = panel.getByRole("button", { name: "Beta Tester · Earned" });
  const hint = "Help test the beta version of Unmumble.";
  await expect(beta.getByText(hint)).toBeVisible();
  await beta.hover();
  await expect(beta).toHaveAttribute("title", hint);
  await expect(beta).toHaveAccessibleDescription(hint);
  await beta.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText(hint)).toBeVisible();
  await page.keyboard.press("Escape");

  await panel.getByRole("button", { name: "Add badge" }).click();
  for (const id of specialBadgeIds) {
    const tile = dialog.locator(`button[data-badge="${id}"]`);
    const condition = en[`special.hint.${id}`];
    await expect(tile.getByText(condition, { exact: true })).toBeVisible();
    await expect(tile).toHaveAccessibleDescription(condition);
  }
  const owned = dialog.getByRole("button", { name: "Beta Tester · Earned" });
  await expect(owned).toBeDisabled();
  await owned.hover();
  await expect(owned).toHaveAttribute("title", hint);
  const explorer = dialog.getByRole("button", { name: "Explorer" });
  await explorer.hover();
  await expect(explorer).toHaveAttribute("title", "Earn at least one star on each of the six achievement tracks.");
  await expect(dialog.locator("button[data-badge][title]")).toHaveCount(specialBadgeIds.length);
});

test("owner sees the whole collection and can revoke just one counted occurrence", async ({ page }) => {
  const all = specialBadgeIds.map(badgeId => ({ ...award, badgeId, grantId: crypto.randomUUID(), reason: "Original" }));
  const extra = { ...award, badgeId: "coCreator", reason: "Second idea", awardedAt: "2026-12-02T09:00:00Z" };
  let revoked = false;
  await page.route("**/api/admin/badges", route => {
    const input = route.request().postDataJSON();
    if (input.action === "detail") {
      const current = revoked ? { ...extra, revokedAt: "2026-12-03T09:00:00Z", revokedBy: "owner", revokeReason: "Duplicate" } : extra;
      return route.fulfill({ json: { grants: [current, ...all] } });
    }
    expect(input).toMatchObject({ target, action: "revoke", grantId: extra.grantId, reason: "Duplicate" });
    revoked = true;
    return route.fulfill({ json: { ok: true } });
  });
  await openDirectory(page);
  await page.getByRole("link", { name: /student@example.org/ }).click();
  const panel = page.getByRole("region", { name: "Special badges" });
  const owned = panel.locator("button[data-badge]:visible");
  await expect(owned).toHaveCount(10);
  const counted = panel.locator('button[data-badge="coCreator"]');
  await expect(counted).toContainText("×2");
  const history = page.getByRole("dialog");
  await panel.getByRole("button", { name: "Add badge" }).click();
  await expect(history.locator("button.special-tile:disabled")).toHaveCount(8);
  await expect(history.locator('button[data-badge="coCreator"]')).toBeEnabled();
  await expect(history.locator('button[data-badge="bugHunter"]')).toBeEnabled();
  await page.keyboard.press("Escape");
  await counted.click();
  await expect(history.getByRole("button", { name: "Revoke award" })).toHaveCount(2);
  await history.getByRole("listitem").filter({ hasText: "Second idea" }).getByRole("button", { name: "Revoke award" }).click();
  await confirm(page, 1, "Duplicate");
  await expect(counted).toContainText("×1");
  await expect(owned).toHaveCount(10);
  expect(await owned.evaluateAll(tiles => tiles.map(tile => tile.getAttribute("data-badge")).sort()))
    .toEqual([...specialBadgeIds].sort());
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
  const filter = page.getByRole("button", { name: "Filter by badge" });
  await filter.click();
  const picker = page.getByRole("dialog", { name: "Filter by badge" });
  const bug = picker.getByRole("button", { name: "Bug Hunter" });
  await expect(bug.getByText(en["special.hint.bugHunter"])).toBeVisible();
  await bug.click();
  await expect(page.getByText(en["special.hint.bugHunter"])).toBeVisible();
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("link", { name: /student@example.org/ }).click();
  const tile = page.getByRole("region", { name: "Special badges" }).locator('button[data-badge="bugHunter"]');
  await tile.click();
  await page.getByRole("button", { name: "Award again" }).click();
  await confirm(page, 2, "Report");
  await expect(page.getByText(/account or award changed/)).toBeVisible();
  await expect(tile).toContainText("×2");
  await tile.click();
  await expect(page.getByText(/Latest report/)).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "Users" }).click();
  await expect(filter).toContainText("Bug Hunter");
  await expect(page.getByText(en["special.hint.bugHunter"])).toBeVisible();
  await expect(page.getByText("2 / 2")).toBeVisible();
  await expect(page.getByRole("link", { name: /student@example.org/ }).getByText("2", { exact: true })).toBeVisible();
  await filter.click();
  await expect(bug).toHaveAttribute("aria-current", "true");
  await bug.click();
  await expect(page.getByText("2 / 2")).toBeVisible();
  await filter.click();
  await picker.getByRole("button", { name: "All users" }).click();
  await expect(page.getByRole("searchbox")).toBeVisible();
  await expect(page.getByText(en["special.hint.bugHunter"])).toHaveCount(0);
});

test("long translated confirmation labels fit the sheet at 320px", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.route("**/api/admin/badges", route => route.fulfill({ json: { grants: [] } }));
  await openDirectory(page, "fr");
  await page.getByRole("link", { name: /student@example.org/ }).click();
  await page.getByRole("button", { name: "Ajouter un badge" }).click();
  const dialog = page.getByRole("dialog");
  const beta = dialog.getByRole("button", { name: "Bêta-testeur" });
  const hint = "Aidez à tester la version bêta d’Unmumble.";
  await expect(beta).toHaveAttribute("title", hint);
  await expect(beta.getByText(hint)).toBeVisible();
  expect(await dialog.locator(".ui-sheet__body").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(await dialog.locator("button[data-badge]").evaluateAll(tiles =>
    tiles.every(tile => tile.scrollWidth <= tile.clientWidth && tile.scrollHeight <= tile.clientHeight))).toBe(true);
  await beta.click();
  await expect(dialog.getByText(hint)).toBeVisible();
  const button = dialog.getByRole("button", { name: "Confirmer la modification" });
  await expect(button).toBeVisible();
  expect(await button.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(await dialog.locator(".ui-sheet__body").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
});
