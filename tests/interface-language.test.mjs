import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { JSDOM } from "jsdom";

async function browser(t, languages, fetch, saved) {
  const { window } = new JSDOM('<html lang="en"></html>', {
    url: "https://unmumble.online", runScripts: "outside-only",
  });
  t.after(() => window.close());
  Object.defineProperty(window.navigator, "languages", { get: () => languages });
  const english = await readFile(new URL("../locales/en.json", import.meta.url), "utf8");
  window.fetch = path => path === "/locales/en.json" ? new Response(english) : fetch(path);
  if (saved) window.localStorage.setItem("unmumble:interface-language", saved);
  const layout = await readFile(new URL("../app/layout.tsx", import.meta.url), "utf8");
  assert.ok(layout.includes('/interface-language.js'), "The site must load the language controller");
  window.eval(await readFile(new URL("../public/interface-language.js", import.meta.url), "utf8"));
  return window;
}

const settle = () => new Promise(resolve => setImmediate(resolve));

test("browser preferences respect order, regional tags, reset, invalid storage and language changes", async t => {
  const languages = ["xx", "PT-pt", "uk-UA"];
  const calls = [];
  const w = await browser(t, languages, async url => {
    calls.push(url);
    return Response.json({});
  }, "invalid");
  const ui = w.unmumbleLanguage;
  assert.equal(ui.state.preference, "auto");
  assert.equal(ui.state.requested, "pt-BR");
  ui.choose("en");
  languages.unshift("fr-CA");
  w.dispatchEvent(new w.Event("languagechange"));
  assert.equal(ui.state.requested, "en");
  ui.choose("auto");
  assert.equal(ui.state.requested, "fr");
  assert.equal(w.localStorage.getItem("unmumble:interface-language"), null);
  languages.splice(0, languages.length, "zz");
  w.dispatchEvent(new w.Event("languagechange"));
  assert.equal(ui.state.requested, "en");
  assert.deepEqual(calls, ["/locales/pt-BR.json", "/locales/fr.json"]);
});

test("partial catalogs fall back by message and late responses cannot overwrite a newer choice", async t => {
  let finish;
  const slow = new Promise(resolve => { finish = resolve; });
  const w = await browser(t, ["en"], url => url.endsWith("fr.json") ? slow :
    Response.json({ "nav.library": "[library]", Empty: " ", Bad: 2 }), "fr");
  const ui = w.unmumbleLanguage;
  assert.equal(ui.state.requested, "fr");
  ui.choose("uk");
  await settle();
  finish(Response.json({ "nav.library": "[late]" }));
  await settle();
  assert.equal(ui.state.t("Library"), "[library]");
  assert.equal(ui.state.t("nav.library"), "[library]");
  assert.equal(ui.state.t("nav.settings"), "Settings");
  for (const message of ["Missing", "Empty", "Bad", "constructor"]) assert.equal(ui.state.t(message), message);
  assert.equal(w.document.documentElement.lang, "uk");
  w.dispatchEvent(new w.StorageEvent("storage", { key: "unmumble:interface-language", newValue: "en" }));
  assert.equal(ui.state.t("Library"), "Library");
  assert.equal(w.document.documentElement.lang, "en");
});

test("blocked storage and missing or malformed dictionaries keep English usable", async t => {
  const w = await browser(t, ["en"], async url => {
    if (url.endsWith("es.json")) throw Error("offline");
    return Response.json(["invalid"]);
  });
  Object.defineProperty(w, "localStorage", { get() { throw Error("blocked"); } });
  for (const language of ["es", "de"]) {
    w.unmumbleLanguage.choose(language);
    await settle();
    assert.equal(w.unmumbleLanguage.state.requested, language);
    assert.equal(w.unmumbleLanguage.state.t("Settings"), "Settings");
    assert.equal(w.document.documentElement.lang, "en");
  }
});

test("every registered language has a flat JSON catalog", async t => {
  const w = await browser(t, ["en"]);
  for (const code of Object.keys(w.unmumbleLanguage.state.languages)) {
    const url = new URL("../locales/" + code + ".json", import.meta.url);
    const catalog = JSON.parse(await readFile(url, "utf8"));
    assert.ok(catalog && typeof catalog === "object" && !Array.isArray(catalog), code);
    for (const [source, value] of Object.entries(catalog)) {
      assert.ok(source.trim() && typeof value === "string" && value.trim(), code + " / " + source);
    }
  }
});

test("only registered language codes select a catalog", async t => {
  const calls = [];
  const w = await browser(t, ["en"], async path => {
    calls.push(path);
    return Response.json({});
  });
  for (const invalid of ["zz", "toString", ["de"]]) w.unmumbleLanguage.choose(invalid);
  assert.deepEqual(calls, []);
  assert.equal(w.unmumbleLanguage.state.preference, "auto");
});
