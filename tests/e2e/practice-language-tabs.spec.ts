import { expect, test, type Page } from "@playwright/test";
import { stubAccount } from "./helpers/account";
import { tourResults } from "./helpers/tour";

const course = (page: Page) => page.locator(".course-switch [role=combobox]");

async function changeCourse(page: Page, code: "en" | "de", tab: string) {
  await course(page).click();
  await page.getByRole("option", { name: code === "en" ? "English EN" : "Deutsch DE" }).click();
  await expect(course(page)).toHaveAttribute("value", code);
  await expect(page).toHaveURL("/practice?tab=" + tab);
  await expect(page.getByRole("tab", { selected: true })).toHaveAttribute("data-tour", "tab-" + tab);
}

test("an empty Review survives a course switch without consuming the pending Practice tour", async ({ page }) => {
  await stubAccount(page, { catalog: [] });
  const results = await tourResults(page, "practice");
  await page.goto("/practice?tab=review");
  await expect(page.locator(".repeat-board")).toContainText("Nothing to review yet");
  await page.getByRole("tab", { name: /^Learned/ }).click();
  await expect(page).toHaveURL("/practice?tab=learnt");
  await changeCourse(page, "de", "learnt");
  await page.getByRole("tab", { name: /^Review/ }).click();
  await changeCourse(page, "en", "review");
  await expect(page.locator(".repeat-board")).toContainText("Nothing to review yet");

  // A normal visit can still start onboarding and restore the learner's own English preference.
  await page.goto("/practice");
  await expect(page.locator(".practice-tour")).toBeVisible();
  await expect(course(page)).toHaveCount(0);
  await page.getByRole("link", { name: "Not now" }).click();
  await expect(page.getByRole("tab", { selected: true })).toHaveAttribute("data-practice-tab", "learnt");
  expect(results).toEqual([]);
});

test("guest Practice keeps the visible sample across courses and respects ordinary visits", async ({ page }) => {
  await page.route("**/api/session", route => route.fulfill({ json: { studyLanguages: ["en", "de"], user: null } }));
  await page.goto("/practice");
  const sample = page.locator(".guest-preview");
  await expect(sample).toHaveAttribute("data-preview", "learning_now");
  await page.getByRole("tab", { name: /^To Learn/ }).click();
  await expect(page).toHaveURL("/practice");
  await changeCourse(page, "de", "to_learn");
  await expect(sample).toHaveAttribute("data-preview", "to_learn");
  const signIn = page.getByRole("link", { name: "Sign in with Google" });
  await expect(signIn).toHaveCount(2);
  for (const link of await signIn.all()) {
    await expect(link).toHaveAttribute("href", "/sign-in?returnTo=%2Fpractice%3Ftab%3Dto_learn&study=de");
  }
  await page.getByRole("tab", { name: /^Learning Now/ }).click();
  await changeCourse(page, "en", "learning_now");
  await expect(sample).toHaveAttribute("data-preview", "learning_now");
  await page.goto("/practice");
  await expect(sample).toHaveAttribute("data-preview", "to_learn");
});
