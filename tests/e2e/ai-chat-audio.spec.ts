import { expect, test, type Locator, type Page } from "@playwright/test";
import en from "../../locales/en.json" with { type: "json" };
import ru from "../../locales/ru.json" with { type: "json" };
import de from "../../locales/de.json" with { type: "json" };
import { stubAccount } from "./helpers/account";
import { chatDetail, chatMessage, mockAuthenticatedChat } from "./helpers/chat";
import { setupSpeech, mockSpeechRuntime, clipCount, passagePlayer, checkPassagePlayback, expectIdlePlayer, expectNoPlaybackActions } from "./helpers/chat-audio";

test.use({ serviceWorkers: "block" });
const url = "/chat?chat=chat-1&view=focus";
const text = "A quick fox saw a brave bird cross a narrow bridge before sunrise.";
const words = ["quick", "fox", "saw", "brave", "bird", "cross", "narrow", "bridge", "before", "sunrise"];
const preference = { voice: "bf_emma", speed: 0.9 };
const message = chatMessage({
  id: "passage-1", sequence: 1, status: "complete", role: "assistant", clientMessageId: "prompt-1",
  content: "Listen first.\n```unmumble-v1\n" + JSON.stringify({ audio: { ...preference, text, words } }) + "\n```",
});

const attachment = (sequence: number, audio: object, extra: object = {}) => ({
  ...message, sequence, id: "choice-" + sequence, clientMessageId: "turn-" + sequence,
  content: "```unmumble-v1\n" + JSON.stringify({ audio, ...extra }) + "\n```",
});

function setup(page: Page, messages = [message]) {
  return setupSpeech(page, messages);
}

async function playAppearance(control: Locator) {
  await expect(control).toBeVisible();
  return control.evaluate(el => {
    const css = getComputedStyle(el);
    const icon = el.querySelector("svg")!;
    return {
      width: css.width, height: css.height, radius: css.borderRadius, color: css.color,
      background: css.backgroundColor, image: css.backgroundImage,
      iconWidth: getComputedStyle(icon).width, iconHeight: getComputedStyle(icon).height,
      glyph: icon.querySelector("path")?.getAttribute("d"), text: el.textContent?.trim(),
    };
  });
}

test("both previews use the Library Play control in chat, comparison and settings", async ({ page, isMobile }) => {
  await stubAccount(page);
  await page.goto("/library?view=focus");
  const play = await playAppearance(page.locator(".phrase-row__play").first());
  expect(play).toMatchObject({ width: "44px", height: "44px", iconWidth: "21px", text: "" });
  await setup(page, [message, attachment(2, { samples: ["bf_emma", "bm_george"], speed: 1 })]);
  async function check(voice: string) {
    const name = "Voice sample · " + voice;
    const sample = page.getByRole("button", { name, exact: true });
    expect(await playAppearance(sample)).toEqual(play);
    await expect(sample).toHaveAttribute("title", name);
  }
  for (const voice of ["Heart", "Michael", "Emma", "George"]) await check(voice);
  if (isMobile) await page.setViewportSize({ width: 320, height: 900 });
  const picker = page.getByRole("region", { name: en["speech.voices"] });
  const positions = await picker.locator(".speech-sample").evaluateAll(rows => rows.map(row => {
    const left = (selector: string) => {
      const range = document.createRange();
      range.selectNodeContents(row.querySelector(selector)!);
      return range.getBoundingClientRect().x;
    };
    return { name: left(".speech-voice b"), action: left(".ui-button--ghost") };
  }));
  expect(positions).toHaveLength(2);
  for (const { name, action } of positions) {
    expect(Math.abs(action - (isMobile ? name : positions[0].action))).toBeLessThanOrEqual(1);
  }
  await page.goto("/settings");
  await check("Heart");
});

