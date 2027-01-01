import { createEnglishG2P } from "misaki-js";
import { kokoroFiles } from "./assets.ts";
import { encodeSpeech } from "./audio.ts";
import { cacheName, readAsset, storeFiles } from "./browser.ts";

let accents: ReturnType<typeof createEnglishG2P> | undefined;

async function speak({ text, voice, speed, directory }: {
  text: string; voice: string; speed: number; directory?: string;
}) {
  const cache = directory ? null : await caches.open(cacheName);
  async function binary(name: string) {
    const file = kokoroFiles.find(file => file.name === name);
    if (!file) throw new Error("Unknown speech file");
    if (cache) return readAsset(cache, file);
    // Capacitor serves only files already validated by the native installer.
    const response = await fetch(new URL(name, directory), { cache: "no-store" });
    if (!response.ok) throw new Error("Missing pronunciation data");
    return response.arrayBuffer();
  }
  accents ??= createEnglishG2P({
    binary,
    json: async name => JSON.parse(new TextDecoder().decode(await binary(name))),
  });
  const phonemize = await accents(voice.startsWith("b") ? "gb" : "us");
  const chunks = encodeSpeech(text, phonemize);
  if (!import.meta.env.MOBILE_CHANNEL && cache) {
    const { infer } = await import("./ort.ts");
    await infer(cache, new Float32Array(await binary(voice + ".bin")), speed, chunks);
  } else {
    self.postMessage({ chunks });
  }
}

self.onmessage = ({ data }) => {
  if (!import.meta.env.MOBILE_CHANNEL && data.wasmUrl) {
    storeFiles(data.wasmUrl, loaded => self.postMessage({ loaded }))
      .catch(error => self.postMessage({ error: error.name || "Error" }));
    return;
  }
  speak(data).catch(error => self.postMessage({ error: String(error) }));
};
