import { expect, test } from "@playwright/test";

test.use({ javaScriptEnabled: false, viewport: { width: 320, height: 640 } });

test("the public terms and privacy pages expose Android disclosures and deletion without JavaScript", async ({ page }) => {
  await page.goto("/terms");
  await expect(page.getByRole("heading", { name: "Unmumble Terms of Use" })).toBeVisible();
  await expect(page.getByRole("link", { name: "YouTube Terms of Service" })).toHaveAttribute(
    "href", "https://www.youtube.com/t/terms",
  );

  const links = page.getByRole("navigation", { name: "Policies and account" });
  await expect(links.getByRole("link", { name: "Delete account" })).toHaveAttribute("href", "/delete-account");
  await links.getByRole("link", { name: "Privacy policy" }).click();
  await expect(page).toHaveURL("/privacy");
  await expect(page.getByRole("heading", { name: "Unmumble Privacy Policy" })).toBeVisible();

  const policy = page.getByRole("main");
  for (const text of ["Android", "DeepL", "OpenRouter", "YouTube API Services", "Cloudflare", "Chrome extension"]) {
    await expect(policy).toContainText(text);
  }
  await expect(policy.locator("#contact + p a")).toHaveAttribute("href", "mailto:koreybadenis@gmail.com");
  await expect(links.getByRole("link", { name: "Terms of use" })).toHaveAttribute("href", "/terms");
  await expect(links.getByRole("link", { name: "Delete account" })).toHaveAttribute("href", "/delete-account");
  await policy.getByRole("link", { name: "Chrome extension", exact: true }).click();
  await expect(page.locator("#chrome-extension")).toBeInViewport();
  await expect(policy).toContainText("Translate with Unmumble");
  await expect(policy).toContainText("Save and Undo");
});
