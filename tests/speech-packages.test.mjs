import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { browserNative, files, nativeCodes, nativeOptions, speechLanguage, speechPlan } from "../lib/dictation/catalog.ts";
import { speechModel } from "../worker/speech-model.ts";

const models = (tag, mode = "auto") => speechPlan(tag, mode).models.map(pack => pack.name);

test("early capture requires every cached file to pass verification", async () => {
  const bytes = new Uint8Array([1, 2, 3]);
  const sha = Buffer.from(await crypto.subtle.digest("SHA-256", bytes)).toString("hex");
  const files = ["model", "detector"].map(name => ({ name, size: bytes.length, sha }));
  for (const second of [bytes, undefined, new Uint8Array([1, 2, 0])]) {
    const events = [];
    const cache = {
      match: async url => {
        const data = url.startsWith("model?") ? bytes : second;
        return data && new Response(data);
      },
      put: async () => {},
    };
    const context = {
      self: { caches: { open: async () => cache }, postMessage: event => events.push(event.type) },
      crypto, Response, fetch: async () => new Response(bytes),
    };
    vm.runInNewContext(await readFile(new URL("../lib/dictation/recognize.js", import.meta.url), "utf8"), context);
    await context.assets("", files);
    if (second === bytes) assert.deepEqual(events, ["cached"]);
    else {
      assert.equal(events[0], "download");
      assert.equal(events.at(-1), "preparing");
      assert.ok(!events.includes("cached"));
    }
  }
});

// Exercise the real streaming worker with deterministic language scores and
// time-stamped words in place of the large, device-dependent WASM model.
async function speechWorker(native, mode, identify, opening = () => "Hello.") {
  const maxSamples = 16000 * 12;
  const memory = { buffer: new ArrayBuffer(maxSamples * 4 + 128) };
  const sessions = [];
  const messages = [];
  let audio, code, offset = 0;
  const context = { self: { postMessage: message => messages.push(message) } };
  vm.runInNewContext(await readFile(new URL("../lib/dictation/recognize.js", import.meta.url), "utf8"), context);
  context.load = async () => ({
    alloc(size) {
      if (size === maxSamples * 4) audio = offset;
      offset += size;
      return offset - size;
    },
    string: value => value,
    read: ptr => typeof ptr === "string" ? ptr : code,
    model: language => language,
    api: {
      memory,
      tinyasr_clock: () => 0,
      tinyasr_session_free() {},
      tinyasr_session_new(_, language) {
        const session = { language };
        sessions.push(session);
        return session;
      },
      tinylid_detect(_, ptr, count, pair, out, size, probability) {
        const start = (ptr - audio) / 4;
        const [language, score] = identify(start, start + count);
        code = language;
        new DataView(memory.buffer).setFloat32(probability, score, true);
        return 1;
      },
      tinyasr_session_push(session, ptr, count) {
        const start = (ptr - audio) / 4;
        session.start ??= start;
        const first = session.start === 0;
        const words = first ? [{ text: opening(session.language), start: 0, end: 6 }]
          : [{ text: session.language === "en" ? "Thanks!" : native === "ru" ? "Привет!" : "Привіт!", start: 0, end: 1 }];
        if (first && start + count > 96000) words.push({ text: "Privet...", start: 6.2, end: 6.6 });
        session.words = words;
        return JSON.stringify([{ type: "partial", open: words, tail: [] }]);
      },
      tinyasr_session_finish: session => JSON.stringify([{ type: "commit", words: session.words }]),
    },
  });
  const push = await context.recognize({ native, mode, maxSamples });
  return {
    sessions,
    async frames(count) {
      for (let i = 0; i < count; i++) await push(new Float32Array(1600));
      return messages.at(-1);
    },
    async stop() { await push(null); return messages.at(-1); },
  };
}

