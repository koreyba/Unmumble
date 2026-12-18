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

test("adding another translation creates a distinct guest card and matches variants across queues", async ({ page }) => {
  await stubCatalog(page);
  await page.route("**/api/session", route => route.fulfill({ json: { user: null } }));
  await page.addInitScript(() => {
    const key = "unmumble-guest-library-v1";
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({
      customPhrases: [{
        id: "original", text: "run", status: "learning_now", translation: "управлять, руководить",
        context: "They run a café.", updatedAt: "2025-01-01T00:00:00Z",
      }],
    }));
  });
  await page.goto("/practice");
  const words = page.locator(".phrase-row__text");
  await expect(words).toHaveText("run");
  const search = page.getByRole("searchbox");
  const editor = page.getByRole("dialog", { name: "Add another translation" });
  const translation = editor.getByLabel("Translation", { exact: true });
  await search.fill("run");
  await search.press("Enter");
  await expect(translation).toBeFocused();
  await expect(editor.getByRole("button", { name: "Save" })).toBeDisabled();
  await translation.fill("бегать");
  await translation.press("Enter");
  await expect(page.getByRole("tab", { selected: true })).toContainText("To Learn");
  await expect(page.locator(".phrase-row__ipa")).toHaveText("бегать");
  await page.reload();
  await expect(page.locator(".phrase-row__ipa")).toHaveText("бегать");
  await words.click();
  const edit = page.getByRole("dialog", { name: "Edit phrase" });
  await edit.getByLabel("Translation", { exact: true }).fill("руководить, управлять");
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(edit.getByRole("alert")).toBeVisible();
  await page.keyboard.press("Escape");
  await search.fill("RUN");
  await page.getByRole("button", { name: "Add phrase", exact: true }).click();
  await translation.fill("управлять");
  await translation.press("Enter");
  await expect(page.getByRole("tab", { selected: true })).toContainText("Learning Now");
  await expect(page.locator(".phrase-row__ipa")).toHaveText("управлять, руководить");
  await expect(page.locator(".phrase-row__context")).toContainText("They run a café.");
  await expect(page.locator('[data-practice-id="original"]')).toBeVisible();
});

test("the first translation fills the blank guest card without renaming it", async ({ page }) => {
  await stubCatalog(page);
  await page.route("**/api/session", route => route.fulfill({ json: { user: null } }));
  await page.addInitScript(() => {
    localStorage.setItem("unmumble-guest-library-v1", JSON.stringify({
      customPhrases: [
        { id: "translated", text: "run", status: "learning_now", translation: "бегать" },
        { id: "blank", text: "Run", status: "learnt", context: "They run a café." },
      ],
    }));
  });
  await page.goto("/practice");
  await expect(page.locator('[data-practice-id="translated"]')).toBeVisible();
  const search = page.getByRole("searchbox");
  await search.fill("run");
  await search.press("Enter");
  const input = page.getByRole("dialog").getByLabel("Translation", { exact: true });
  await input.fill("управлять");
  await input.press("Enter");
  const card = page.locator('[data-practice-id="blank"]');
  await expect(card).toContainText("управлять");
  await expect(card).toContainText("They run a café.");
  await expect(card.locator(".phrase-row__text")).toHaveText("Run");
});

test("activating a catalog suggestion cannot duplicate a renamed guest card", async ({ page }) => {
  await stubCatalog(page);
  await page.route("**/api/session", route => route.fulfill({ json: { user: null } }));
  await page.addInitScript(() => {
    localStorage.setItem("unmumble-guest-library-v1", JSON.stringify({
      customPhrases: [{ id: "original", text: "TELL HIM", status: "learnt", translation: "" }],
    }));
  });
  await page.goto("/library");
  await page.locator(".phrase-row--catalog").first().getByRole("button", { name: "Add to Learn" }).click();
  await expect(page.getByText("This phrase is already in your library.")).toBeVisible();
  await expect(page.locator(".phrase-row__added")).toHaveCount(0);
});

test("another account translation sends a new phrase and preserves the existing card on retry", async ({ page }) => {
  const user = { id: "learner" };
  const existing = {
    id: "first", text: "run", status: "to_learn", sourceType: "custom", translation: "бегать",
    pattern: "run", ipa: "", context: "I run daily.", analysis: null, updated_at: "2025-01-01T00:00:00Z",
  };
  const saves: unknown[] = [];
  await page.route("**/api/session", route => route.fulfill({ json: { user } }));
  await page.route("**/api/phrases", route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { user, phrases: [existing] } });
    const data = route.request().postDataJSON();
    saves.push({ method: route.request().method(), ...data });
    if (saves.length === 1) return route.fulfill({ status: 500, json: {} });
    return route.fulfill({ json: {
      id: "second", created: true, status: "to_learn", translation: data.translation,
      updated_at: "2026-01-01T00:00:00Z",
    } });
  });
  await page.goto("/practice");
  await page.getByRole("tab", { name: /To Learn/ }).click();
  await expect(page.locator('[data-practice-id="first"]')).toBeVisible();
  const search = page.getByRole("searchbox");
  await search.fill("run");
  await search.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Add another translation" });
  const input = dialog.getByLabel("Translation", { exact: true });
  await input.fill("  управлять,   руководить  ");
  const save = dialog.getByRole("button", { name: "Save" });
  await save.click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(input).toHaveValue("  управлять,   руководить  ");
  await save.click();
  await expect(dialog).toBeHidden();
  const expected = { method: "POST", text: "run", translation: "управлять, руководить" };
  expect(saves).toEqual([expected, expected]);
  await expect(page.locator('[data-practice-id="first"]')).toContainText("I run daily.");
  await expect(page.locator('[data-practice-id="second"]')).toContainText("управлять, руководить");
  await expect(page.locator(".phrase-row__text")).toHaveText(["run", "run"]);
});

test("an existing translation saved elsewhere is brought into the current Practice session", async ({ page }) => {
  const user = { id: "learner" };
  const initial = {
    id: "first", text: "run", status: "to_learn", sourceType: "custom", translation: "бегать",
    pattern: "run", ipa: "", context: "I run daily.", analysis: null, updated_at: "2025-01-01T00:00:00Z",
  };
  const saved = {
    ...initial, id: "other", translation: "управлять, руководить",
    context: "They run a café.", status: "learnt",
  };
  const phrases = [initial];
  await page.route("**/api/session", route => route.fulfill({ json: { user } }));
  await page.route("**/api/phrases", route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { user, phrases } });
    phrases.push(saved);
    return route.fulfill({ json: { ...saved, created: false } });
  });
  await page.goto("/practice");
  await page.getByRole("tab", { name: /To Learn/ }).click();
  await expect(page.locator('[data-practice-id="first"]')).toBeVisible();
  const search = page.getByRole("searchbox");
  await search.fill("run");
  await search.press("Enter");
  const input = page.getByRole("dialog").getByLabel("Translation", { exact: true });
  await input.fill("управлять");
  await input.press("Enter");
  await expect(page.getByRole("tab", { selected: true })).toContainText("Learned");
  await expect(page.locator('[data-practice-id="other"]')).toContainText("They run a café.");
  await page.getByRole("tab", { name: /To Learn/ }).click();
  await expect(page.locator('[data-practice-id="first"]')).toContainText("I run daily.");
});
