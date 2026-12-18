import { expect, test } from "@playwright/test";
import { stubCatalog } from "./helpers/catalog";

test("edit a saved phrase in place, cancel, and edit a catalog translation via Options", async ({ page, isMobile }) => {
  await stubCatalog(page);
  await page.route("**/api/session", route => route.fulfill({ json: { user: null } }));
  await page.goto("/practice");
  await page.getByRole("link", { name: "Browse Library" }).waitFor();
  const search = page.getByRole("searchbox");
  const words = page.locator(".phrase-row__text");
  for (const phrase of ["sleep lik a log", "tell him"]) {
    await search.fill(phrase);
    await search.press("Enter");
    await expect(words.first()).toHaveText(phrase);
  }
  const editor = page.getByRole("dialog", { name: "Edit phrase" });
  const text = editor.getByLabel("Phrase", { exact: true });
  const translation = editor.getByLabel("Translation", { exact: true });
  const save = editor.getByRole("button", { name: "Save" });
  if (isMobile) await words.last().tap();
  else await words.last().click();
  await expect(text).toBeFocused();
  await expect(save).toBeDisabled();
  await text.fill("  ");
  await expect(save).toBeDisabled();
  await text.fill("TELL HIM");
  await save.click();
  await expect(editor.getByRole("alert")).toBeVisible();
  await text.fill(" sleep like  a log ");
  await translation.fill("спать как сурок");
  await translation.press("Enter");
  await expect(editor).toBeHidden();
  await expect(words).toHaveText(["tell him", "sleep like a log"]);
  await words.last().click();
  await expect(translation).toHaveValue("спать как сурок");
  await text.fill("discard me");
  await page.keyboard.press("Escape");
  await expect(words.last()).toHaveText("sleep like a log");

  await page.getByRole("button", { name: "Options" }).first().click();
  await page.getByRole("button", { name: "Edit phrase" }).click();
  await translation.fill("скажи ему");
  await save.click();
  await expect(editor).toBeHidden();
  await page.reload();
  await expect(words).toHaveText(["tell him", "sleep like a log"]);
  await expect(page.locator(".phrase-row__ipa")).toHaveText(["скажи ему", "спать как сурок"]);
  await words.first().click();
  await text.fill("tell her");
  await expect(editor.getByText(/original stays in the Library/)).toBeVisible();
  await translation.fill("скажи ей");
  await save.click();
  await expect(words).toHaveText(["tell her", "sleep like a log"]);
  await page.reload();
  await expect(words).toHaveText(["tell her", "sleep like a log"]);
  await expect(page.locator(".phrase-row__ipa").first()).toHaveText("скажи ей");
  await words.last().click();
  await translation.clear();
  await expect(save).toBeEnabled();
  await save.click();
  await expect(editor).toBeHidden();
  await page.reload();
  await words.last().click();
  await expect(translation).toHaveValue("");
  await expect(text).toHaveValue("sleep like a log");
});

test("a failed account edit keeps the draft for retry and stays in the same queue", async ({ page }) => {
  const user = { id: "learner", email: "practice@example.com", name: "Learner" };
  const phrase = {
    id: "old", text: "tommorow", status: "learnt", sourceType: "custom",
    translation: "завтра", pattern: "", ipa: "", context: "See you tomorrow.", analysis: null,
  };
  const saves: unknown[] = [];
  await page.route("**/api/session", route => route.fulfill({ json: { user } }));
  await page.route("**/api/phrases", route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { user, phrases: [phrase] } });
    const data = route.request().postDataJSON();
    saves.push({ method: route.request().method(), ...data });
    if (saves.length === 1) return route.fulfill({ status: 500, json: {} });
    phrase.text = data.text;
    phrase.translation = data.translation;
    if (!data.translation) phrase.context = "";
    return route.fulfill({ json: phrase });
  });
  await page.goto("/practice");
  await page.getByRole("tab", { name: /Learned/ }).click();
  const word = page.locator(".phrase-row__text");
  await word.click();
  const editor = page.getByRole("dialog");
  const text = editor.getByLabel("Phrase", { exact: true });
  await text.fill("tomorrow");
  const save = editor.getByRole("button", { name: "Save" });
  await save.click();
  await expect(editor.getByRole("alert")).toBeVisible();
  await expect(text).toHaveValue("tomorrow");
  await expect(word).toHaveText("tommorow");
  await save.click();
  await expect(editor).toBeHidden();
  await expect(word).toHaveText("tomorrow");
  await expect(page.getByRole("tab", { selected: true })).toContainText("Learned");
  const expected = {
    method: "PUT", id: "old", text: "tomorrow", translation: "завтра",
    previous: { text: "tommorow", translation: "завтра" },
  };
  expect(saves).toEqual([expected, expected]);
  await expect(page.getByText("See you tomorrow.", { exact: true })).toHaveCount(1);
  await word.click();
  await editor.getByLabel("Translation", { exact: true }).clear();
  await save.click();
  await expect(editor).toBeHidden();
  expect(saves[2]).toMatchObject({ translation: "", previous: { text: "tomorrow", translation: "завтра" } });
  await expect(page.getByText("See you tomorrow.", { exact: true })).toHaveCount(0);
  await page.reload();
  await word.click();
  await expect(editor.getByLabel("Translation", { exact: true })).toHaveValue("");
});