for (const native of ["ru", "uk"]) {
  test(`Stop cannot reinterpret a mixed English and ${native} preview as English when detection was uncertain`, async () => {
    const mixed = native === "ru" ? "I have a question. А теперь я говорю." : "I have a question. А тепер я говорю.";
    const worker = await speechWorker(native, "auto", () => ["en", 0.23],
      language => language === "en" ? "I have a question. Atiperia Govarup." : mixed);
    assert.equal((await worker.frames(21)).text, mixed);
    assert.equal((await worker.stop()).text, mixed);
    assert.equal(worker.sessions.length, 1);
  });

  test(`Auto corrects English → ${native} before Stop and preserves the prefix on a return to English`, async () => {
    const worker = await speechWorker(native, "auto", (start, end) => {
      // The whole recording is predominantly English, even at Stop.
      if (!start || end < 7 * 16000) return ["en", 0.96];
      assert.equal(end - start, 1.6 * 16000);
      return end < 9 * 16000 ? [native, 0.92] : ["en", 0.55];
    });
    const expected = native === "ru" ? "Hello. Привет!" : "Hello. Привіт!";
    assert.equal((await worker.frames(68)).text, "Hello. Privet...");
    const live = await worker.frames(5);
    assert.equal(live.type, "partial");
    assert.equal(live.text, expected);
    assert.equal(worker.sessions.at(-1).start, 6 * 16000);
    assert.equal((await worker.frames(20)).text, expected);
    assert.equal((await worker.frames(7)).text, expected + " Thanks!");
    assert.equal(worker.sessions.at(-1).start, 7 * 16000);
    assert.equal((await worker.stop()).text, expected + " Thanks!");
    assert.deepEqual(worker.sessions.map(s => s.language), [native, "en", native, "en"]);
  });
}

test("Stop keeps a confirmed Russian ending even when English dominates the full clip", async () => {
  const worker = await speechWorker("ru", "auto", (start, end) =>
    start && end >= 7 * 16000 ? ["ru", 0.9] : ["en", 0.97]);
  const live = await worker.frames(80);
  assert.equal(live.text, "Hello. Привет!");
  assert.equal((await worker.stop()).text, live.text);
});

test("a single weak window cannot force a change, even if Stop repeats it", async () => {
  const worker = await speechWorker("ru", "auto", (start, end) =>
    start && end >= 7 * 16000 ? ["ru", 0.53] : ["en", 0.97]);
  await worker.frames(70);
  assert.equal((await worker.stop()).language, "en");
  assert.equal(worker.sessions.length, 2);
});

test("replay includes phonetic guesses on either side of a language switch", async () => {
  const context = { self: {} };
  vm.runInNewContext(await readFile(new URL("../lib/dictation/recognize.js", import.meta.url), "utf8"), context);
  const { switchBoundary } = context;
  const short = [{ text: "Here.", end: 1 }, { text: "Atipira.", end: 1.8 }];
  assert.equal(switchBoundary(short, 3, "ru"), 0);
  const long = [{ text: "Here.", end: 12 }, { text: "Atipira...", end: 12.6 }];
  assert.equal(switchBoundary(long, 14, "uk"), 1);
  const back = [{ text: "вираз.", end: 6.48 }, { text: "Хочу", end: 6.96 }, { text: "give", end: 7.64 }];
  assert.equal(switchBoundary(back, 8.72, "en"), 1);
  assert.equal(switchBoundary([{ text: "выражение", end: 6.5 }], 7, "en"), null);
});

test("native mode never probes a second language", async () => {
  for (const native of ["en", "uk"]) {
    const worker = await speechWorker(native, "native", () => assert.fail("unexpected language detection"));
    await worker.frames(80);
    assert.equal((await worker.stop()).language, native);
    assert.equal(worker.sessions.length, 1);
  }
});

test("Stop finishes a session that already has a language without running another detection", async () => {
  let stopping = false;
  const worker = await speechWorker("ru", "auto", () => {
    assert.equal(stopping, false, "Stop must not choose a new language for the recording");
    return ["ru", 0.96];
  });
  const live = await worker.frames(32);
  stopping = true;
  const final = await worker.stop();
  assert.equal(final.type, "result");
  assert.equal(final.text, live.text);
  assert.equal(worker.sessions.length, 1);
});

test("Auto needs at most two models and all UI languages select an actual decoder", () => {
  const codes = new Set(nativeCodes);
  assert.equal(codes.size, nativeCodes.length);
  assert.equal(files.length, 41);
  for (const code of codes) {
    const plan = speechPlan(code, "auto");
    assert.notEqual(plan.native, "en", code);
    assert.ok(plan.models.some(pack => pack.languages.includes(plan.native)), code);
    assert.ok(plan.models.some(pack => pack.languages.includes("en")), code);
    assert.ok(plan.models.length <= 2);
    assert.equal(new Set(plan.files.map(file => file.name)).size, plan.files.length);
    assert.ok(plan.files.some(file => file.name === "lid.bin"));
    const fixed = speechPlan(code, "native");
    assert.equal(fixed.models.length, 1);
    assert.ok(fixed.models[0].languages.includes(plan.native), code);
    assert.ok(!fixed.files.some(file => file.name === "lid.bin"));
  }
  for (const file of files) assert.match(file.sha, /^[a-f0-9]{64}$/);
});

