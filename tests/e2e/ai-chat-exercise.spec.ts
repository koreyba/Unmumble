import { expect, test, type Locator, type Page } from "@playwright/test";
import { chatDetail, chatMessage, mockAuthenticatedChat } from "./helpers/chat";

// Keep the signed-in test routes authoritative even on a PWA reload.
test.use({ serviceWorkers: "block" });

const url = "/chat?chat=chat-1&view=focus";
const block = (source: string) => "Choose a verb.\n\n```unmumble-v1\n" + source + "\n```";
const content = block([
  "<!--custom-style-->",
  "<style>.probe { color: teal; position:fixed; background-image:url(/exercise-probe) }</style>",
  '<label for="verb">Verb</label><input id="verb"><button class="probe" id="check">Check</button>',
  '<p id="out"></p>',
  '<script>let n = 0; function act(id,f) { return {text:{out: (++n) + ". " + f.verb},answer: "I " + f.verb} }</script>',
].join("\n"));
function message(source: string, n = 1) {
  return chatMessage({ id:"msg-" + n, role:"assistant", sequence:n, content:source, status:"complete", clientMessageId:"turn-" + n });
}
async function load(page: Page, messages: Array<Record<string, unknown>>) {
  await mockAuthenticatedChat(page, () => chatDetail(messages));
  await page.goto(url);
}

async function touchDrag(page: Page, from: Locator, to: Locator) {
  await to.evaluate(el => el.scrollIntoView({block:"start"}));
  const a = (await from.boundingBox())!;
  const b = (await to.boundingBox())!;
  const session = await page.context().newCDPSession(page);
  try {
    for (const [type, box] of [["touchStart",a],["touchMove",b],["touchEnd",b]] as const) {
      await session.send("Input.dispatchTouchEvent", { type, touchPoints:type === "touchEnd" ? [] :
        [{x:box.x+box.width/2,y:box.y+box.height/2}] });
    }
  } finally { await session.detach(); }
}

test("isolates rendering, keeps drafts and only sends a reviewed answer via the host", async ({ page }) => {
  const submitted: Array<{content: string; clientMessageId: string}> = [];
  const probes: string[] = [];
  page.on("request", r => { if (r.url().includes("exercise-probe")) probes.push(r.url()); });
  await page.route("**/api/ai/chats/chat-1/messages", route => {
    submitted.push(route.request().postDataJSON());
    return route.fulfill({ status: 503, json:{error:{code:"not_configured"}} });
  });
  await load(page,[message(content)]);
  const exercise = page.locator(".chat-exercise");
  const check = exercise.getByRole("button",{name:"Check", exact: true});
  await expect(check).toHaveCSS("color","rgb(0, 128, 128)");
  await expect(check).toHaveCSS("position","static");
  const composer = page.locator(".ai-chat-composer textarea").first();
  await composer.fill("unfinished");
  await exercise.getByLabel("Verb").fill('<b>borrow</b>');
  await check.click();
  await expect(exercise.locator("#out")).toHaveText("1. <b>borrow</b>");
  await expect(exercise.locator("#out b")).toHaveCount(0);
  const submit = exercise.getByRole("button",{name:"Send for feedback"});
  await expect(submit).toBeVisible();
  await exercise.getByLabel("Verb").fill("borrow");
  await expect(submit).toHaveCount(0);
  await check.click();
  await expect(exercise.locator("#out")).toHaveText("2. borrow");
  await expect(exercise.locator(".exercise-answer div")).toHaveText("I borrow");
  expect(probes).toEqual([]);
  expect(submitted).toEqual([]);
  await submit.click();
  await expect.poll(() => submitted.length).toBe(1);
  expect(submitted[0].content).toBe("I borrow");
  expect(submitted[0].clientMessageId).toMatch(/^exercise-v1:msg-1:/);
  await expect(composer).toHaveValue("unfinished");
});

test("custom markup uses the site kit in both themes and keeps explicit colors scoped", async ({page}) => {
  await load(page,[message(block('<!--custom-style--><input id="x"><button id="flip" class="ui-visually-hidden">Flip</button><button id="test" style="color:white;background:#2563eb">Custom</button><script>function act(){return {text:{flip:"Back"}}}</script>'))]);
  const surface = page.locator(".exercise-surface");
  const flip = surface.getByRole("button",{name:"Flip"});
  const custom = surface.getByRole("button",{name:"Custom"});
  await expect(flip).toHaveClass(/ui-button/);
  await expect(flip).not.toHaveClass(/ui-visually-hidden/);
  await expect(surface.getByRole("textbox")).toHaveClass("ui-input");
  const colors = new Set<string>();
  for (const mode of ["dark","light"]) {
    await page.locator("html").evaluate((root, mode) => root.setAttribute("data-theme",mode),mode);
    await expect(custom).toHaveCSS("background-color","rgb(37, 99, 235)");
    await expectKitStyle(flip);
    colors.add(await flip.evaluate(el=>getComputedStyle(el).color));
  }
  expect(colors.size).toBe(2);
  await flip.click();
  await expect(surface.getByRole("button",{name:"Back"})).toBeVisible();
});

test("only complete assistant attachments run and reopening or restarting uses a fresh VM", async ({ page }) => {
  await load(page,[
    {...message(content),role:"user"},
    {...message(content,2),clientMessageId:"opening:1"},
    {...message(content,3),status:"failed"},
    message(content.replace("unmumble-v1","html"),4),
    message(content,5),message(content,6),
  ]);
  const cards = page.locator(".chat-exercise");
  await expect(cards).toHaveCount(2);
  await expect(cards.last().getByLabel("Verb")).toBeVisible();
  await cards.last().getByLabel("Verb").fill("first");
  await cards.first().getByRole("button",{name:"Open"}).click();
  await expect(cards.last().getByLabel("Verb")).toHaveCount(0);
  await cards.first().getByLabel("Verb").fill("second");
  await cards.first().getByRole("button",{name:"Restart"}).click();
  await expect(cards.first().getByLabel("Verb")).toHaveValue("");
  await page.reload();
  await expect(cards.last().getByLabel("Verb")).toHaveValue("");
});

test("rejects unsafe markup, blocked host APIs, incomplete source and nonterminating scripts", async ({page}) => {
  const sources = [
    content.slice(0,-2),
    block('<img src="/exercise-probe">'),
    block('<button id="x" onclick="bad()">Click</button>'),
    block('<p>Broken</p><script>window.parent.document.title="bad"</script>'),
    block('<p>Slow</p><script>while(true){}</script>'),
  ];
  const probes: string[] = [];
  page.on("request", r => { if (r.url().includes("exercise-probe")) probes.push(r.url()); });
  await load(page,sources.map((source,i) => message(source,i+1)));
  const cards = page.locator(".chat-exercise");
  await expect(cards).toHaveCount(4);
  for (let i=3;i>=0;i--) {
    if (i<3) await cards.nth(i).getByRole("button",{name:"Open"}).click();
    await expect(cards.nth(i).getByRole("alert")).toBeVisible();
  }
  expect(probes).toEqual([]);
  await expect(page.locator(".ai-chat-message.assistant").first().getByRole("alert")).toBeVisible();
  await page.locator(".ai-chat-composer textarea").first().fill("Still works");
  expect(new URL(page.url()).pathname).toBe("/chat");
});

