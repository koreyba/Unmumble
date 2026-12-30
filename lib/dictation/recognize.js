// One dedicated worker per recording. Only verified model bytes enter the cache.
async function verified(file, bytes) {
  if (bytes.byteLength !== file.size) return false;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return file.sha === Array.from(digest, b => b.toString(16).padStart(2, "0")).join("");
}

async function assets(root, files) {
  const buffers = new Map();
  let cache;
  try { cache = await self.caches.open("unmumble-tinyasr-v10"); } catch { /* Private WebViews may disallow storage. */ }
  const missing = [];
  for (const file of files) {
    const url = root + file.name + "?v=" + file.sha;
    const cached = await cache?.match(url).catch(() => undefined);
    const bytes = await cached?.arrayBuffer().catch(() => null);
    if (bytes && await verified(file, bytes)) buffers.set(file.name, bytes);
    else missing.push({ file, url });
  }
  const total = missing.reduce((n, item) => n + item.file.size, 0);
  let loaded = 0;
  let previous = -1;
  function progress() {
    const percent = Math.floor(100 * loaded / total);
    if (percent === previous) return;
    previous = percent;
    self.postMessage({ type: "download", loaded, total });
  }
  if (total) progress();
  // One download at a time bounds peak memory. A cancelled or failed transfer
  // never replaces a complete pack. A completed first pack survives a retry.
  for (const { file, url } of missing) {
    const response = await fetch(url, { cache: "no-store", credentials: "same-origin" });
    if (!response.ok || !response.body) throw new Error("Missing speech model");
    const reader = response.body.getReader();
    const data = new Uint8Array(file.size);
    let offset = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      data.set(value, offset);
      offset += value.length;
      loaded += value.length;
      progress();
    }
    if (offset !== file.size || !await verified(file, data.buffer)) throw new Error("Invalid model");
    if (cache) await cache.put(url, new Response(data)).catch(() => {});
    buffers.set(file.name, data.buffer);
  }
  if (total) self.postMessage({ type: "preparing" });
  return buffers;
}

async function unpack(buffer) {
  const bytes = new Blob([buffer]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(bytes).arrayBuffer());
}

async function load({ root, files, models }) {
  const buffers = await assets(root, files).catch(() => {
    throw new Error("download");
  });
  const { instance } = await WebAssembly.instantiate(buffers.get("tinyasr.wasm"), {
    env: { now: () => performance.now() / 1000 },
  });
  const api = instance.exports;
  const alloc = api.tinyasr_alloc;
  const bytes = () => new Uint8Array(api.memory.buffer);
  const put = data => {
    const ptr = alloc(data.length);
    if (!ptr) throw new Error("Speech memory unavailable");
    bytes().set(data, ptr);
    return [ptr, data.length];
  };
  const decoder = new TextDecoder();
  const read = ptr => decoder.decode(bytes().subarray(ptr, bytes().indexOf(0, ptr)));
  const string = value => put(new TextEncoder().encode(value + "\0"))[0];
  const error = alloc(512);
  const detector = put(await unpack(buffers.get("vad.bin")));
  let identifier;
  if (buffers.has("lid.bin")) {
    const data = put(await unpack(buffers.get("lid.bin")));
    identifier = api.tinylid_load(...data);
    api.tinyasr_dealloc(...data);
    if (!identifier || api.tinylid_set_vad(identifier, ...detector)) throw new Error("Language model failed");
  }
  // Keep only one decompressed recognizer in WASM. A language change within
  // a pack reuses that recognizer, a switch to the other pack reuses its bytes.
  let current;
  let asr;
  async function model(language) {
    const pack = models.find(item => item.languages.includes(language));
    if (!pack) throw new Error("Unsupported language");
    if (pack !== current) {
      if (asr) api.tinyasr_free(asr);
      const weights = put(await unpack(buffers.get(pack.name)));
      asr = api.tinyasr_load(...weights, ...detector, error, 512);
      api.tinyasr_dealloc(...weights);
      if (!asr) throw new Error(read(error));
      current = pack;
      if (models.length === 1) buffers.clear();
    }
    return asr;
  }
  return { api, alloc, read, string, error, model, identifier };
}