async function checkPassageLayout(page: Page, compact: boolean, main?: string, labels = en) {
  const installing = main === labels["speech.downloadCreate"] || main === labels["speech.resume"];
  const card = page.getByRole("region", { name: installing ? labels["speech.modelTitle"] : labels["exercise.audio"], exact: true });
  const button = (name: string) => card.getByRole("button", { name, exact: true });
  const action = main ? button(main) : passagePlayer(card).group;
  await expect(action).toBeVisible();
  await expect(button(labels["speech.save"])).toBeHidden();
  await expect(button("Save voice and pace")).toBeHidden();
  await expectNoPlaybackActions(card);
  const bounds = await card.evaluate(el => {
    const css = getComputedStyle(el);
    return {
      available: el.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight),
      overflow: [el, ...el.querySelectorAll("button")].filter(node => node.scrollWidth > node.clientWidth + 1)
        .map(node => node.textContent),
    };
  });
  expect(bounds.overflow).toEqual([]);
  const primary = (await action.boundingBox())!;
  if (compact) {
    expect(Math.abs(primary.width - bounds.available), "full-width action").toBeLessThanOrEqual(1);
  }
  if (installing) {
    await expect(card.locator("summary")).toHaveCount(0);
    await expect(card.getByRole("button")).toHaveCount(3);
    await expect(card).not.toContainText("×");
    await expect(card).not.toContainText(labels["speech.askPace"]);
    for (const [name, description] of [["Heart", labels["speech.af"]], ["Michael", labels["speech.am"]]]) {
      const sample = button(labels["speech.demo"] + " · " + name);
      await expect(sample).toBeEnabled();
      const label = card.locator(".speech-voice").filter({ hasText: name });
      await expect(label).toContainText(description);
      const voice = (await label.boundingBox())!;
      const preview = (await sample.boundingBox())!;
      expect(preview).toMatchObject({ width: 44, height: 44 });
      expect(preview.x + preview.width, "Play before the voice name").toBeLessThan(voice.x);
      expect(Math.abs(preview.y + preview.height / 2 - voice.y - voice.height / 2), "vertically aligned").toBeLessThanOrEqual(1);
      expect(Math.abs(preview.x - primary.x), "left-aligned with download").toBeLessThanOrEqual(1);
      expect(preview.y + preview.height).toBeLessThan(primary.y);
    }
  } else {
    await expect(card.locator("summary")).toBeVisible();
    await expect(card.locator("details p")).toBeHidden();
    await expect(card.locator(".speech-voice")).toContainText("0.9×");
    await expect(card).toContainText(labels["speech.askPace"]);
  }
}

async function checkPlayback(card: Locator) {
  await expect(passagePlayer(card).engine).toHaveJSProperty("playbackRate", 1);
  await checkPassagePlayback(card);
  await expect(card).toContainText(en["speech.askPace"]);
  await expect(card.getByRole("button", { name: /^(Use by default|Save voice and pace)$/ })).toBeHidden();
}

