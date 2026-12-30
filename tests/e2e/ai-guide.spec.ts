import { expect, test } from "@playwright/test";
import { exampleFeatures, vocabularyFeatures } from "../../app/ai/features";

test("the homepage offers MCP beside the library and explains the benefit before Why it works", async ({ page }) => {
  await page.goto("/");
  const actions = page.locator(".home-actions");
  const mcp = actions.getByRole("link", { name: "Connect MCP" });
  await expect(mcp).toBeInViewport();
  await expect(mcp).toHaveAttribute("href", "/ai");
  const promo = page.locator(".home-extension + .home-assistant");
  await expect(promo).toContainText("Learn with your AI assistant");
  await expect(page.locator(".home-assistant + .landing-problem")).toContainText("Why it works");
  await expect(page.locator('footer a[href="/ai"]')).toBeVisible();
  await mcp.click();
  await expect(page).toHaveURL("/ai");
  await page.goBack();
  await promo.getByRole("link", { name: "Connect your AI" }).click();
  await expect(page).toHaveURL("/ai");
});

test("guests can get the setup message, explore features and copy the advertised MCP address", async ({ page, context, request }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await page.getByRole("link", { name: "Connect your AI assistant (MCP)" }).click();
  await expect(page).toHaveURL("/ai");
  await expect(page.locator(".guide-samples li")).toHaveCount(3);
  const features = page.locator(".guide-features");
  const url = page.locator(".guide-url");
  await expect(features).toBeHidden();
  await expect(url).toBeHidden();

  const metadata = await request.get("/.well-known/oauth-protected-resource/mcp");
  expect(metadata.ok()).toBe(true);
  const { resource } = await metadata.json();
  const address = "https://unmumble.online" + new URL(resource).pathname;
  const prompt = await page.locator(".guide-prompt > span").first().innerText();
  expect(prompt).toContain(address);
  expect(prompt).toContain("OAuth");
  await page.getByRole("button", { name: "Copy message" }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(prompt);

  await page.getByText("All features", { exact: true }).click();
  await expect(features.getByRole("listitem")).toHaveCount(Object.keys({ ...vocabularyFeatures, ...exampleFeatures }).length);
  await expect(features).not.toContainText("connect.");
  await page.getByText("Connect manually", { exact: true }).click();
  await expect(url).toContainText(address);
  await page.getByRole("button", { name: "Copy URL" }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(address);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("Settings links to the guide and the message can be selected without clipboard access", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { value: undefined }));
  await page.goto("/settings");
  await page.getByRole("link", { name: "Connect your AI assistant (MCP)" }).click();
  await expect(page).toHaveURL("/ai");
  await page.getByRole("button", { name: "Copy message" }).click();
  await expect(page.getByText("Select the text and copy it manually.")).toBeVisible();
  expect(await page.evaluate(() => getSelection()?.toString())).toContain("https://unmumble.online/mcp");
});