test("shared packs, separate packs, native mode and variants", () => {
  for (const tag of ["RU", "ru-RU", "uk-UA"]) assert.deepEqual(models(tag), ["en-ru-uk"]);
  for (const tag of ["es", "it", "PT-BR"]) assert.deepEqual(models(tag), ["en-es-it-pt"]);
  for (const tag of ["de-AT", "FR"]) assert.deepEqual(models(tag), ["fr-de", "en-ru-uk"]);
  assert.deepEqual(models("de", "native"), ["fr-de"]);
  assert.deepEqual(models("fa"), ["en-fa"]);
  assert.deepEqual(models("uz-Cyrl"), ["uz"]);
  assert.equal(speechLanguage("zh-TW"), "zh-Hant");
  assert.equal(speechLanguage("nb-NO"), "no-Bokmål");
  assert.equal(speechLanguage("ckb"), "ku-Sorani");
  assert.equal(speechLanguage("sr-Latn"), "sr_latn");
});

test("English and unsupported profiles use one English-capable pack without detection", () => {
  for (const tag of ["en", "en-US", "zz"]) {
    const plan = speechPlan(tag, "auto");
    assert.equal(plan.native, "en");
    assert.equal(plan.mode, "native");
    assert.equal(plan.models.length, 1);
    assert.ok(plan.models[0].languages.includes("en"));
    assert.ok(!plan.files.some(file => file.name === "lid.bin"));
  }
});

test("native suggestions respect language priority, preserve regional translation targets and ignore the UI locale", () => {
  for (const [locale, stored, decoder] of [
    ["zh-Hant-TW", "zh-Hant", "zh-Hant"], ["sr-Latn-RS", "sr-Latn", "sr_latn"], ["uz-Cyrl-UZ", "uz-Cyrl", "uz-Cyrl"],
  ]) {
    assert.equal(browserNative(locale), stored);
    assert.equal(speechLanguage(locale), decoder);
  }
  assert.equal(browserNative("en-US,fr;q=0.4,uk-UA;q=0.9"), "uk");
  assert.equal(browserNative("de-DE;q=0,es-MX"), "es");
  assert.equal(browserNative("zh-TW"), "zh-Hant");
  assert.equal(browserNative("en-GB"), "ru");
  const languages = nativeOptions([{ code: "RU", name: "Russian" }, { code: "pt-BR", name: "Portuguese (Brazil)" }]);
  assert.equal(languages.filter(item => item.code.toLowerCase() === "ru").length, 1);
  assert.equal(languages.filter(item => item.code.startsWith("pt")).length, 1);
  assert.ok(languages.some(item => item.code === "de"));
});

test("the first suggested native language is available in settings and differs from the course", () => {
  const options = nativeOptions([], "de");
  assert.equal(options.some(item => item.code === "de"), false);
  assert.equal(options.filter(item => item.code === "en-US").length, 1);
  for (const locale of ["en-US", "en-US,en;q=0.9,de;q=0.8", "de-DE,en;q=0.9"]) {
    const suggested = browserNative(locale, "de");
    assert.equal(suggested, "en-US");
    assert.ok(options.some(item => item.code === suggested));
  }
  assert.equal(browserNative("de-DE,uk;q=0.9,en-US;q=0.8", "de"), "uk");
  assert.equal(browserNative("de-DE,de;q=0.9", "de"), "ru");
  assert.equal(browserNative("en-US,de;q=0.8"), "de");
});

test("the public model route resolves only known files and never sends client data upstream", async t => {
  const network = t.mock.method(globalThis, "fetch", async () => { throw new Error("Unexpected request"); });
  const request = (name, method) => new Request("https://local.test/tinyasr/v10/assets/" + name, {
    method, headers: { Authorization: "Bearer client", Cookie: "client=private" },
  });
  assert.equal((await speechModel(request("other"))).status, 404);
  assert.equal((await speechModel(request("fr-de", "POST"))).status, 404);
  const metadata = await speechModel(request("fr-de?ignored=1", "HEAD"));
  assert.equal(metadata.status, 200);
  assert.equal(metadata.headers.get("content-length"), String(files.find(file => file.name === "fr-de").size));
  assert.equal(metadata.headers.get("access-control-allow-origin"), "*");
  assert.equal(network.mock.calls.length, 0);
});
