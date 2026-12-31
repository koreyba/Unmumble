import { expect, test } from "@playwright/test";
import { stubAccount } from "./helpers/account";
import { defaultNewItem, makeReviewBoard } from "./helpers/review";

test("the entire workspace closes when a shared preset belongs to a stale session", async ({ page }) => {
  await stubAccount(page, { phrases: [{ id: "p-new", text: defaultNewItem.text, status: "learning_now" }] });
  await page.route("**/api/practice-memory**", route => route.fulfill({ json: makeReviewBoard({
    unpracticed: [{ ...defaultNewItem, sourceType: "preset" }],
  }) }));
  let account = "";
  await page.route("**/api/phrases", route => {
    if (route.request().method() === "GET") return route.fallback();
    account = route.request().headers()["x-practice-account"];
    return route.fulfill({ status: 409, json: { code: "review_account_changed" } });
  });
  await page.goto("/practice?tab=review");
  await page.getByRole("button", { name: /Add to learned:/ }).click();
  await expect(page.getByText(/Your account changed/)).toBeVisible();
  expect(account).toBe("learner");
  await expect(page.getByRole("tab")).toHaveCount(0);
  await expect(page.getByRole("searchbox")).toHaveCount(0);
});

test("adding a phrase sends the original account and cannot keep editing after a switch", async ({ page }) => {
  await stubAccount(page);
  const owners: string[] = [];
  await page.route("**/api/phrases", route => {
    owners.push(route.request().headers()["x-practice-account"]);
    if (route.request().method() === "GET") return route.fallback();
    return route.fulfill({ status: 409, json: { code: "review_account_changed" } });
  });
  await page.goto("/practice");
  await page.getByRole("link", { name: "Browse Library" }).waitFor();
  await page.getByRole("searchbox").fill("my new phrase");
  await page.getByRole("searchbox").press("Enter");
  await expect(page.getByRole("alert")).toContainText(/Your account changed/);
  expect(owners).toEqual(["learner", "learner"]);
  await expect(page.getByRole("searchbox")).toHaveCount(0);
});

test("a 401 from Review closes the signed-in workspace even on a list tab", async ({ page }) => {
  await stubAccount(page, { phrases: [{ id: "p", text: "private phrase", status: "learning_now" }] });
  await page.route("**/api/practice-memory**", route => route.fulfill({ status: 401, json: { error: "unauthorized" } }));
  await page.goto("/practice");
  await expect(page.getByRole("alert")).toContainText(/Your account changed/);
  await expect(page.getByRole("searchbox")).toHaveCount(0);
  await expect(page.getByText("private phrase", { exact: true })).toHaveCount(0);
});
