import { expect, test } from "@playwright/test";

const storeUrl = "https://chromewebstore.google.com/detail/bmchgagajcocljcdiebhffambdbcalnj";

test("homepage promotes the Chrome extension above MCP and adapts hero CTA by viewport", async ({ page, isMobile }) => {
  await page.goto("/");
  const heroLink = page.locator(".home-actions .home-extension-cta");
  await expect(heroLink).toHaveAttribute("href", "/extension");
  await expect(heroLink).toBeVisible({ visible: !isMobile });

  const extensionPromo = page.locator(".landing-sound-card + .home-extension");
  await expect(extensionPromo).toContainText("Translate subtitles as you watch");
  await expect(page.locator(".home-extension + .home-assistant")).toContainText("Learn with your AI assistant");
  await expect(page.locator('footer a[href="/extension"]')).toBeVisible();

  if (isMobile) {
    await extensionPromo.getByRole("link", { name: "Get the extension" }).click();
  } else {
    await heroLink.click();
  }
  await expect(page).toHaveURL("/extension");
});

test("guests can explore the extension page, try the subtitle demo, load the video on click, and jump to the store", async ({ page }) => {
  await page.goto("/extension");
  const install = page.getByRole("link", { name: "Install from Chrome Web Store" });
  await expect(install).toHaveAttribute("href", storeUrl);
  await expect(install).toHaveAttribute("target", "_blank");

  const popover = page.getByRole("region", { name: "Sample translation popover" });
  await expect(popover).toContainText("casual form of going to");
  await page.locator(".ext-token", { hasText: "grab" }).click();
  await expect(popover).toContainText("get quickly");

  await page.getByRole("button", { name: "Save to Unmumble" }).click();
  await expect(page.getByRole("button", { name: "In vocabulary" })).toBeVisible();

  await page.getByRole("button", { name: "Next sample line" }).click();
  await expect(popover).toContainText("hear or understand");

  await page.getByRole("button", { name: /Hide subtitles/ }).click();
  await expect(page.locator(".ext-caption-hidden")).toBeVisible();
  await page.getByRole("button", { name: /Show subtitles/ }).click();
  await expect(page.locator(".ext-caption-box")).toBeVisible();

  // The external YouTube iframe is only mounted after an explicit click.
  await expect(page.locator("iframe")).toHaveCount(0);
  await page.getByRole("button", { name: "20s video" }).click();
  await expect(page.locator("iframe")).toHaveAttribute("src", /youtube-nocookie\.com\/embed\/l-W9A1NGTJo/);
  await page.getByRole("button", { name: "Back to interactive preview" }).click();
  await expect(page.locator("iframe")).toHaveCount(0);

  await page.getByText("All extension features", { exact: true }).click();
  await expect(page.locator(".ext-features li")).toHaveCount(8);
  await page.getByText("Privacy summary", { exact: true }).click();
  await expect(page.locator('.ext-privacy a[href="/privacy"]')).toBeVisible();

  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("Settings links to the Chrome extension guide", async ({ page }) => {
  await page.goto("/settings");
  await page.getByRole("link", { name: "Chrome extension" }).click();
  await expect(page).toHaveURL("/extension");
});
