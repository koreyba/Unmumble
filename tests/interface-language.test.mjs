import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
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

test("all shipped catalogs are registered and load through browser detection", async t => {
  const directory = new URL("../locales/", import.meta.url);
  const files = (await readdir(directory)).filter(file => file.endsWith(".json")).sort();
  const catalogs = new Map(await Promise.all(files.map(async file =>
    ["/locales/" + file, JSON.parse(await readFile(new URL(file, directory), "utf8"))])));
  const languages = ["en"];
  const w = await browser(t, languages, path => Response.json(catalogs.get(path)));
  const ui = w.unmumbleLanguage;
  const codes = Object.keys(ui.state.languages);
  assert.deepEqual(codes.map(code => code + ".json").sort(), files);
  for (const code of codes) {
    languages[0] = code;
    w.dispatchEvent(new w.Event("languagechange"));
    await settle();
    const catalog = catalogs.get("/locales/" + code + ".json");
    assert.equal(ui.state.lang, code);
    assert.equal(w.document.documentElement.lang, code);
    assert.equal(ui.state.t("Settings"), catalog["nav.settings"], code);
    assert.equal(ui.state.t("Practice settings"), catalog["trainer.options"], code);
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

test("manual choices are mirrored to the request cookie and automatic language removes it", async t => {
  const w = await browser(t, ["en-US"], async () => Response.json({ "nav.settings": "Настройки" }), "ru");
  await settle();
  assert.equal(w.document.cookie, "unmumble_ui=ru");
  const ui = w.unmumbleLanguage;
  ui.choose("en");
  assert.equal(w.document.cookie, "unmumble_ui=en");
  ui.choose("auto");
  assert.equal(w.document.cookie, "");
  assert.equal(w.localStorage.getItem("unmumble:interface-language"), null);
});

test("a blocked cookie cannot prevent switching or clearing a stored language", async t => {
  const w = await browser(t, ["en"], async () => Response.json({ "nav.settings": "Настройки" }));
  Object.defineProperty(w.document, "cookie", {
    get() { throw Error("cookies blocked"); },
    set() { throw Error("cookies blocked"); },
  });
  const ui = w.unmumbleLanguage;
  ui.choose("ru");
  await settle();
  assert.equal(ui.state.t("Settings"), "Настройки");
  assert.equal(w.localStorage.getItem("unmumble:interface-language"), "ru");
  ui.choose("auto");
  assert.equal(ui.state.t("Settings"), "Settings");
  assert.equal(w.localStorage.getItem("unmumble:interface-language"), null);
});

test("an in-flight language switch keeps the previous translation until the next one is available", async t => {
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  const w = await browser(t, ["ru"], url => url.endsWith("de.json") ? pending :
    Response.json({ "nav.settings": "Настройки" }));
  await settle();
  const ui = w.unmumbleLanguage;
  ui.choose("de");
  assert.equal(ui.state.t("Settings"), "Настройки");
  assert.equal(w.document.documentElement.lang, "ru");
  finish(Response.json({ "nav.settings": "Einstellungen" }));
  await settle();
  assert.equal(ui.state.t("Settings"), "Einstellungen");
  assert.equal(w.document.documentElement.lang, "de");
});