for (const [locale, labels] of Object.entries({ en, ru, de })) {
  test("voice model offers two US samples and download controls in " + locale, async ({ page, isMobile }) => {
    await page.addInitScript(lang => localStorage.setItem("unmumble:interface-language", lang), locale);
    await setup(page);
    const card = page.locator(".speech-card");
    const download = card.getByRole("button", { name: labels["speech.downloadCreate"], exact: true });
    await expect(download).toBeVisible();
    await expect(download).not.toContainText(/\d/);
    await expect(card).toContainText(labels["speech.downloadNotice"].replace("{size}", "369"));
    await expect(card).not.toContainText(/Kokoro|FP32/i);
    expect((await card.innerText()).match(/\b369\b/g)).toHaveLength(1);
    for (const width of isMobile ? [320, 360, 390, 585] : [1280, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await checkPassageLayout(page, !!isMobile, labels["speech.downloadCreate"], labels);
    }
  });
}

test("interrupted download shows only the remaining size outside the resume button", async ({ page, isMobile }) => {
  await page.addInitScript(() => localStorage.setItem("audio-model", "partial"));
  await setup(page);
  const card = page.locator(".speech-card");
  await expect(card).toContainText("246 MB left to download.");
  await expect(card).not.toContainText(/Kokoro|FP32|369/i);
  expect((await card.innerText()).match(/\b246\b/g)).toHaveLength(1);
  await checkPassageLayout(page, !!isMobile, "Resume download");
});

test("standalone audio keeps exercise drafts and installation generates only the requested reply", async ({ page }) => {
  const history = [attachment(1, { ...preference, text, words }, { fields: [{ type: "input", label: "Your example" }] })];
  const selected = { text: "The whole town was quiet.", voice: "am_michael", speed: 1.1 };
  const prompts: string[] = [];
  await setup(page, history);
  await page.route("**/api/ai/chats/*/messages", route => {
    const { content, clientMessageId } = route.request().postDataJSON();
    prompts.push(content);
    const reply = { ...attachment(3, selected), clientMessageId };
    history.push({ ...message, id: "request", sequence: 2, role: "user", content, clientMessageId }, reply);
    const chunks = [
      { type: "start", messageId: reply.id }, { type: "text-start", id: "t" },
      { type: "text-delta", id: "t", delta: reply.content }, { type: "text-end", id: "t" },
      { type: "finish", finishReason: "stop" },
    ];
    return route.fulfill({ contentType: "text/event-stream",
      body: chunks.map(chunk => "data: " + JSON.stringify(chunk) + "\n\n").join("") + "data: [DONE]\n\n" });
  });
  const installers = page.getByRole("region", { name: "Voice model" });
  const passages = page.getByRole("region", { name: "Listening passage" });
  await expect(installers).toHaveCount(1);
  const answer = page.getByRole("textbox", { name: "Your example" });
  await answer.fill("An unfinished example");
  await page.locator(".ai-chat-composer textarea").first().fill("Read me another story");
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(installers).toHaveCount(2);
  await expect(answer).toHaveValue("An unfinished example");
  await expect(passages).toHaveCount(0);
  await expect(page.getByText("Transcript", { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("audio-model"))).toBeNull();
  await installers.last().getByRole("button", { name: "Download voice model" }).click();
  await expect(passages).toHaveCount(2);
  await expect(installers).toHaveCount(0);
  await expectIdlePlayer(passages.last(), 2);
  await expect(answer).toHaveValue("An unfinished example");
  await expect(passages.first().getByRole("button", { name: "Create audio" })).toBeVisible();
  await expect.poll(() => clipCount(page)).toBe(1);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("synthesized")!))).toEqual(selected);
  await page.reload();
  await expectIdlePlayer(passages.last(), 2);
  await expect(passages.first().getByRole("button", { name: "Create audio" })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("synthesis-count"))).toBe("1");
  expect(prompts).toEqual(["Read me another story"]);
});

for (const trigger of ["focus", "create"]) {
  test("model removed in another tab returns to download on " + trigger, async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("audio-model", "ready"));
    await setup(page);
    const create = page.getByRole("button", { name: "Create audio", exact: true });
    await expect(create).toBeVisible();
    await page.evaluate(() => localStorage.removeItem("audio-model"));
    if (trigger === "focus") await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    else await create.click();
    await expect(page.getByRole("button", { name: "Download voice model" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Listening passage" })).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem("synthesized"))).toBeNull();
  });
}

test("removing the model keeps cached recordings playable offline without installing again", async ({ page, context }) => {
  await setup(page);
  await page.getByRole("button", { name: "Download voice model" }).click();
  await expect.poll(() => clipCount(page)).toBe(1);
  await page.goto("/settings");
  await page.getByRole("button", { name: /Remove speech model/ }).click();
  await expect(page.getByRole("button", { name: /Download model/ })).toBeVisible();
  await page.goto(url);
  const passage = page.getByRole("region", { name: "Listening passage" });
  await expectIdlePlayer(passage, 2);
  await context.setOffline(true);
  await checkPassagePlayback(passage);
  await expect(passage.locator("summary")).toBeVisible();
  await expect(passage).not.toContainText(en["speech.askPace"]);
  await expect(page.getByRole("region", { name: "Voice model" })).toHaveCount(0);
  expect(await page.evaluate(() => [localStorage.getItem("audio-model"), localStorage.getItem("synthesis-count")])).toEqual([null, "1"]);
});

test("installation keeps the transcript hidden until the model is ready", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("audio-model", "installing"));
  await setup(page);
  const card = page.locator(".speech-card");
  await expect(card.getByRole("progressbar", { name: "Voice model" })).toBeVisible();
  await expect(card.locator("summary")).toHaveCount(0);
  await expect(card.getByText(en["speech.transcript"], { exact: true })).toHaveCount(0);
  await expectNoPlaybackActions(card);
  await page.evaluate(() => localStorage.setItem("audio-model", "ready"));
  await expect(card.getByRole("button", { name: "Create audio" })).toBeVisible();
  await expect(card.locator("summary")).toBeVisible();
  await expect(card.locator("details p")).toBeHidden();
});

