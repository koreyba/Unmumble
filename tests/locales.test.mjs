import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const directory = new URL("../locales/", import.meta.url);
async function read(file) {
  const json = await readFile(new URL(file, directory), "utf8");
  const catalog = JSON.parse(json);
  const object = ts.parseJsonText(file, json).statements[0]?.expression;
  assert.ok(object && ts.isObjectLiteralExpression(object), file);
  assert.equal(object.properties.length, Object.keys(catalog).length, file + " has duplicate keys");
  return catalog;
}
const variables = text => (text.match(/\{[a-zA-Z]\w*\}/g) ?? []).sort();

function checkCatalog(english, catalog) {
  assert.ok(catalog && typeof catalog === "object" && !Array.isArray(catalog));
  assert.deepEqual(Object.keys(catalog).sort(), Object.keys(english).sort(), "Missing or unexpected keys");
  for (const [id, source] of Object.entries(english)) {
    assert.ok(id.trim() && typeof catalog[id] === "string" && catalog[id].trim(), "Empty translation: " + id);
    assert.deepEqual(variables(catalog[id]), variables(source), "Mismatched variables: " + id);
  }
}

test("equal counts cannot hide a missing label, blank value or lost variable", () => {
  const en = { title: "Hi {name}" };
  for (const invalid of [{ other: "Hi {name}" }, { title: " " }, { title: "Hi {user}" }]) {
    assert.throws(() => checkCatalog(en, invalid));
  }
});

test("each released catalog matches the English source", async t => {
  const english = await read("en.json");
  assert.ok(Object.keys(english).length);
  // These labels have identical spelling in the corresponding languages.
  const identical = {
    de: ["chat.voiceAuto", "chat.chats", "nav.beta", "nav.videos", "feedback.open", "feedback.screenshot", "theme.system"],
    es: ["chat.voiceAuto", "chat.chats", "nav.beta", "repeat.daysShort"],
    fr: ["chat.voiceAuto", "filters.source", "phrase.options", "trainer.accent", "chat.message", "chat.messages"],
    it: ["chat.voiceAuto", "nav.beta", "settings.account"],
    pl: ["chat.voiceAuto", "nav.beta", "repeat.daysShort"],
    "pt-BR": ["chat.voiceAuto", "nav.beta", "repeat.daysShort"],
    tr: ["nav.beta"],
  };
  const files = await readdir(directory);
  assert.ok(files.includes("ru.json"));
  for (const file of files.filter(name => name.endsWith(".json"))) {
    const locale = await read(file);
    await t.test(file, () => {
      checkCatalog(english, locale);
      assert.deepEqual(variables(locale["chat.dictate"]), ["{seconds}"]);
      assert.deepEqual(variables(locale["chat.dictateMinutes"]), ["{minutes}"]);
      for (const [id, text] of Object.entries(locale)) {
        if (id.startsWith("chat.")) assert.doesNotMatch(text, /tiny[ -]?asr|deepseek|\bwhisper\b/i, id);
      }
      if (file === "en.json") return;
      const allowed = identical[file.slice(0, -5)] ?? [];
      for (const [id, text] of Object.entries(locale)) {
        if (!allowed.includes(id)) assert.notEqual(text.trim(), english[id].trim(), "Untranslated label: " + id);
      }
    });
  }
});