test("dynamic HTML is checked again on every step and guest cannot send messages", async ({ page }) => {
  await page.setViewportSize({width:320,height:680});
  await load(page,[message(block(`
    <button id="next">Next</button>
    <script>function act(id) {
      return id === "next" ? {html:'<button id="end">Finish</button>'} : {html:'<form></form>'}
    }</script>`))]);
  const exercise = page.locator(".chat-exercise");
  await exercise.getByRole("button",{name:"Next"}).click();
  await exercise.getByRole("button",{name:"Finish"}).click();
  await expect(exercise.getByRole("alert")).toBeVisible();
  await expect(exercise.getByRole("button",{name:"Send for feedback"})).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test("the complete stream alone cannot start a guest until the saved message arrives", async ({ page }) => {
  let saved = chatDetail([]);
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  let refreshing = false;
  await mockAuthenticatedChat(page, () => saved);
  await page.route("**/api/ai/chats/chat-1", async route => {
    if (refreshing) await wait;
    await route.fulfill({ json:{ chat:saved } });
  });
  await page.route("**/api/ai/chats/chat-1/messages", async route => {
    const { clientMessageId } = route.request().postDataJSON();
    saved = chatDetail([
      { ...message("An interactive quiz", 1), role: "user", clientMessageId },
      { ...message(content, 2), clientMessageId },
    ]);
    refreshing = true;
    const chunks = [
      { type:"start", messageId:"msg-2" },
      { type:"text-start", id:"t" },
      { type:"text-delta", id:"t", delta:content },
      { type:"text-end", id:"t" },
      { type:"finish", finishReason:"stop" },
    ];
    await route.fulfill({ contentType:"text/event-stream",
      body: chunks.map(c => "data: " + JSON.stringify(c) + "\n\n").join("") + "data: [DONE]\n\n" });
  });
  await page.goto(url);
  await page.locator(".ai-chat-composer textarea").first().fill("An interactive quiz");
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  try {
    await expect(page.locator(".ai-chat-message.assistant")).toContainText("Choose a verb");
    await expect(page.locator(".ai-chat-message.assistant")).not.toContainText("function act");
    await expect(page.locator(".chat-exercise")).toHaveCount(0);
  } finally { release(); }
  await expect(page.locator(".chat-exercise").getByLabel("Verb")).toBeVisible();
});

test("the chat stays usable without worker support and never falls back to page scripts", async ({ page }) => {
  await page.addInitScript(() => { Object.defineProperty(window, "Worker", { value: undefined }); });
  await load(page, [message(block('<p>Example</p><script>document.title="guest";function act(){return {}}</script>'))]);
  await expect(page.locator(".chat-exercise").getByRole("alert")).toBeVisible();
  await expect(page).not.toHaveTitle("guest");
  await expect(page.locator(".ai-chat-message.assistant")).toContainText("Choose a verb");
  await expect(page.locator(".ai-chat-composer textarea").first()).toBeEditable();
});

const gap = { prompt: "I always ___ my best.", answer: "do", options: ["make", "do", "take"] };
const template = (name: string, items: unknown[]) => message(block(JSON.stringify({ template: name, items })));
const checkButton = (section: Locator) => section.getByRole("button", {name:"Check answers", exact:true});

async function expectKitStyle(control: Locator) {
  // Compare rendered controls with the same kit variants outside the exercise, in the same site theme.
  await expect.poll(() => control.evaluate(element => {
    const reference = element.cloneNode(false) as HTMLElement;
    reference.className = [...element.classList].filter(name => name.startsWith("ui-")).join(" ");
    reference.style.position = "fixed";
    reference.style.visibility = "hidden";
    document.querySelector(".ai-chat-shell")!.appendChild(reference);
    const actual = getComputedStyle(element);
    const kit = getComputedStyle(reference);
    const properties = ["background-color", "color", "border-color", "border-radius", "box-shadow"];
    if (!element.classList.contains("ui-card")) properties.push("font-family", "font-weight", "font-size");
    const differences = properties.filter(key => actual.getPropertyValue(key) !== kit.getPropertyValue(key));
    reference.remove();
    return differences;
  })).toEqual([]);
}

test("exercise controls follow the site kit and distinguish keyboard selection from grading", async ({page}) => {
  const sections = ["gap-buttons", "gap-input", "gap-select"].map(template => ({template, items:[gap]}));
  await load(page, [message(block(JSON.stringify({sections})))]);
  const card = page.locator(".chat-exercise");
  const chip = card.getByRole("button", {name:"make", exact:true}).first();
  await expect(chip).toBeVisible();
  for (const theme of ["dark", "light"] as const) {
    await page.emulateMedia({ colorScheme:theme, reducedMotion:"reduce" });
    await expect(page.locator("html")).toHaveAttribute("data-theme",theme);
    await expectKitStyle(card);
    await expectKitStyle(chip);
    await expectKitStyle(card.getByRole("textbox"));
    await expectKitStyle(card.getByRole("combobox"));
    await expectKitStyle(checkButton(card).first());
  }
  await expect(card.getByRole("progressbar").first()).toHaveClass(/ui-progress/);
  await chip.press("Space");
  await expect(chip).toHaveAttribute("aria-pressed","true");
  await expect(chip).not.toHaveAttribute("data-mark");
  await expectKitStyle(chip);
  await expectKitStyle(checkButton(card).first());
  const selectedColor = await chip.evaluate(el => getComputedStyle(el).color);
  await checkButton(card).first().press("Enter");
  await expect(chip).toHaveAttribute("data-mark","no");
  await expect(chip).not.toHaveCSS("color",selectedColor);
});

test("exercise picker inserts editable prompts without sending or losing the learner's draft", async ({page}) => {
  await load(page, []);
  const draft = page.locator(".ai-chat-composer textarea");
  await draft.fill("Use travel vocabulary.");
  await page.getByRole("button", { name: "Exercises", exact: true }).click();
  await page.getByRole("button", { name: "Choose from a list" }).click();
  await expect(draft).toHaveValue(/dropdown[\s\S]*Use travel vocabulary\./i);
  await expect(draft).toBeFocused();
  await expect(page.locator(".ai-chat-message")).toHaveCount(0);
});

test("saved dropdowns wait for the full page and grade together without a worker", async ({page}) => {
  await page.addInitScript(() => { Object.defineProperty(window, "Worker", { value: undefined }); });
  await load(page, [template("gap-select", Array(7).fill(gap))]);
  const card = page.locator(".chat-exercise");
  const choices = card.getByRole("combobox");
  await expect(choices).toHaveCount(7);
  const first = choices.first();
  await expect(first).toHaveAccessibleName("1. " + gap.prompt);
  await first.click();
  await expect(card.getByRole("option")).toHaveText(gap.options);
  await card.getByRole("option", {name:"make"}).click();
  await expect(checkButton(card)).toBeDisabled();
  for (const choice of (await choices.all()).slice(1)) {
    await choice.press("d");
    await choice.press("Enter");
  }
  await expect(card.locator("[data-mark]")).toHaveCount(0);
  await expect(card.getByText("0 of 7 correct")).toBeVisible();
  await checkButton(card).click();
  await expect(card.getByText("6 of 7 correct")).toBeVisible();
  await expect(card.getByText("Try again")).toBeVisible();
  await expect(first).toHaveAttribute("aria-invalid","true");
  await first.click();
  await expect(card.getByRole("option", {selected:true})).toHaveText("make");
  await card.getByRole("option", {name:"do"}).click();
  await expect(first).toHaveAttribute("aria-invalid","false");
  await expect(card.getByText("6 of 7 correct")).toBeVisible();
  await checkButton(card).click();
  await expect(card.getByText("7 of 7 correct")).toBeVisible();
  await card.getByRole("button", { name: "Restart" }).click();
  await expect(first).toHaveText("Choose");
  await expect(card.getByText("0 of 7 correct")).toBeVisible();
});

test("dropdown navigation and selection never spend the single attempt before Check", async ({page}) => {
  await load(page,[message(block(JSON.stringify({template:"gap-select",maxAttempts:1,items:[gap,gap]})))]);
  const card = page.locator(".chat-exercise");
  const first = card.getByRole("combobox").first();
  const menu = card.getByRole("listbox");
  await first.press("ArrowDown");
  await expect(menu).toBeVisible();
  await first.press("End");
  await expect(first).toHaveAttribute("aria-activedescendant", (await menu.getByRole("option").last().getAttribute("id"))!);
  await first.press("Escape");
  await expect(menu).toBeHidden();
  await expect(first).toBeFocused();
  await first.press("Space");
  await first.press("ArrowDown");
  await first.press("Tab");
  await expect(menu).toBeHidden();
  await expect(card.getByRole("combobox").last()).toBeFocused();
  await first.click();
  await card.locator(".exercise-heading strong").click();
  await expect(menu).toBeHidden();
  await expect(first).toHaveText("Choose");
  await first.press("d");
  await expect(menu.locator("[data-active]")).toHaveText("do");
  await first.press("Enter");
  await expect(first).toHaveText("do");
  await expect(card.getByText("0 of 2 correct")).toBeVisible();
  await first.press("Enter");
  await first.press("Home");
  await first.press("Enter");
  await expect(first).toBeEnabled();
  const second = card.getByRole("combobox").last();
  await second.press("d");
  await second.press("Enter");
  await checkButton(card).click();
  await expect(card.getByText("1 of 2 correct")).toBeVisible();
  await expect(first).toBeDisabled();
  await expect(menu).toBeHidden();
  await card.getByRole("button",{name:"Retry this item"}).click();
  await expect(first).toBeEnabled();
  await expect(first).toHaveText("Choose");
  await first.press("ArrowUp");
  await expect(menu.locator("[data-active]")).toHaveText("take");
  const option = menu.getByRole("option", {name:"do"});
  await option.focus();
  await expect(option).toBeFocused();
  await option.press("Escape");
  await expect(first).toBeFocused();
  await expect(first).toHaveText("Choose");
  await first.click();
  await option.press("Enter");
  await expect(first).toHaveText("do");
  await expect(first).toBeFocused();
});

test("long lists stay inside the phone viewport and scroll to the keyboard choice", async ({page,isMobile}) => {
  await page.setViewportSize({width:320,height:640});
  const options = [...gap.options,"let go","move on","work out","drop by","take off","look up","word".repeat(24)];
  const item = {prompt:"We should ___ together.",options,answer:options.at(-1)};
  await load(page,[template("gap-select",[item,item,item])]);
  const card = page.locator(".chat-exercise");
  const blank = card.getByRole("combobox").last();
  if (isMobile) await blank.tap();
  else await blank.click();
  const menu = card.getByRole("listbox");
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("option")).toHaveCount(10);
  const bounds = (await menu.boundingBox())!;
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(320);
  expect(bounds.y).toBeGreaterThanOrEqual(0);
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(640);
  await blank.press("End");
  const last = menu.getByRole("option").last();
  await expect(last).toBeInViewport();
  if (isMobile) await last.tap();
  else await last.click();
  await expect(blank).toHaveText(options.at(-1)!);
  await expect(card.getByText("0 of 3 correct")).toBeVisible();
  await expect(checkButton(card)).toBeDisabled();
  expect(await card.evaluate(el=>el.scrollWidth <= el.clientWidth+1)).toBe(true);
});

test("older WebViews keep a working native dropdown", async ({page}) => {
  await page.addInitScript(() => { Object.defineProperty(HTMLElement.prototype, "showPopover", {value:undefined}); });
  await load(page, [template("gap-select", [gap])]);
  const card = page.locator(".chat-exercise");
  const first = card.locator("select");
  await first.selectOption("make");
  await expect(card.locator("[data-mark]")).toHaveCount(0);
  await checkButton(card).click();
  await expect(card.getByText("Try again")).toBeVisible();
  await first.selectOption("do");
  await expect(card.locator("[data-mark]")).toHaveCount(0);
  await checkButton(card).click();
  await expect(card.getByText("1 of 1 correct")).toBeVisible();
  await card.getByRole("button", { name: "Restart" }).click();
  await expect(first).toHaveValue("");
});

test("activity styling reaches nested controls without masking the local theme or grading", async ({page}) => {
  const task = {theme:{accent:"#2563eb",radius:4,fontSize:19}, sections:[
    {template:"gap-buttons", items:[gap]},
    {template:"gap-select", theme:{radius:8}, items:[gap]},
  ]};
  await load(page,[message(block(JSON.stringify(task)))]);
  const card = page.locator(".chat-exercise");
  const chip = card.getByRole("button",{name:"do",exact:true});
  const select = card.getByRole("combobox");
  for (const control of [chip,select]) {
    await expect(control).toHaveCSS("background-color","rgb(37, 99, 235)");
    await expect(control).toHaveCSS("font-size","19px");
  }
  await expect(chip).toHaveCSS("border-radius","4px");
  await expect(select).toHaveCSS("border-radius","8px");
  await chip.click();
  await checkButton(card).first().click();
  await expect(chip).toHaveAttribute("data-mark","yes");
  await expect(chip).not.toHaveCSS("background-color","rgb(37, 99, 235)");
});

test("a style-only reply reuses the saved exercise without changing the original", async ({page}) => {
  const change = message(block(JSON.stringify({restyle:{accent:"#2563eb",radius:4,fontSize:19}})),2);
  await load(page,[template("gap-buttons",[gap]), change]);
  const cards = page.locator(".chat-exercise");
  const firstWord = cards.last().locator(".exercise-options .ui-chip").first();
  await expect(firstWord).toHaveCSS("border-radius","4px");
  await expect(firstWord).toHaveCSS("background-color","rgb(37, 99, 235)");
  await expect(firstWord).toHaveCSS("font-size","19px");
  await cards.last().getByRole("button",{name:"do",exact:true}).click();
  await checkButton(cards.last()).click();
  await expect(cards.last().getByText("1 of 1 correct")).toBeVisible();
  await cards.first().getByRole("button",{name:"Open"}).click();
  await expect(cards.first().locator(".exercise-options .ui-chip").first()).not.toHaveCSS("border-radius","4px");
});

test("buttons insert the word and show a review only after an explicit request", async ({page}) => {
  await load(page, [template("gap-buttons", [gap])]);
  const card = page.locator(".chat-exercise");
  await expect(card.locator(".exercise-options button")).toHaveCount(3);
  await card.getByRole("button", {name:"make",exact:true}).click();
  await expect(card.locator(".exercise-gap")).toHaveText("make");
  await expect(card.locator("[data-mark]")).toHaveCount(0);
  await checkButton(card).click();
  await expect(card.getByText("Try again")).toBeVisible();
  await card.getByRole("button", {name:"do",exact:true}).click();
  await expect(card.locator(".exercise-gap")).toHaveText("do");
  await expect(card.locator("[data-mark]")).toHaveCount(0);
  await expect(card.getByRole("button", {name:"Review answers"})).toHaveCount(0);
  await checkButton(card).click();
  await expect(card.getByText("1 of 1 correct")).toBeVisible();
  await expect(card.locator(".exercise-answer")).toHaveCount(0);
  await card.getByRole("button", {name:"Review answers"}).click();
  await expect(card.locator(".exercise-answer div")).toHaveText("1. I always ___ my best. → do");
  await card.getByRole("button", {name:"make",exact:true}).click();
  await expect(card.locator(".exercise-answer")).toHaveCount(0);
});

test("typing and Enter never grade or submit, even for an accepted alternative", async ({page}) => {
  await load(page, [template("gap-input", [{prompt:"Let’s ___ a break.", answer:"take", accept:["have"], hint:"перерыв"}])]);
  const card = page.locator(".chat-exercise");
  const field = card.getByRole("textbox");
  await field.fill("   ");
  await expect(checkButton(card)).toBeDisabled();
  await field.fill("make");
  await field.press("Enter");
  await expect(card.locator("[data-mark]")).toHaveCount(0);
  await checkButton(card).click();
  await expect(card.getByText("Try again")).toBeVisible();
  await field.fill(" HAVE ");
  await field.press("Enter");
  await expect(card.locator("[data-mark]")).toHaveCount(0);
  await expect(card.getByText("0 of 1 correct")).toBeVisible();
  await checkButton(card).click();
  await expect(card.getByText("1 of 1 correct")).toBeVisible();
  await expect(page.locator(".ai-chat-message.user")).toHaveCount(0);
});

test("requested immediate feedback stays in its own section and never spends an attempt per letter", async ({page}) => {
  const task = {sections:[
    {template:"gap-input", immediateFeedback:true, maxAttempts:1, items:[gap]},
    {template:"gap-buttons", immediateFeedback:true, items:[gap]},
    {immediateFeedback:true, fields:[
      {type:"input",label:"Past of go",answer:"went"},
      {type:"text",text:"Irregular verb.",when:1},
      {type:"choice",label:"Past of do",options:["did","does"],answer:"did"},
    ]},
    {template:"gap-input", items:[gap]},
  ]};
  await load(page,[message(block(JSON.stringify(task)))]);
  const sections = page.locator(".exercise-section");
  const typed = sections.first();
  const input = typed.getByRole("textbox");
  await input.pressSequentially("d");
  await expect(input).toHaveAttribute("data-mark","no");
  await expect(typed.getByText("0 of 1 attempts used")).toBeVisible();
  await input.pressSequentially("o");
  await expect(typed.getByText("1 of 1 correct")).toBeVisible();
  await input.fill("make");
  await input.blur();
  await expect(input).toBeDisabled();
  const buttons = sections.nth(1);
  await buttons.getByRole("button",{name:"do",exact:true}).click();
  await expect(buttons.getByText("1 of 1 correct")).toBeVisible();
  const form = sections.nth(2);
  await form.getByRole("textbox").fill("goed");
  await expect(form.getByText("Try again.")).toBeVisible();
  await expect(form.getByText("Irregular verb.")).toHaveCount(0);
  await form.getByRole("button",{name:"did",exact:true}).click();
  await expect(form.getByText("Irregular verb.")).toBeVisible();
  await expect(form.getByText("Correct")).toBeVisible();
  await sections.last().getByRole("textbox").fill("do");
  await expect(sections.last().locator("[data-mark]")).toHaveCount(0);
  await expect(checkButton(page.locator(".chat-exercise"))).toHaveCount(1);
  await checkButton(sections.last()).click();
  await expect(sections.last().getByText("1 of 1 correct")).toBeVisible();
});

test("placed translations stay neutral until Check and mistakes can be returned or replaced", async ({page}) => {
  const pairs = [{prompt:"hold off",answer:"отложить"},{prompt:"point out",answer:"указать"}];
  await load(page, [template("match-translations", pairs)]);
  const card = page.locator(".chat-exercise");
  const word = card.getByRole("button", {name:"указать",exact:true});
  const other = card.getByRole("button", {name:"отложить",exact:true});
  const slot = card.locator(".exercise-target").first();
  const last = card.locator(".exercise-target").last();
  for (const theme of ["dark","light"] as const) {
    await page.emulateMedia({ colorScheme:theme, reducedMotion:"reduce" });
    await expect(page.locator("html")).toHaveAttribute("data-theme",theme);
    await word.click();
    await expect(word).toHaveAttribute("aria-pressed","true");
    const color = await word.evaluate(el=>getComputedStyle(el).color);
    await slot.click();
    await expect(slot).toHaveText("указать");
    await expect(checkButton(card)).toBeDisabled();
    await other.click();
    await last.click();
    await expect(card.locator("[data-mark]")).toHaveCount(0);
    await checkButton(card).click();
    await expect(slot).toHaveAttribute("data-mark","no");
    await expect(slot).not.toHaveCSS("color",color);
    await slot.click();
    await expect(word).toBeEnabled();
    await expect(checkButton(card)).toBeDisabled();
    await word.click();
    await last.click();
    await other.click();
    await slot.click();
    await expect(card.locator("[data-mark]")).toHaveCount(0);
    await checkButton(card).click();
    await expect(card.getByText("2 of 2 correct")).toBeVisible();
    await expect(slot).toBeDisabled();
    await card.getByRole("button",{name:"Restart"}).click();
  }
});

test("match ten translations using full-row drop targets, touch, keyboard and pages", async ({ page, isMobile }) => {
  const pairs = ["favor", "break", "mistake", "choice", "habit", "goal", "promise", "reason", "skill", "chance"]
    .map((prompt,i) => ({ prompt, answer: ["услуга","перерыв","ошибка","выбор","привычка","цель","обещание","причина","навык","шанс"][i] }));
  await load(page, [template("match-translations", pairs)]);
  const card = page.locator(".chat-exercise");
  const word = (i: number) => card.getByRole("button", { name:pairs[i].answer, exact:true });
  const slot = (i: number) => card.locator(".exercise-target").nth(i);
  await expect(slot(4)).toBeVisible();
  await expect(slot(5)).toHaveCount(0);
  await word(2).dragTo(slot(0));
  await expect(slot(0)).toHaveText("ошибка");
  await expect(word(2)).toBeDisabled();
  if (isMobile) {
    await touchDrag(page, word(0), slot(0));
  } else {
    await word(0).dragTo(card.getByText("favor",{exact:true}));
  }
  await expect(slot(0)).toContainText("услуга");
  await expect(word(0)).toBeDisabled();
  await expect(word(2)).toBeEnabled();
  await word(1).press("Enter");
  await slot(1).press("Enter");
  for (const i of [2,3,4]) {
    await word(i).click();
    await slot(i).click();
  }
  await expect(card.getByText("0 of 10 correct")).toBeVisible();
  await card.getByRole("button",{name:"Next"}).click();
  await slot(0).click();
  await word(5).click();
  await expect(checkButton(card)).toBeDisabled();
  await card.getByRole("button",{name:"Previous"}).click();
  await expect(slot(0)).toContainText("услуга");
  await expect(slot(0)).toBeEnabled();
  await checkButton(card).click();
  await expect(card.getByText("5 of 10 correct")).toBeVisible();
  await card.getByRole("button",{name:"Next"}).click();
  await expect(slot(0)).toHaveText("цель");
  await expect(slot(0)).toBeEnabled();
  await expect(card.locator("[data-mark]")).toHaveCount(0);
  await card.getByRole("button",{name:"Restart"}).click();
  await expect(card.getByText("0 of 10 correct")).toBeVisible();
  expect(await card.evaluate(el=>el.scrollWidth <= el.clientWidth)).toBe(true);
});

test("template strings stay text and malformed templates cannot fall back to code", async ({ page }) => {
  const attacks:string[] = [];
  page.on("request", r=>{ if(r.url().includes("template-probe")) attacks.push(r.url()); });
  const unsafe = '<img src="/template-probe">';
  await load(page, [template("gap-buttons", [{...gap, script:"bad()"}]),
    {...template("gap-input", [{prompt:unsafe+" ___", answer:"do"}]),id:"msg-2",sequence:2,clientMessageId:"turn-2"}]);
  const cards = page.locator(".chat-exercise");
  await expect(cards.last().getByRole("textbox")).toBeVisible();
  await expect(cards.last()).toContainText(unsafe);
  await expect(cards.last().locator("img")).toHaveCount(0);
  await cards.first().getByRole("button",{name:"Open"}).click();
  await expect(cards.first().getByRole("alert")).toBeVisible();
  expect(attacks).toEqual([]);
});

const sentences = [
  { prompt:"Как часто ты ходишь в спортзал?", parts:["How often","do","you","go","to the gym"], end:"?", hint:"Начни с How often do." },
  { prompt:"Я ещё не закончил работу.", parts:["I","haven’t","finished","work","yet"], end:".",
    accept:[["I","haven’t","yet","finished","work"]] },
  { prompt:"Я знаю, что знаю.", parts:["I","know","I","know"], end:"." },
];

test("sentence builder waits for Check after assembly and reordering, preserving partial work", async ({page,isMobile}) => {
  await load(page,[template("build-sentence",sentences)]);
  const card = page.locator(".chat-exercise");
  const tray = card.locator(".sentence-tray");
  const bank = card.locator(".sentence-bank");
  const chip = (name:string) => bank.getByRole("button",{name,exact:true});
  await expect(bank.locator("button")).toHaveCount(5);
  await expect(card.getByText(sentences[0].prompt)).toBeVisible();
  if (isMobile) await touchDrag(page, chip("How often"), tray);
  else await chip("How often").dragTo(tray);
  await expect(tray.locator("button")).toHaveCount(1);
  await expect(checkButton(card)).toBeDisabled();
  await expect(card.getByRole("button",{name:"Review answers"})).toHaveCount(0);
  await card.getByRole("button",{name:"Next"}).click();
  await card.getByRole("button",{name:"Previous"}).click();
  await expect(chip("How often")).toBeDisabled();
  for (const word of ["you","do","go","to the gym"]) await chip(word).click();
  await expect(card.getByText(sentences[0].hint!)).toHaveCount(0);
  await expect(card.locator("[data-mark]")).toHaveCount(0);
  await checkButton(card).click();
  await expect(card.getByText(sentences[0].hint!)).toBeVisible();
  await tray.getByRole("button",{name:"do",exact:true}).dragTo(tray.getByRole("button",{name:"you",exact:true}),
    {targetPosition:{x:3,y:12}});
  await expect(card.locator("[data-mark]")).toHaveCount(0);
  await checkButton(card).click();
  await expect(card.getByText("1 of 3 correct")).toBeVisible();
  await card.getByRole("button",{name:"Review answers"}).click();
  await expect(card.locator(".exercise-answer div")).toHaveText("1. Как часто ты ходишь в спортзал? → How often do you go to the gym?");
  const last = tray.getByRole("button",{name:"to the gym"});
  if (isMobile) await last.tap();
  else await last.dragTo(bank);
  await expect(chip("to the gym")).toBeEnabled();
  await expect(card.locator(".exercise-answer")).toHaveCount(0);
  await expect(card.getByText("0 of 3 correct")).toBeVisible();
  await chip("to the gym").press("Enter");
  await checkButton(card).click();
  await card.getByRole("button",{name:"Next"}).click();
  for (const word of sentences[1].accept![0]) await chip(word).click();
  await expect(card.getByText("1 of 3 correct")).toBeVisible();
  await checkButton(card).click();
  await expect(card.getByText("2 of 3 correct")).toBeVisible();
  await card.getByRole("button",{name:"Next"}).click();
  for (const word of sentences[2].parts) await bank.getByRole("button",{name:word,exact:true,disabled:false}).first().click();
  await checkButton(card).click();
  await expect(card.getByText("3 of 3 correct")).toBeVisible();
  await card.getByRole("button",{name:"Restart"}).click();
  await expect(card.getByText("0 of 3 correct")).toBeVisible();
  await expect(tray.locator("button")).toHaveCount(0);
  expect(await card.evaluate(el=>el.scrollWidth <= el.clientWidth)).toBe(true);
});

test("a touch tap returns a word even when the browser omits the compatibility click", async ({page,isMobile}) => {
  test.skip(!isMobile,"Touch input only");
  await load(page,[template("build-sentence",[sentences[0]])]);
  const card = page.locator(".chat-exercise");
  const word = card.locator(".sentence-bank").getByRole("button",{name:"How often"});
  await word.tap();
  const chosen = card.locator(".sentence-tray").getByRole("button",{name:"How often"});
  await expect(chosen).toBeVisible();
  await chosen.evaluate(button => button.addEventListener("click", e => e.stopPropagation(), {once:true}));
  await chosen.tap();
  await expect(word).toBeEnabled();
  await expect(chosen).toHaveCount(0);
});

test("accepted word order keeps its capitalization in the tray, feedback and preview", async ({page}) => {
  const prompt = "Вчера она ушла.";
  await load(page,[template("build-sentence", [{
    prompt, parts:["She","left","yesterday"], end:".", accept:[["Yesterday","she","left"]],
  }])]);
  const card = page.locator(".chat-exercise");
  const bank = card.locator(".sentence-bank");
  for (const name of ["yesterday","She","left"]) await bank.getByRole("button",{name,exact:true}).click();
  await expect(card.locator(".sentence-tray button")).toHaveText(["yesterday","She","left"]);
  await checkButton(card).click();
  await expect(card.locator(".sentence-tray button")).toHaveText(["Yesterday","she","left"]);
  await expect(card.locator(".sentence-feedback")).toContainText("Yesterday she left.");
  await card.getByRole("button",{name:"Review answers"}).click();
  await expect(card.locator(".exercise-answer div")).toHaveText("1. " + prompt + " → Yesterday she left.");
});

test("sentence builder is available as an editable request", async ({page}) => {
  await load(page,[]);
  await page.getByRole("button",{name:"Exercises",exact:true}).click();
  await page.getByRole("button",{name:"Build a sentence"}).click();
  await expect(page.locator(".ai-chat-composer textarea")).toHaveValue(/rearrange/i);
  await expect(page.locator(".ai-chat-message")).toHaveCount(0);
});

const flashcard = {
  prompt:"departure", transcription:"/dɪˈpɑːtʃə/", answer:"отправление, вылет",
  example:"Our departure was delayed by an hour.",
};

test("flashcards insert an editable request and keep the learner's draft", async ({page}) => {
  await load(page,[]);
  const draft = page.locator(".ai-chat-composer textarea");
  await draft.fill("10 airport words");
  await page.getByRole("button",{name:"Exercises",exact:true}).click();
  await page.getByRole("button",{name:"Flashcards",exact:true}).click();
  await expect(draft).toHaveValue(/flashcards[\s\S]*10 airport words/i);
  await expect(page.locator(".ai-chat-message")).toHaveCount(0);
});

test("one square flashcard flips both ways without grading, layout shift or a worker", async ({page,isMobile}) => {
  await page.addInitScript(() => { Object.defineProperty(window, "Worker", { value: undefined }); });
  await page.emulateMedia({reducedMotion:"no-preference"});
  await load(page,[template("flashcards",[flashcard])]);
  const region = page.locator(".chat-exercise");
  const card = region.getByRole("button",{name:/Flip card/});
  await expect(card).toHaveAccessibleName(/departure.*dɪ/);
  await expect(card).not.toHaveAccessibleName(/вылет/);
  await expect(region.locator("progress, .exercise-pages, .exercise-footer, .exercise-surface")).toHaveCount(0);
  const front = card.locator(".flashcard-face").first();
  await expect(front).toHaveCSS("transition-property",/transform/);
  const box = (await card.boundingBox())!;
  expect(Math.abs(box.width - box.height)).toBeLessThan(1);
  if (isMobile) await card.tap();
  else await card.press("Enter");
  await expect(card).toHaveAccessibleName(/вылет.*Our departure/);
  await expect(card).toHaveAttribute("aria-pressed","true");
  await expect(front).toHaveCSS("transform",/^matrix(3d)?\(-1,/);
  expect((await card.boundingBox())!.height).toBeCloseTo(box.height);
  await card.press("Space");
  await expect(card).toHaveAccessibleName(/departure.*dɪ/);
  await expect(card).toHaveAttribute("aria-pressed","false");
});

test("flashcards reset on page change, honor reduced motion and stay local", async ({page}) => {
  await page.emulateMedia({reducedMotion:"reduce"});
  const items = Array.from({length:10},(_,i)=>({...flashcard,prompt:"Word "+(i+1),answer:"Translation "+(i+1)}));
  await load(page,[template("flashcards",items)]);
  const region = page.locator(".chat-exercise");
  const card = region.getByRole("button",{name:/Flip card/});
  const next = region.getByRole("button",{name:"Next"});
  const previous = region.getByRole("button",{name:"Previous"});
  await expect(previous).toBeDisabled();
  await expect(card.locator(".flashcard-face").first()).toHaveCSS("transition-property","none");
  for (let i=1;i<=10;i++) {
    await expect(region.getByText(i+" / 10",{exact:true})).toBeVisible();
    await expect(card).toHaveAccessibleName(new RegExp("^Word "+i+" "));
    await card.click();
    await expect(card).toHaveAccessibleName(new RegExp("^Translation "+i+" "));
    if (i<10) await next.click();
  }
  await expect(next).toHaveCount(0);
  await expect(region.locator(".exercise-pages button")).toHaveCount(1);
  await expect(checkButton(region)).toHaveCount(0);
  await card.click();
  await expect(card).toHaveAccessibleName(/^Word 10 /);
  await previous.click();
  await expect(card).toHaveAccessibleName(/^Word 9 /);
  await next.click();
  await expect(card).toHaveAccessibleName(/^Word 10 /);
  await expect(next).toHaveCount(0);
  await region.getByRole("button",{name:"Restart"}).click();
  await expect(card).toHaveAccessibleName(/^Word 1 /);
  await expect(previous).toBeDisabled();
  await expect(page.locator(".ai-chat-message")).toHaveCount(1);
});

test("long phrases wrap and keep the full answer on a narrow phone", async ({page}) => {
  await page.setViewportSize({width:320,height:710});
  const parts = ["Although we left early,", "we had to wait", "at the station", "for almost an hour",
    "because our train", "was delayed by heavy snow"];
  const phrase = parts.join(" ") + ".";
  const prompt = "Хотя мы вышли рано, нам пришлось ждать на станции почти час, потому что поезд задержался из-за сильного снегопада.";
  await load(page,[template("flashcards",[{prompt:phrase, answer:prompt}]),
    message(block(JSON.stringify({template:"build-sentence",items:[{prompt,parts,end:"."}]})),2)]);
  const cards = page.locator(".chat-exercise");
  const builder = cards.last();
  for (const name of parts) await builder.locator(".sentence-bank").getByRole("button",{name,exact:true}).click();
  await checkButton(builder).click();
  await expect(builder.getByText("1 of 1 correct")).toBeVisible();
  await builder.getByRole("button",{name:"Review answers"}).click();
  await expect(builder.locator(".exercise-answer div")).toHaveText("1. "+prompt+" → "+phrase);
  expect(await builder.evaluate(el=>el.scrollWidth <= el.clientWidth+1)).toBe(true);
  await cards.first().getByRole("button",{name:"Open"}).click();
  const card = cards.first().locator(".exercise-flashcard");
  await expect(card).toHaveAccessibleName(phrase+" Flip card");
  await card.click();
  await expect(card).toHaveAccessibleName(prompt+" Flip card");
  // Perspective can extend the projected bounds while the card is turning.
  await expect(card.locator(".flashcard-back")).toHaveCSS("transform",/^matrix\(1,/);
  expect(await card.evaluate(el=>el.scrollWidth <= el.clientWidth+1 && el.scrollHeight <= el.clientHeight+1)).toBe(true);
});

test("flashcards keep long text readable on narrow screens with custom styles", async ({page}) => {
  await page.setViewportSize({width:320,height:680});
  const item = {prompt:"<b>travel</b>",answer:"отправление".repeat(7),example:"Long example. ".repeat(12).trim()};
  const change = message(block(JSON.stringify({restyle:{accent:"#2563eb",radius:8,fontSize:22}})),2);
  await load(page,[template("flashcards",[item]),change]);
  const card = page.locator(".exercise-flashcard");
  await expect(card).toHaveAccessibleName(/<b>travel<\/b>/);
  await expect(card.locator("b")).toHaveCount(0);
  await expect(card).toHaveCSS("border-radius","8px");
  expect(await card.evaluate(el=>el.scrollHeight <= el.clientHeight+1)).toBe(true);
  const faces = card.locator(".flashcard-face");
  await expect(faces.first()).toHaveCSS("font-size","22px");
  for (const face of await faces.all()) {
    expect(await face.evaluate(el=>el.scrollWidth <= el.clientWidth+1 && el.scrollHeight <= el.clientHeight+1)).toBe(true);
  }
  expect(await card.evaluate(el=>el.getBoundingClientRect().right<=innerWidth)).toBe(true);
});

test("short dropdowns use the whole row and typed questions share a footer below the hints", async ({page,isMobile}) => {
  const typed = message(block(JSON.stringify({template:"gap-input",items:[{
    prompt:"Yesterday I ___ to the cinema.",answer:"went",hint:"Use the past tense.",
  }]})),2);
  await load(page,[template("gap-select",[{...gap,prompt:"I always ___ my best at school."}]),typed]);
  const cards = page.locator(".chat-exercise");
  const check = checkButton(cards.last());
  const hint = cards.last().getByText("Use the past tense.");
  await expect(check).toBeVisible();
  await expect(hint).toBeVisible();
  expect((await check.boundingBox())!.y).toBeGreaterThan((await hint.boundingBox())!.y);
  await cards.first().getByRole("button",{name:"Open"}).click();
  const line = cards.first().locator(".exercise-line");
  await expect(line.getByRole("combobox")).toBeVisible();
  if (!isMobile) {
    expect((await line.boundingBox())!.height).toBeLessThan((await line.getByRole("combobox").boundingBox())!.height+10);
  }
  expect(await line.evaluate(el=>el.scrollWidth <= el.clientWidth+1)).toBe(true);
});

test("the jump action floats near the bottom while scrolling through a past exercise", async ({page}) => {
  const history = Array.from({length:12},(_,i)=>message("Example number "+i+".",i+2));
  const latest = message(block(JSON.stringify({template:"gap-select",items:[gap]})),14);
  await load(page,[template("gap-select",Array(6).fill(gap)),...history,latest]);
  const exercise = page.locator(".chat-exercise").first();
  await exercise.getByRole("button",{name:"Open"}).click();
  const jump = page.locator(".ai-chat-jump-latest");
  await expect(jump).toBeVisible();
  const log = page.getByRole("log");
  const rect = (await log.boundingBox())!;
  const button = (await jump.boundingBox())!;
  const bottomGap = rect.y + rect.height - button.y - button.height;
  expect(bottomGap).toBeGreaterThanOrEqual(0);
  expect(bottomGap).toBeLessThan(16);
  const top = (await exercise.boundingBox())!.y;
  await log.evaluate(el => { el.scrollTop += 100; });
  await expect.poll(async () => (await exercise.boundingBox())!.y).toBeLessThan(top);
  const after = (await jump.boundingBox())!;
  expect(after.y + after.height / 2).toBeCloseTo(button.y + button.height / 2, 0);
  await jump.click();
  await expect(jump).toBeHidden();
  await expect(page.getByRole("article").last()).toBeInViewport();
});

test("translations keep visible drop zones and wrap long labels on a narrow phone", async ({page}) => {
  await page.setViewportSize({width:320,height:710});
  const pairs=[{prompt:"boarding pass",answer:"посадочный талон"},{prompt:"departure gate",answer:"выход на посадку"},
    {prompt:"luggage",answer:"багаж"}];
  await load(page,[template("match-translations",pairs)]);
  const card = page.locator(".chat-exercise");
  const slot = card.locator(".exercise-target").first();
  await expect(slot).toHaveCSS("border-top-style","dashed");
  await expect(slot).toHaveCSS("border-top-width","1px");
  await slot.press("Space");
  await expect(slot).toHaveAttribute("aria-pressed","true");
  await expect(slot).not.toHaveCSS("box-shadow","none");
  await slot.press("Escape");
  await expect(slot).toHaveAttribute("aria-pressed","false");
  await card.getByRole("button",{name:"посадочный талон",exact:true}).click();
  await slot.click();
  await expect(slot).toContainText("посадочный талон");
  await expect(slot).toHaveCSS("border-top-style","solid");
  expect(await card.evaluate(el=>[el,...el.querySelectorAll("button")].every(node=>node.scrollWidth<=node.clientWidth+1))).toBe(true);
});

test("the builder animates the moved word only when motion is enabled", async ({page}) => {
  await page.emulateMedia({reducedMotion:"no-preference"});
  await load(page,[template("build-sentence",[sentences[0]])]);
  const piece = page.locator(".sentence-bank").getByRole("button",{name:"How often"});
  const tray = page.locator(".sentence-tray");
  await expect(piece).toBeVisible();
  // Observe the animation when React commits, independent of how fast the runner takes its next step.
  await tray.evaluate(el=>{
    const observer = new MutationObserver(()=>{
      const chip = el.querySelector("button");
      if (chip) el.dataset.motion = String(chip.getAnimations().some(a=>a instanceof Animation && !(a instanceof CSSTransition)));
    });
    observer.observe(el,{childList:true});
  });
  await piece.click();
  await expect(tray).toHaveAttribute("data-motion","true");
  await page.emulateMedia({reducedMotion:"reduce"});
  await tray.getByRole("button",{name:"How often"}).click();
  await piece.click();
  await expect(tray).toHaveAttribute("data-motion","false");
});

test("a saved glare template tolerates extra metadata and still scores every answer", async ({page}) => {
  const items = Array.from({length:6}, (_, i) => ({prompt:"The ___ was intense. " + i,answer:"glare"}));
  await load(page,[message(block(JSON.stringify({template:"gap-input",items,answer:"Exercise notes"})))]);
  const card = page.locator(".chat-exercise");
  await expect(card.getByRole("textbox")).toHaveCount(6);
  await expect(card).not.toContainText("Exercise notes");
  await expect(checkButton(card)).toHaveCount(1);
  for (const field of await card.getByRole("textbox").all()) await field.fill("glare");
  await expect(card.getByText("0 of 6 correct")).toBeVisible();
  await checkButton(card).click();
  await expect(card.getByText("6 of 6 correct")).toBeVisible();
  await expect(card.getByRole("alert")).toHaveCount(0);
});

test("extended questions reveal hints on checked misses, reset independently and review visible fields only", async ({page}) => {
  const task = {template:"gap-input", maxAttempts:3, fields:[{type:"scale", label:"Confidence"}], items:[
    {prompt:"She ___ at him yesterday.",answer:"glared",fields:[
      {type:"reveal", label:"Translation",text:"Вчера она сердито посмотрела на него."},
      {type:"text",when:"wrong",text:"Look at the time marker."},
      {type:"input",when:"wrong",label:"Why?"},
      {type:"text",when:3,text:"Add d to glare."},
      {type:"text",when:"correct",text:"Past simple."},
    ]},
    {prompt:"There was a ___ on the glass.",answer:"glare"},
  ]};
  await load(page,[message(block(JSON.stringify(task)))]);
  const card = page.locator(".chat-exercise");
  const row = card.getByRole("listitem").first();
  const field = row.getByRole("textbox").first();
  const translation = row.getByText("Вчера она сердито посмотрела на него.");
  await expect(translation).toBeHidden();
  await row.getByText("Translation").click();
  await expect(translation).toBeVisible();
  await card.getByRole("listitem").last().getByRole("textbox").fill("glare");
  await row.getByRole("button",{name:"4",exact:true}).click();
  await field.fill("glare");
  await expect(row.getByText("0 of 3 attempts used")).toBeVisible();
  await field.press("Enter");
  await expect(row.getByText("Look at the time marker.")).toHaveCount(0);
  await checkButton(card).click();
  await expect(row.getByText("Look at the time marker.")).toBeVisible();
  await expect(checkButton(card)).toHaveCount(0);
  await expect(row.getByText("1 of 3 attempts used")).toBeVisible();
  await row.getByLabel("Why?").fill("a guess");
  await card.getByRole("button",{name:"Review answers"}).click();
  await expect(card.locator(".exercise-answer div")).toHaveText("1. She ___ at him yesterday. → glare\n1. Why? → a guess\n2. There was a ___ on the glass. → glare");
  await field.fill("glaring");
  await expect(card.locator(".exercise-answer")).toHaveCount(0);
  await expect(row.getByLabel("Why?")).toHaveCount(0);
  await checkButton(card).click();
  await expect(row.getByText("Add d to glare.")).toHaveCount(0);
  await field.fill("glares");
  await checkButton(card).click();
  await expect(row.getByText("Add d to glare.")).toBeVisible();
  await expect(field).toBeDisabled();
  await row.getByRole("button",{name:"Retry this item"}).click();
  await expect(field).toHaveValue("");
  await expect(row.getByText("Add d to glare.")).toHaveCount(0);
  await field.fill("glared");
  await expect(row.getByText("Past simple.")).toHaveCount(0);
  await checkButton(card).click();
  await expect(row.getByText("Past simple.")).toBeVisible();
  await expect(card.getByText("2 of 2 correct")).toBeVisible();
  await card.getByRole("button",{name:"Review answers"}).click();
  await expect(card.locator(".exercise-answer div")).not.toContainText("a guess");
});

test("one Check covers visible keyed fields and only spends attempts on changed answers", async ({page}) => {
  const task = {template:"gap-buttons", maxAttempts:2, items:[{...gap,fields:[
    {type:"input",label:"Past of do",answer:"did"},
    {type:"choice",label:"Third person",options:["does","do"],answer:"does",when:"wrong"},
  ]},gap]};
  await load(page,[message(block(JSON.stringify(task)))]);
  const card = page.locator(".chat-exercise");
  const row = card.getByRole("listitem").first();
  const other = card.getByRole("listitem").last();
  await row.getByRole("button",{name:"make",exact:true}).click();
  await other.getByRole("button",{name:"take",exact:true}).click();
  await expect(checkButton(card)).toBeDisabled();
  await row.getByLabel("Past of do").fill("did");
  await expect(card.locator("[data-mark]")).toHaveCount(0);
  await checkButton(card).click();
  await expect(row.getByLabel("Past of do")).toHaveAttribute("data-mark","yes");
  await expect(checkButton(card)).toBeDisabled();
  const choice = row.getByRole("button",{name:"does",exact:true});
  await choice.click();
  await expect(choice).not.toHaveAttribute("data-mark");
  await other.getByRole("button",{name:"do",exact:true}).click();
  await checkButton(card).click();
  await expect(choice).toHaveAttribute("data-mark","yes");
  await expect(row.getByText("1 of 2 attempts used")).toBeVisible();
  await expect(card.getByText("1 of 2 correct")).toBeVisible();
  await row.locator(".exercise-options").getByRole("button",{name:"do",exact:true}).click();
  await expect(choice).toHaveCount(0);
  await checkButton(card).click();
  await expect(card.getByText("2 of 2 correct")).toBeVisible();
});

test("mixes a flashcard, standalone controls and a gap in one saved activity without a worker", async ({page}) => {
  await page.setViewportSize({width:320,height:710});
  await page.addInitScript(() => { Object.defineProperty(window,"Worker",{value:undefined}); });
  const task = {title:"Light and looks",sections:[
    {template:"flashcards",items:[{prompt:"glare",answer:"слепящий свет"}]},
    {title:"Your turn",fields:[
      {type:"text",text:"<strong>Plain text</strong>"},
      {type:"choice",label:"Which is stronger?",options:["look","glare"],answer:"glare"},
      {type:"input",label:"Use it in a sentence."},
      {type:"scale",label:"Confidence",max:5},
    ]},
    {template:"gap-buttons", items:[gap]},
  ]};
  await load(page,[message(block(JSON.stringify(task)))]);
  const card = page.locator(".chat-exercise");
  await expect(card.getByText("Light and looks")).toBeVisible();
  const sections = card.locator(".exercise-section");
  await expect(sections).toHaveCount(3);
  await sections.first().getByRole("button").click();
  await expect(sections.first().getByRole("button")).toHaveAttribute("aria-pressed","true");
  const form = sections.nth(1);
  await expect(form.locator(".exercise-note")).toHaveText("<strong>Plain text</strong>");
  await expect(form.locator(".exercise-note strong")).toHaveCount(0);
  await form.getByRole("button",{name:"look",exact:true}).click();
  await expect(form.locator("[data-mark]")).toHaveCount(0);
  await checkButton(form).click();
  await expect(form.getByText("Try again.")).toBeVisible();
  await form.getByRole("button",{name:"glare",exact:true}).click();
  await expect(form.locator("[data-mark]")).toHaveCount(0);
  await checkButton(form).click();
  await expect(form.getByText("Correct")).toBeVisible();
  await form.getByRole("textbox").fill("She glared.");
  await form.getByRole("button",{name:"4"}).click();
  await form.getByRole("button",{name:"Review answers"}).click();
  await expect(form.locator(".exercise-answer div")).toHaveText("1. Which is stronger? → glare\n2. Use it in a sentence. → She glared.");
  await form.getByRole("textbox").fill("He glared.");
  await expect(form.locator(".exercise-answer")).toHaveCount(0);
  await sections.last().getByRole("button",{name:"do",exact:true}).click();
  await checkButton(sections.last()).click();
  await expect(sections.last().getByText("1 of 1 correct")).toBeVisible();
  expect(await card.evaluate(el=>el.scrollWidth <= el.clientWidth+1)).toBe(true);
  await card.getByRole("button",{name:"Restart"}).click();
  await expect(form.getByRole("textbox")).toHaveValue("");
  await expect(sections.first().getByRole("button")).toHaveAttribute("aria-pressed","false");
  await expect(form.getByRole("button",{name:"4"})).toHaveAttribute("aria-pressed","false");
});

test("the picker offers ideas and editable changes without sending the draft", async ({page}) => {
  await load(page,[template("gap-buttons",[gap])]);
  const draft = page.locator(".ai-chat-composer textarea");
  await draft.fill("Add hints after two tries.");
  const open = page.getByRole("button",{name:"Exercises",exact:true});
  await open.click();
  await page.getByRole("button",{name:"Change the last exercise"}).click();
  await expect(draft).toHaveValue(/Keep the last exercise[\s\S]*Add hints after two tries\./);
  await open.click();
  await page.getByRole("button",{name:"Suggest an exercise"}).click();
  await expect(draft).toHaveValue(/^Suggest a few interactive exercises[\s\S]*Add hints after two tries\./);
  await expect(page.locator(".ai-chat-message.user")).toHaveCount(0);
});

test("a learner can use named details and keyed fields without a template", async ({page}) => {
  const task = {sections:[
    {fields:{"Pronunciation":"/ɡleə/","Unusual usage":"a glare of publicity"}},
    {fields:[{type:"input",label:"Past of go",answer:"went"},
      {type:"text",text:"Irregular verb.",when:"wrong"},
      {type:"text",text:"Great!",when:"correct"}]},
  ]};
  await load(page,[message(block(JSON.stringify(task)))]);
  const card = page.locator(".chat-exercise");
  await expect(card.getByText("a glare of publicity")).toBeHidden();
  await card.getByText("Unusual usage").click();
  await expect(card.getByText("a glare of publicity")).toBeVisible();
  const field = card.getByLabel("Past of go");
  await field.fill("goed");
  await field.press("Enter");
  await expect(card.getByText("Irregular verb.")).toHaveCount(0);
  await checkButton(card).click();
  await expect(card.getByText("Irregular verb.")).toBeVisible();
  await field.fill("went");
  await expect(card.getByText("Great!")).toHaveCount(0);
  await checkButton(card).click();
  await expect(card.getByText("Irregular verb.")).toHaveCount(0);
  await expect(card.getByText("Great!")).toBeVisible();
  await card.getByRole("button",{name:"Review answers"}).click();
  await expect(card.locator(".exercise-answer div")).toHaveText("1. Past of go → went");
});