test("an unsupported device can still read the passage", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("audio-model", "unsupported"));
  await setup(page);
  const card = page.locator(".speech-card");
  await expect(card).toContainText(en["speech.unsupported"]);
  await card.locator("summary").click();
  await expect(card.locator("details p")).toHaveText(text);
});

test("US previews are exclusive, stoppable and never start a download or a lesson", async ({ page }) => {
  const writes = await setup(page);
  const card = page.getByRole("region", { name: "Voice model" });
  const button = (name: string) => card.getByRole("button", { name, exact: true });
  const playing = () => card.locator("audio").evaluateAll((nodes: HTMLAudioElement[]) => nodes
    .filter(audio => !audio.paused && audio.currentTime > 0)
    .map(audio => [localStorage.getItem(audio.src), audio.playbackRate]));
  await button("Voice sample · Heart").press("Enter");
  await expect.poll(playing).toEqual([["af_heart", 1]]);
  await expect(button("Stop audio · Heart")).toHaveAttribute("title", "Stop audio · Heart");
  await expect(button("Stop audio · Heart").locator("svg rect")).toBeVisible();
  await expectNoPlaybackActions(card);
  await button("Voice sample · Michael").click();
  await expect.poll(playing).toEqual([["am_michael", 1]]);
  await expect(button("Voice sample · Heart")).toBeEnabled();
  await expect(button("Stop audio · Michael").locator("svg rect")).toBeVisible();
  await button("Stop audio · Michael").click();
  await expect.poll(playing).toEqual([]);
  await button("Voice sample · Heart").click();
  await button("Stop audio · Heart").click();
  await expect.poll(playing).toEqual([]);
  await expectNoPlaybackActions(card);
  expect(await page.evaluate(() => [localStorage.getItem("audio-model"), localStorage.getItem("synthesized")])).toEqual([null, null]);
  expect(writes).toEqual([]);
});

