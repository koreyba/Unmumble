// node scripts/kokoro-smoke.mjs [--demos] after staging files in outputs/kokoro/v1/assets.
// --serve exposes the same loopback fixture for a disposable Android device test.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createReadStream, existsSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { chromium } from "@playwright/test";
import { build } from "vite";
import { kokoroFiles, kokoroPath } from "../lib/kokoro/assets.ts";

const directory = "outputs/kokoro-web";
const serve = process.argv.includes("--serve");
const demos = process.argv.includes("--demos");
const names = new Set(kokoroFiles.map(file => file.name));
for (const name of names) assert.ok(existsSync("outputs" + kokoroPath + name), "Missing " + name);

if (!serve) {
  await build({
    configFile: false, publicDir: false, worker: { format: "es" },
    build: { outDir: directory, rollupOptions: {
      input: "lib/kokoro/index.ts", preserveEntrySignatures: "strict", output: { entryFileNames: "speech.js" },
    } },
  });
}

const requests = [];
const server = createServer((request, response) => {
  const path = request.url;
  if (path === "/") {
    response.setHeader("Content-Type", "text/html");
    return response.end("<!doctype html><title>Kokoro smoke</title>");
  }
  const asset = path.startsWith(kokoroPath) && names.has(path.slice(kokoroPath.length));
  if (!asset && (!/^\/(?:assets\/)?[\w.-]+\.(?:js|wasm)$/.test(path) || serve)) {
    return response.writeHead(404).end();
  }
  const file = (asset ? "outputs" : directory) + path;
  if (!existsSync(file)) return response.writeHead(404).end();
  requests.push(path);
  const type = path.endsWith(".js") ? "text/javascript" : "application/octet-stream";
  response.writeHead(200, { "Content-Type": type, "Content-Length": statSync(file).size });
  createReadStream(file).pipe(response);
});
await new Promise(resolve => server.listen(serve ? 8799 : 0, "127.0.0.1", resolve));
if (serve) {
  console.log("Serving Android fixture on localhost:8799");
  await new Promise(resolve => process.once("SIGTERM", resolve));
  server.close();
} else {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    page.on("console", event => console.log(event.text().slice(0, 400)));
    page.on("pageerror", error => console.error(error));
    await page.goto("http://127.0.0.1:" + server.address().port);
    const blocked = await page.evaluate(async () => {
      Object.defineProperty(navigator, "deviceMemory", { value: 2, configurable: true });
      const state = await (await import("/speech.js")).getModelState();
      delete navigator.deviceMemory;
      return state;
    });
    assert.equal(blocked.supported, false);
    const partial = await page.evaluate(async () => {
      const speech = window.speech = await import("/speech.js");
      const controller = new AbortController();
      await speech.downloadModel({
        signal: controller.signal,
        onProgress: state => { if (state.loaded > 20_000_000) controller.abort(); },
      }).catch(e => { if (e.name !== "AbortError") throw e; });
      return speech.getModelState();
    });
    assert.ok(partial.loaded && !partial.ready && !partial.downloading);
    console.log("Cancelled and retained", partial.loaded);
    const state = await page.evaluate(async () => {
      await window.speech.downloadModel();
      return window.speech.getModelState();
    });
    console.log("Installed", state);
    assert.ok(state.ready);
    assert.equal(requests.filter(path => path === kokoroPath + "model.000").length, 1);
    // Cancellation can also interrupt the next, uncommitted request.
    const downloaded = requests.filter(path => path.startsWith(kokoroPath));
    assert.equal(new Set(downloaded).size, names.size);
    const cdp = await browser.newBrowserCDPSession();
    const processes = (await cdp.send("SystemInfo.getProcessInfo")).processInfo
      .filter(info => info.type === "renderer").map(info => info.id);
    const rss = () => execFileSync("ps", ["-o", "rss=", "-p", processes.join(",")], {encoding: "utf8"})
      .trim().split(/\s+/).reduce((sum, value) => sum + Number(value), 0);
    const before = rss();
    let peak = before;
    const sampler = setInterval(() => { peak = Math.max(peak, rss()); }, 300);
    sampler.unref();
    const voices = demos ? Array.from(names).filter(name => /^[ab][fm]_/.test(name)).map(name => name.split(".")[0])
      : ["af_heart", "bm_george"];
    for (const voice of voices) {
      const result = await page.evaluate(async ({ voice, demos }) => {
        const start = performance.now();
        const text = demos ? "Let's practice English together." :
          "We walked across the river before the morning fog had lifted. The old bridge looked beautiful in the soft light, and a small boat passed quietly below us. At the market, a friendly woman offered us fresh apples and warm bread. We bought enough for lunch and found a bench near the water. By the time we finished eating, the sun was shining and the streets were full of people.";
        const chunks = [];
        const wav = await window.speech.synthesize({
          text, voice, speed: 1, onChunk: (audio, progress) => {
            if (!audio.every(Number.isFinite) || !audio.some(s => Math.abs(s) > 0.01)) throw new Error("Silent or invalid audio");
            chunks.push({ progress, ms: Math.round(performance.now() - start) });
          },
        });
        if (!demos) {
          const player = new Audio(URL.createObjectURL(wav));
          await player.play();
          await new Promise(resolve => player.addEventListener("timeupdate", resolve, {once:true}));
          if (!(player.currentTime > 0)) throw new Error("Stopped audio");
          player.pause();
          URL.revokeObjectURL(player.src);
        }
        let binary = "";
        for (const byte of new Uint8Array(await wav.arrayBuffer())) binary += String.fromCharCode(byte);
        return { voice, chunks, seconds: (wav.size - 44) / 48000, data: btoa(binary) };
      }, { voice, demos });
      const { data, ...stats } = result;
      console.log(JSON.stringify(stats));
      assert.ok(stats.seconds > 0.5 && stats.chunks.at(-1).progress === 1);
      if (!demos) {
        assert.ok(stats.chunks.length > 1);
        writeFileSync("outputs/kokoro-" + voice + ".wav", Buffer.from(data, "base64"));
      }
      if (demos) execFileSync("ffmpeg", ["-loglevel", "error", "-f", "wav", "-i", "pipe:0",
        "-map_metadata", "-1", "-codec:a", "libmp3lame", "-b:a", "96k", "-y",
        "outputs" + kokoroPath + voice + ".mp3"], { input: Buffer.from(data, "base64") });
    }
    clearInterval(sampler);
    if (!demos) await new Promise(resolve => setTimeout(resolve, 21000));
    console.log("Renderer RSS KiB", { before, peak, after: rss() });
    const empty = await page.evaluate(async () => {
      await window.speech.removeModel();
      return window.speech.getModelState();
    });
    assert.equal(empty.loaded, 0);
    assert.deepEqual(requests.filter(path => path.startsWith(kokoroPath)), downloaded);
  } finally {
    await browser.close();
    server.close();
  }
}