test("React copy uses English catalog IDs, including accessible names", async () => {
  const english = await read("en.json");
  const originals = new Set(Object.values(english));
  const root = new URL("../app/", import.meta.url);
  const violations = [];
  for (const path of await readdir(root, { recursive: true })) {
    if (!path.endsWith(".tsx") && !path.endsWith("/workspace/model.ts")) continue;
    const source = await readFile(new URL(path, root), "utf8");
    const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
    function report(node, text) {
      const { line } = file.getLineAndCharacterOfPosition(node.getStart());
      violations.push(path + ":" + (line + 1) + " " + text);
    }
    function checkText(node, text) {
      if (/\p{L}/u.test(text) && !["Unmumble", "Unmumble AI", "DeepL"].includes(text)) report(node, text);
    }
    function checkId(id) {
      if (!id) return;
      if (ts.isConditionalExpression(id)) {
        checkId(id.whenTrue);
        checkId(id.whenFalse);
      } else if (ts.isStringLiteralLike(id) && !Object.hasOwn(english, id.text)) {
        report(id, id.text);
      }
    }
    function visit(node) {
      // Explicitly marked English lesson examples aren't interface text.
      if (ts.isJsxElement(node) && node.openingElement.attributes.properties.some(attr =>
        ts.isJsxAttribute(attr) && attr.name.getText() === "lang" && attr.initializer?.text === "en")) return;
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "t") {
        checkId(node.arguments[0]);
      }
      if (ts.isPropertyAssignment(node) && ["label", "hint", "prompt"].includes(node.name.getText())) {
        if (node.initializer.text !== "DeepL") checkId(node.initializer);
      }
      if (ts.isJsxExpression(node) && node.expression && ts.isStringLiteralLike(node.expression)
          && !ts.isJsxAttribute(node.parent)) {
        checkText(node, node.expression.text);
      }
      if (ts.isJsxText(node)) {
        const text = node.text.trim();
        const bound = ts.isJsxElement(node.parent) && node.parent.openingElement.attributes.properties.some(
          attr => ts.isJsxAttribute(attr) && attr.name.getText() === "data-i18n");
        if (!bound) checkText(node, text);
        else if (text && !originals.has(text)) report(node, text);
      }
      if (ts.isJsxAttribute(node) && node.initializer && ts.isStringLiteral(node.initializer)
        && ["aria-label", "title", "label", "placeholder", "alt", "hint", "description"].includes(node.name.getText())) {
        checkText(node, node.initializer.text);
      }
      ts.forEachChild(node, visit);
    }
    visit(file);
  }
  assert.deepEqual(violations, []);
});

test("standalone trainer and feedback controls have English bindings", async () => {
  const { JSDOM } = await import("jsdom");
  const english = Object.values(await read("en.json"));
  const originals = new Set(english);
  assert.equal(originals.size, english.length, "Static bindings need unambiguous English labels");
  const trainer = await readFile(new URL("../public/trainer.html", import.meta.url), "utf8");
  const widget = await readFile(new URL("../public/feedback-widget.js", import.meta.url), "utf8");
  const feedback = widget.split("root.innerHTML = `")[1].split("`;")[0];
  const missing = [];
  const names = new Set(["Unmumble", "Tatoeba", "YouGlish", "US", "UK", "AUS"]);
  const focus = await readFile(new URL("../public/practice-focus.js", import.meta.url), "utf8");
  const install = await readFile(new URL("../public/install.js", import.meta.url), "utf8");
  const dynamicLabels = [
    /(?:uiText|showWidgetError|showSelectionMessage|showExampleMessage|panel|button)\("([^"]+)"/g,
    /(?:setTrainerLabel|setButtonLabel)\(el\.\w+, "([^"]+)"/g,
    /\.textContent = "([^"]+)"/g,
  ];
  for (const source of [trainer, widget, focus, install]) {
    for (const pattern of dynamicLabels) {
      for (const [, label] of source.matchAll(pattern)) {
        if (!names.has(label) && !originals.has(label)) missing.push(label);
      }
    }
  }
  for (const markup of [trainer, feedback]) {
    const { window } = new JSDOM(markup);
    // Include controls that the trainer translates before inserting them into the document.
    for (const template of window.document.querySelectorAll("template")) template.replaceWith(template.content);
    for (const el of window.document.body.querySelectorAll("*:not(script,style,svg,svg *)")) {
      if (el.classList.contains("feedback-honeypot")) continue;
      for (const node of el.childNodes) {
        const text = node.nodeType === window.Node.TEXT_NODE && node.textContent.trim();
        if (!text || names.has(text) || !/\p{L}/u.test(text)) continue;
        if (!el.hasAttribute("data-i18n") || !originals.has(text)) missing.push(text);
      }
      for (const name of ["title", "aria-label", "placeholder"]) {
        const text = el.getAttribute(name);
        if (text && !names.has(text) && !originals.has(text)) missing.push(text);
      }
    }
    window.close();
  }
  assert.deepEqual(missing, []);
});