test("new and cached passages play once without extra actions and leave the chat editable", async ({ page, isMobile }) => {
  const writes = await setup(page, [message, attachment(2, { samples: [preference.voice, "am_michael"], speed: preference.speed })]);
  const installer = page.getByRole("region", { name: "Voice model" });
  const card = page.getByRole("region", { name: "Listening passage" });
  await expect(installer.getByRole("checkbox")).toBeChecked();
  await installer.getByRole("button", { name: "Download voice model", exact: true }).click();
  await expect(card.getByRole("progressbar")).toBeVisible();
  const { engine, play } = passagePlayer(card);
  await expectIdlePlayer(card, 2);
  await expect(card.locator("summary")).toBeVisible();
  await expect(card.locator("details p")).toBeHidden();
  await expect(card.locator(".speech-voice")).toContainText("Emma");
  await expectNoPlaybackActions(card);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("synthesized")!))).toEqual({ text, ...preference });
  await checkPlayback(card);
  await play.click();
  await expect(engine).toHaveJSProperty("ended", true);
  await expect(play).toBeVisible();
  await card.locator("summary").click();
  await expect(card.locator("details p")).toHaveText(text);
  await expect(card.locator("mark")).toHaveCount(10);
  expect(writes).toEqual([]);
  const picker = page.getByRole("region", { name: en["speech.voices"] });
  await expect(picker).toContainText(en["speech.samplePace"].replace("{speed}", "0.9"));
  await picker.getByRole("button", { name: "Voice sample · Emma", exact: true }).click();
  await expect(picker.locator("audio").first()).toHaveJSProperty("playbackRate", 1);
  await picker.getByRole("button", { name: "Stop audio · Emma", exact: true }).click();
  await picker.getByRole("button", { name: "Use by default", exact: true }).first().click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes).toEqual([{ accountId: "user-1", preference }]);
  const composer = page.locator(".ai-chat-composer textarea").first();
  await expect(composer).toBeEditable();
  await expect(composer).toHaveValue("");
  await page.evaluate(() => localStorage.removeItem("synthesized"));
  await page.reload();
  await expectIdlePlayer(card, 2);
  for (const width of isMobile ? [320, 390] : [1280, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await checkPassageLayout(page, !!isMobile);
  }
  await checkPlayback(card);
  expect(await page.evaluate(() => localStorage.getItem("synthesized"))).toBeNull();
  await expect(composer).toBeEditable();
  await composer.fill("Translate this passage for me.");
  await expect(page.getByRole("button", { name: "Send message", exact: true })).toBeEnabled();
  await page.goto("/settings");
  const settings = page.locator(".speech-card");
  const sample = settings.getByRole("button", { name: /^Voice sample/ });
  const samplePace = en["speech.defaultPace"].replace("{speed}", "0.9");
  const remove = settings.getByRole("button", { name: /Remove speech model/ });
  const download = settings.getByRole("button", { name: /Download model/ });
  await expect(remove).toBeVisible();
  await expect(sample).toHaveCount(0);
  await expect(settings.locator(".speech-voice")).toHaveText("Emma · UK female · 0.9×");
  await expect(settings).not.toContainText(samplePace);
  await remove.click();
  await expect(sample).toBeVisible();
  await expect(sample).toHaveAccessibleName("Voice sample · Emma");
  await expect(settings).toContainText(samplePace);
  await expect(settings.locator(".speech-voice")).toHaveText("Emma · UK female");
  await download.click();
  await expect(remove).toBeVisible();
  await expect(sample).toHaveCount(0);
  await expect(settings).not.toContainText(samplePace);
  await page.getByRole("button", { name: "Reset voice and pace" }).click();
  await expect.poll(() => writes.at(-1)).toEqual({ accountId: "user-1", preference: null });
  await page.getByRole("button", { name: /Clear saved audio/ }).click();
  await remove.click();
  await expect(download).toBeVisible();
  await expect(sample).toBeVisible();
  await expect(sample).toHaveAccessibleName("Voice sample · Heart");
  await expect(settings.locator(".speech-voice")).toHaveText("Heart · US female");
  await page.goto(url);
  await expect(installer.getByRole("button", { name: "Download voice model", exact: true })).toBeVisible();
});

