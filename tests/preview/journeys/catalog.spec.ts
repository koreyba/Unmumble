import { expect, type Page } from "@playwright/test";
import { readCard } from "../../../lib/agent-tools/cards";
import { test, write } from "./fixture";

const preset = "a01";
const text = "tell him";

async function fromLibrary(page: Page) {
  await page.goto("/library");
  const card = page.locator(".phrase-row--catalog").filter({ has: page.getByText(text, { exact: true }) });
  await write(page, "PATCH", "/api/phrases", () => card.getByRole("button", { name: "Add to Learn" }).click());
}

async function editTranslation(page: Page, translation: string) {
  await page.locator(".phrase-row__text").click();
  const dialog = page.getByRole("dialog", { name: "Edit phrase" });
  await dialog.getByLabel("Translation", { exact: true }).fill(translation);
  await write(page, "PUT", "/api/phrases", () => dialog.getByRole("button", { name: "Save" }).click());
  await expect(dialog).toBeHidden();
}

async function phraseAction(page: Page, action: string, method: "PATCH" | "DELETE") {
  await page.getByRole("button", { name: "Options" }).click();
  await write(page, method, "/api/phrases", () => page.getByRole("dialog").getByRole("button", { name: action }).click());
}

async function practice(page: Page, id: string) {
  const response = await page.request.get("/api/phrases", { params: { id } });
  expect(response.ok()).toBe(true);
  return (await response.json()).phrases[0];
}

test("a cleared catalog meaning survives removal and re-add without affecting another card or learner", async ({ app, page }) => {
  const { db } = app;
  const { user } = await (await page.request.get("/api/session")).json();
  await db.batch([
    db.prepare("INSERT INTO users (id, created_at, updated_at) VALUES ('peer', 0, 0)"),
    db.prepare(`INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
      VALUES ('peer', ?, 'learning_now', 0, 0)`).bind(preset),
    db.prepare(`INSERT INTO phrase_meanings
      (id, user_id, phrase_id, translation, normalized_translation, context, created_at, updated_at)
      VALUES ('peer-meaning', 'peer', ?, 'другой перевод', 'другой перевод', '', 0, 0)`).bind(preset),
  ]);
  // Use the shared get_phrase projection on the same D1 instance as the browser.
  const peer = await readCard(db, "peer", preset);
  expect(peer?.translation).toBe("другой перевод");

  await fromLibrary(page);
  await page.goto("/practice");
  await page.getByRole("tab", { name: /To Learn/ }).click();
  await editTranslation(page, "скажи ему");
  await phraseAction(page, "Move to Learning Now", "PATCH");

  const search = page.getByRole("searchbox");
  await search.fill(text);
  await search.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Add another translation" });
  await dialog.getByLabel("Translation", { exact: true }).fill("расскажи ему");
  const other = await write(page, "POST", "/api/phrases", () =>
    dialog.getByRole("button", { name: "Save" }).click());
  expect(other.id).not.toBe(preset);
  expect((await practice(page, other.id)).translation).toBe("расскажи ему");

  const checkSelected = async (translation: string) => {
    expect(await practice(page, preset)).toMatchObject({ id: preset, translation, status: "learning_now" });
    const board = await (await page.request.get("/api/practice-memory")).json();
    expect(board.unpracticed).toMatchObject([{ phraseId: preset, text, translation }]);
    expect(await readCard(db, user.id, preset)).toMatchObject({
      phraseId: preset, text, translation, activeMeaningId: translation ? expect.any(String) : null,
    });
  };
  await checkSelected("скажи ему");
  await page.getByRole("tab", { name: /Learning Now/ }).click();
  await editTranslation(page, "");
  await page.reload();
  await expect(page.locator(".phrase-row__text")).toHaveText(text);
  await checkSelected("");

  await phraseAction(page, "Remove from Practice", "DELETE");
  expect((await practice(page, preset)).status).toBe("pick");
  expect(await readCard(db, user.id, preset)).toBeNull();
  await fromLibrary(page);
  expect(await practice(page, preset)).toMatchObject({ status: "to_learn", translation: "" });
  expect(await readCard(db, user.id, preset)).toMatchObject({ activeMeaningId: null, translation: "" });
  expect((await practice(page, other.id)).translation).toBe("расскажи ему");
  expect(await readCard(db, "peer", preset)).toEqual(peer);
});
