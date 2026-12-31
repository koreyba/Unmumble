import { expect } from "@playwright/test";
import { swipe } from "../../e2e/helpers/swipe";
import { test, write } from "./fixture";

test("a translation saved in a second tab during Undo survives the pending swipe", async ({ app, page }) => {
  const text = "make the most of it";
  const headers = { origin: app.origin };
  const create = await page.request.post("/api/phrases", { headers, data: { text, translation: "original" } });
  expect(create.ok()).toBe(true);
  const { id } = await create.json();
  const move = await page.request.patch("/api/phrases", { headers, data: { id, status: "learnt" } });
  expect(move.ok()).toBe(true);

  const other = await page.context().newPage();
  for (const tab of [page, other]) {
    await tab.goto("/practice");
    await tab.getByRole("tab", { name: /Learned/ }).click();
    await expect(tab.locator(".phrase-row__text")).toHaveText(text);
  }
  await other.locator(".phrase-row__text").click();
  const dialog = other.getByRole("dialog", { name: "Edit phrase" });
  await dialog.getByLabel("Translation", { exact: true }).fill("latest edit");

  await page.bringToFront();
  const removal = page.waitForResponse(r => r.request().method() === "DELETE" && r.url().includes("/api/phrases?"));
  await swipe(page, false, 140, "Delete");
  await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
  await write(other, "PUT", "/api/phrases", () => dialog.getByRole("button", { name: "Save" }).click());
  expect((await removal).status()).toBe(409);
  await expect(page.locator(".phrase-row__ipa")).toHaveText("latest edit");
  await page.reload();
  await expect(page.locator(".phrase-row__ipa")).toHaveText("latest edit");
});