test("early listening and cancellation never cache partial clips or run again on reload", async ({ page, isMobile }) => {
  await page.addInitScript(() => localStorage.setItem("hold-synthesis", "true"));
  await setup(page);
  const card = page.locator(".speech-card");
  await card.getByRole("button", { name: "Download voice model", exact: true }).click();
  const bar = card.getByRole("progressbar", { name: en["speech.creating"] });
  await expect(bar).toHaveJSProperty("position", 0.6);
  await expect(card.getByRole("status")).toContainText("60%");
  const listen = card.getByRole("button", { name: en["speech.early"] });
  const cancel = card.getByRole("button", { name: en["chat.cancel"] });
  for (const width of isMobile ? [320, 375] : [1280]) {
    await page.setViewportSize({ width, height: 900 });
    const [track, primary, secondary] = await Promise.all([bar, listen, cancel].map(el => el.boundingBox()));
    expect(primary!.height).toBeGreaterThanOrEqual(44);
    expect(secondary!.height).toEqual(primary!.height);
    expect(Math.abs(primary!.y - secondary!.y)).toBeLessThanOrEqual(1);
    expect(primary!.y).toBeGreaterThan(track!.y + track!.height);
    expect(primary!.x + primary!.width).toBeLessThan(secondary!.x);
    expect(secondary!.x + secondary!.width).toBeLessThanOrEqual(track!.x + track!.width + 1);
  }
  const position = await listen.boundingBox();
  await listen.click();
  const stop = card.getByRole("button", { name: en["speech.stop"], exact: true });
  await expect(stop).toBeVisible();
  await expect.poll(async () => (await stop.boundingBox())?.width).toBeCloseTo(position!.width, 0);
  await expectNoPlaybackActions(card);
  await stop.click();
  await expect(listen).toBeVisible();
  await listen.click();
  await expect(stop).toBeVisible();
  await cancel.click();
  await expect(stop).toHaveCount(0);
  await expect(passagePlayer(card).engine).toHaveJSProperty("paused", true);
  await expect(passagePlayer(card).group).toHaveCount(0);
  expect(await clipCount(page)).toBe(0);
  await checkPassageLayout(page, !!isMobile, "Create audio");
  await page.evaluate(() => localStorage.removeItem("synthesized"));
  await page.reload();
  await expect(card.getByRole("button", { name: "Create audio" })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("synthesized"))).toBeNull();
});

test("switching accounts, deleting a chat and signing out clear local clips but keep the model", async ({ page, isMobile }) => {
  await setup(page);
  const card = page.locator(".speech-card");
  await card.getByRole("button", { name: "Download voice model", exact: true }).click();
  await expect.poll(() => clipCount(page)).toBe(1);

  await page.route("**/api/session", route => route.fulfill({ json: { user: { id: "another-user" } } }));
  await page.reload();
  await expect.poll(() => clipCount(page)).toBe(0);
  await card.getByRole("button", { name: "Create audio" }).click();
  await expect.poll(() => clipCount(page)).toBe(1);

  await page.route("**/api/ai/chats/chat-1", route => route.request().method() === "DELETE"
    ? route.fulfill({ json: { deleted: true } }) : route.fallback());
  if (isMobile) await page.locator(".ai-chat-mobile-chats").click();
  await page.getByRole("button", { name: "Actions for Reliability practice" }).click();
  const confirm = page.getByRole("button", { name: "Delete chat" });
  await confirm.click();
  await expect(page.getByText("Delete this chat?")).toBeVisible();
  await confirm.click();
  await expect.poll(() => clipCount(page)).toBe(0);

  await page.goto(url);
  await card.getByRole("button", { name: "Create audio" }).click();
  await expect.poll(() => clipCount(page)).toBe(1);
  await page.route("**/api/logout", route => route.fulfill({ json: {} }));
  await page.goto("/logout");
  await page.waitForURL(/\/$/);
  await expect.poll(() => clipCount(page)).toBe(0);
  expect(await page.evaluate(() => localStorage.getItem("audio-model"))).toBe("ready");
});