// A single-language final pass can drop a whole phrase that was visible
// while speaking. Only append words confirmed by a second, independent
// decode of the missing time range in the other language of the pair.
async function completeEnding(words, live, decode) {
  const end = words.at(-1)?.end;
  if (!Number.isFinite(end)) return words;
  const missing = live.filter(word => word.start > end + 0.1);
  if (missing.length < 2 || missing.at(-1).end - end < 0.8) return words;
  const start = Math.max(end, missing[0].start - 0.24);
  const ending = await decode(start).catch(() => []);
  const normalize = word => word.text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const expected = new Set(missing.map(normalize).filter(Boolean));
  const matches = new Set(ending.map(normalize).filter(token => expected.has(token)));
  if (matches.size < 2 || matches.size * 2 < ending.length) return words;
  return words.concat(ending);
}

function endsSentence(word) {
  return /[.!?]$/.test(word.text) && !word.text.endsWith("...");
}

// Timestamps are relative to the current session. Only preserve the
// words before the likely transition. Replay the rest in the new language.
function switchBoundary(words, seconds, next) {
  if (next === "en") {
    const last = words.findLastIndex(word => /[а-яёіїєґ]/i.test(word.text));
    if (last < 0) return 0;
    const age = seconds - words[last].end;
    // A lone Cyrillic guess after a sentence can be the first English
    // sounds. Include it in the replay while it is in the two probe windows.
    if (last && age <= 2.2 && !endsSentence(words[last]) && endsSentence(words[last - 1])) return last;
    return age < 0.9 ? null : last + 1;
  }
  // RU and UK can replay a short English intro without a risky splice.
  if (seconds < 4) return 0;
  // Replay recent phonetic guesses from a sentence break or word gap.
  let gap = 0;
  for (let i = words.length - 1; i >= 0; i--) {
    const word = words[i];
    const age = seconds - word.end;
    if (age < 0.9) continue;
    if (age > 4) return gap || i + 1;
    if (endsSentence(word)) return i + 1;
    if (!gap && age >= 2.2 && words[i + 1]?.start - word.end > 0.12) gap = i + 1;
  }
  return gap;
}

