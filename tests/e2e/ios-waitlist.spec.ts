import { expect, test } from "@playwright/test";

test("guests can join the iOS waitlist from home and retry a failed submission", async ({ page }) => {
  const submissions: unknown[] = [];
  await page.route("**/api/ios-waitlist", async route => {
    const request = route.request();
    expect(request.method()).toBe("POST");
    submissions.push(request.postDataJSON());
    await route.fulfill({ status: submissions.length === 1 ? 503 : 204 });
  });
  await page.goto("/");
  const open = page.getByRole("button", { name: /Unmumble for iOS Join the waitlist/ });
  await open.click();
  const dialog = page.getByRole("dialog", { name: "Unmumble for iOS" });
  await expect(dialog.getByRole("link", { name: "Privacy policy" })).toHaveAttribute("href", "/privacy#ios-waitlist");
  const email = dialog.getByLabel("Email address");
  const submit = dialog.getByRole("button", { name: "Notify me" });
  await email.fill("invalid");
  await submit.click();
  expect(submissions).toHaveLength(0);
  await email.fill("learner@example.org");
  await submit.click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(email).toHaveValue("learner@example.org");
  await submit.click();
  await expect(page.getByRole("status").filter({ hasText: "You’re on the list" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Close" })).toBeFocused();
  expect(submissions).toEqual([{ email: "learner@example.org" }, { email: "learner@example.org" }]);
  await page.keyboard.press("Escape");
  await expect(open).toBeFocused();
  await open.click();
  await expect(email).toHaveValue("");
});