test("only the latest confirmed voice choice or reset shows as saved across the conversation", async ({ page }) => {
  await setup(page, [
    attachment(1, { samples: ["bf_emma", "bf_emma", "bm_george"], speed: 1 }, { title: "Compare" }),
    { ...message, sequence: 2 },
    attachment(3, { reset: true }),
  ]);
  const cards = page.locator(".speech-card");
  const rows = cards.first().locator(".speech-row");
  await expect(rows.locator(".speech-voice b")).toHaveText(["Emma", "George"]);
  await expect(page.getByRole("region", { name: en["exercise.title"] })).toHaveCount(0);
  await expect(cards.first().getByRole("button", { name: "Use by default", exact: true })).toHaveCount(2);
  await expect(cards.nth(1).getByRole("button", { name: /^(Use by default|Save voice and pace)$/ })).toBeHidden();
  const choices = [rows.first(), rows.last(), cards.last()];
  const actions = choices.map(choice => choice.getByRole("button", { name: /^(Use by default|Reset voice and pace)$/ }));
  const delayed = Promise.withResolvers<void>();
  await page.route("**/api/settings/voice", async route => {
    await delayed.promise;
    await route.fulfill({ status: 503, json: {} });
  }, { times: 1 });
  try {
    await actions[0].click();
    for (const action of actions) await expect(action).toBeDisabled();
  } finally { delayed.resolve(); }
  await expect(rows.first().getByRole("alert")).toBeVisible();
  for (const action of actions) await expect(action).toBeEnabled();

  for (const [index, choice] of choices.entries()) {
    await actions[index].click();
    await expect(choice.getByText("Change saved.", { exact: true })).toBeVisible();
    await expect(cards.getByText("Change saved.", { exact: true })).toHaveCount(1);
  }
});

test("switching chats keeps voice changes serialized until the previous save completes", async ({ page, isMobile }) => {
  const first = chatDetail([attachment(1, { samples: ["bf_emma"], speed: 1 })]);
  const second = { ...chatDetail([attachment(2, { samples: ["bm_george"], speed: 1 })]), id: "other", title: "Second" };
  await mockAuthenticatedChat(page, () => first);
  await mockSpeechRuntime(page);
  await page.route("**/api/ai/chats", route => route.fulfill({ json: { generationConfigured: true, chats: [first, second] } }));
  await page.route("**/api/ai/chats/other", route => route.fulfill({ json: { chat: second } }));
  const held = Promise.withResolvers<void>();
  const saved: string[] = [];
  await page.route("**/api/settings/voice", async route => {
    const { accountId, preference } = route.request().postDataJSON();
    if (preference.voice === "bf_emma") await held.promise;
    saved.push(preference.voice);
    await route.fulfill({ json: { accountId, preference } });
  });
  await page.goto(url);
  const save = page.getByRole("button", { name: en["speech.save"] });
  try {
    await save.click();
    if (isMobile) await page.locator(".ai-chat-mobile-chats").click();
    await page.locator(".ai-chat-list-item", { hasText: second.title }).click();
    await expect(page.locator(".speech-voice b")).toHaveText("George");
    await expect(save).toBeDisabled();
  } finally { held.resolve(); }
  await expect(save).toBeEnabled();
  await expect(page.getByText("Change saved.")).toHaveCount(0);
  await save.click();
  await expect(page.getByText("Change saved.")).toBeVisible();
  expect(saved).toEqual(["bf_emma", "bm_george"]);
});

async function voiceComparison(page: Page) {
  const voices = ["am_michael", "af_bella", "bm_daniel"];
  await setup(page, [attachment(1, { samples: voices, speed: 1 })]);
  const card = page.getByRole("region", { name: en["speech.voices"] });
  const button = (name: string) => card.getByRole("button", { name, exact: true });
  const bella = card.locator("audio").nth(1);
  await card.getByRole("button", { name: en["speech.save"] }).nth(1).click();
  await expect(card.getByText("Change saved.")).toBeVisible();
  await bella.evaluate((el: HTMLAudioElement) => {
    el.addEventListener("play", () => {
      el.dataset.starts = String(Number(el.dataset.starts || 0) + 1);
      el.dataset.from = String(el.currentTime);
    });
  });
  const playing = () => card.locator("audio").evaluateAll((clips: HTMLAudioElement[]) =>
    clips.filter(el => !el.paused && el.currentTime > 0.1).map(el => localStorage.getItem(el.src)));
  return { card, button, bella, playing };
}