async function recognize(settings) {
  const { native, mode, maxSamples } = settings;
  const auto = mode === "auto";
  const { api, alloc, read, string, error, model, identifier } = await load(settings);
  const languages = { [native]: string(native), en: string("en") };
  const pair = string(native + ",en");
  const languageOut = alloc(32);
  const probability = alloc(4);
  const audio = alloc(4 * maxSamples);
  let length = 0;
  let language = mode === "en" ? "en" : native;
  let detected = !auto;
  let session;
  let committed = [];
  let partial = [];
  let lastLive = [];

  async function restart(selected = language) {
    if (session) api.tinyasr_session_free(session);
    session = api.tinyasr_session_new(await model(selected), languages[selected], api.tinyasr_clock(), 4, 0, error, 512);
    if (!session) throw new Error(read(error));
    committed = [];
    partial = [];
    lastLive = [];
  }

  // The en-ru-uk pack's RU/UK sessions can keep English words, whereas its
  // English session often spells Cyrillic speech phonetically or drops it.
  const bilingual = auto && (native === "ru" || native === "uk");
  let prefix = [];
  let sessionStart = 0;
  let switchedLive = false;
  let previous = 0;
  const probeStep = 9600; // 600 ms at 16 kHz
  const probeSize = 25600; // 1.6 s
  let nextWindow = 0;

  function detect(start) {
    const found = api.tinylid_detect(identifier, audio + start * 4, length - start, pair, languageOut, 32, probability);
    if (found !== 1) return;
    return { code: read(languageOut), confidence: new DataView(api.memory.buffer).getFloat32(probability, true) };
  }

  // Both decoders reuse the same pack. A final short window at Stop
  // must not count as a second independent observation.
  // Switch on a strong result or two consistent, weaker observations.
  function switchRecent() {
    const fullStep = length >= nextWindow;
    nextWindow = length + probeStep;
    const recent = detect(Math.max(sessionStart, length - probeSize));
    const other = language === "en" ? native : "en";
    const score = recent?.code === other ? recent.confidence : 0;
    const confirmed = score >= 0.75
      || (fullStep && Math.min(score, previous) >= 0.2 && Math.max(score, previous) >= 0.45);
    previous = score;
    if (!confirmed) return false;

    const words = committed.concat(partial);
    const split = switchBoundary(words, (length - sessionStart) / 16000, other);
    if (split === null) return false;
    prefix = prefix.concat(words.slice(0, split));
    if (split) sessionStart += Math.round(words[split - 1].end * 16000);
    language = other;
    switchedLive = true;
    previous = 0;
    nextWindow = length + 16000; // Let the new decoder settle for a second.
    return true;
  }

  const checks = [16000, 32000, 48000, 80000];
  let retryAt = 128000;
  function switched(finished) {
    if (!auto || length < 8000) return false;
    if (bilingual && detected) {
      if ((length >= nextWindow || finished) && switchRecent()) return true;
      // A whole-recording decision would undo a confirmed transition.
      if (!finished || switchedLive) return false;
    }
    if (!finished) {
      // Keep listening after a long initial pause, even if the first few
      // seconds contained no speech. Avoid flipping a confirmed language.
      if (length < (checks[0] ?? (detected ? Infinity : retryAt))) return false;
      if (checks.length) checks.shift();
      else retryAt += 48000;
    }
    const result = detect(0);
    if (!result) return false;
    const threshold = detected ? 0.8 : length >= 32000 ? 0.55 : 0.75;
    if (!finished && result.confidence < threshold) return false;
    detected = true;
    nextWindow = length + probeStep;
    if (result.code === language) return false;
    language = result.code;
    return true;
  }

  function consume(ptr) {
    for (const event of JSON.parse(read(ptr))) {
      if (event.type === "partial") {
        partial = [...event.open, ...event.tail];
        if (partial.length) lastLive = partial;
      }
      if (event.type === "commit" || event.type === "replace") {
        committed = event.type === "replace" ? event.words : committed.concat(event.words);
        partial = [];
      }
    }
  }

  async function decodeEnding(seconds) {
    const offset = sessionStart + Math.round(seconds * 16000);
    if (offset >= length) return [];
    const ptr = audio + offset * 4;
    const other = language === "en" ? native : "en";
    if (detect(offset)?.code !== other) return [];
    await restart(other);
    consume(api.tinyasr_session_push(session, ptr, length - offset));
    consume(api.tinyasr_session_finish(session));
    return committed;
  }

  await restart();
  return async chunk => {
    const finished = chunk === null;
    const offset = length;
    if (chunk) {
      const samples = chunk.subarray(0, maxSamples - length);
      new Float32Array(api.memory.buffer, audio + length * 4, samples.length).set(samples);
      length += samples.length;
    }
    const change = switched(finished);
    if (change) await restart();
    const start = change ? sessionStart : offset;
    if (length > start) consume(api.tinyasr_session_push(session, audio + start * 4, length - start));
    if (finished) consume(api.tinyasr_session_finish(session));
    const words = finished && auto ? await completeEnding(committed, lastLive, decodeEnding)
      : finished ? committed : committed.concat(partial);
    const text = prefix.concat(words).map((word, i) => (i && !word.join ? " " : "") + word.text).join("").trim();
    self.postMessage({ type: finished ? "result" : "partial", text, language: detected ? language : "" });
  };
}

self.onmessage = async event => {
  try {
    const push = await recognize(event.data);
    // A cross-pack switch is asynchronous. Preserve frame order including flush.
    let queue = Promise.resolve();
    self.onmessage = ({ data }) => {
      queue = queue.then(() => push(data)).catch(() => self.postMessage({ type: "error" }));
    };
    self.postMessage({ type: "ready" });
  } catch (error) {
    self.postMessage({ type: error.message === "download" ? "downloadFailed" : "error" });
  }
};
