import { expect, test } from "@playwright/test";

test("the built homepage accepts guest signups through the local Worker", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Join the waitlist/ }).click();
  const dialog = page.getByRole("dialog", { name: "Unmumble for iOS" });
  await dialog.getByLabel("Email address").fill("ios-preview@example.org");
  await dialog.getByRole("button", { name: "Notify me" }).click();
  await expect(dialog.getByRole("status")).toContainText("You’re on the list");
  await page.goto("/privacy#ios-waitlist");
  await expect(page.locator("#ios-waitlist")).toContainText("one email");
});