test("rapid sample clicks leave only the last choice playing through to the end", async ({ page }) => {
  const { card, bella, button, playing } = await voiceComparison(page);
  await button("Voice sample · Daniel").click();
  await expect.poll(playing).toEqual(["bm_daniel"]);
  // Michael and Bella are clicked before either browser play event has run.
  await card.getByRole("button", { name: /^Voice sample/ }).evaluateAll((buttons: HTMLButtonElement[]) => {
    buttons[0].click();
    buttons[1].click();
  });
  await expect.poll(playing).toEqual(["af_bella"]);
  await expect(button("Stop audio · Bella")).toBeVisible();
  await expect(card.getByRole("button", { name: /^Stop audio/ })).toHaveCount(1);
  await expect(bella).toHaveJSProperty("ended", true, { timeout: 8_000 });
  await expect(bella).toHaveAttribute("data-starts", "1");
  await expect(button("Voice sample · Bella")).toBeVisible();
  await expect(card.getByRole("alert")).toHaveCount(0);
});

test("returning to an interrupted sample restarts from zero and Stop does not restart it", async ({ page }) => {
  const { button, bella, playing } = await voiceComparison(page);
  await button("Voice sample · Michael").click();
  await expect.poll(playing).toEqual(["am_michael"]);
  await button("Voice sample · Bella").click();
  await expect.poll(playing).toEqual(["af_bella"]);
  await bella.evaluate((el: HTMLAudioElement) => { el.currentTime = el.duration - 1; });
  await button("Voice sample · Daniel").click();
  await expect.poll(playing).toEqual(["bm_daniel"]);
  await button("Voice sample · Bella").click();
  await expect.poll(playing).toEqual(["af_bella"]);
  await expect(bella).toHaveAttribute("data-starts", "2");
  expect(Number(await bella.getAttribute("data-from"))).toBeLessThan(0.5);
  await button("Stop audio · Bella").click();
  await expect(bella).toHaveJSProperty("paused", true);
  await expect(button("Voice sample · Bella")).toBeVisible();
  await expect(bella).toHaveAttribute("data-starts", "2");
  expect(await playing()).toEqual([]);
});

test("resetting the voice in Settings also resets the active sample", async ({ page }) => {
  const writes = await setup(page, [attachment(1, { samples: ["bf_emma"], speed: 1 })]);
  await page.getByRole("button", { name: "Use by default" }).click();
  await expect.poll(() => writes.length).toBe(1);
  await page.goto("/settings");
  const settings = page.locator(".speech-settings");
  await expect(settings.locator(".speech-voice")).toContainText("Emma");
  await settings.getByRole("button", { name: "Voice sample · Emma" }).click();
  await expect(settings.getByRole("button", { name: "Stop audio · Emma" })).toBeVisible();
  await settings.getByRole("button", { name: "Reset voice and pace" }).click();
  await expect(settings.locator(".speech-voice")).toContainText("Heart");
  await expect(settings.getByRole("button", { name: /^Stop audio/ })).toHaveCount(0);
  await expect(settings.getByRole("button", { name: "Voice sample · Heart" })).toBeEnabled();
  await expect(settings.locator("audio")).toHaveJSProperty("paused", true);
});

test("a broken preview returns to Play and retries without installing the model", async ({ page }) => {
  const writes = await setup(page);
  await page.evaluate(() => localStorage.setItem("bad-sample", "1"));
  const card = page.getByRole("region", { name: "Voice model" });
  const play = card.getByRole("button", { name: "Voice sample · Heart" });
  await play.click();
  await expect(card.getByRole("alert")).toHaveText(en["speech.error"]);
  await expect(play).toBeEnabled();
  await play.click();
  await expect(card.getByRole("button", { name: "Stop audio · Heart" })).toBeVisible();
  await expect(card.getByRole("alert")).toHaveCount(0);
  expect(await page.evaluate(() => [localStorage.getItem("audio-model"), localStorage.getItem("synthesized")])).toEqual([null, null]);
  expect(writes).toEqual([]);
});
