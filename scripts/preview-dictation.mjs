// Dev-only loopback preview. Use the existing chat fixtures with the real
// composer, microphone and on-device model. Never forward preview API calls.
import { createReadStream, existsSync } from "node:fs";
import { assetPath, browserNative, files, nativeOptions, upstream } from "../lib/dictation/catalog.ts";
import { createServer } from "vite";
import { seed, handleApi, runStreamJob } from "./preview-chat.mjs";

const state = seed();
state.attempts = new Map();
const port = 5186;
const languages = nativeOptions();

async function preview(req, res, next) {
  const path = req.url.split("?")[0];
  if (path.startsWith(assetPath)) {
    const file = files.find(item => path === assetPath + item.name);
    if (!file) return res.writeHead(404).end();
    const local = new URL("../outputs" + path, import.meta.url);
    if (existsSync(local)) return createReadStream(local).pipe(res);
    const response = await fetch(upstream(file));
    if (!response.ok) return res.writeHead(502).end();
    for await (const chunk of response.body) res.write(chunk);
    return res.end();
  }
  if (!req.url.startsWith("/api/")) return next();
  const url = "http://127.0.0.1:" + port + req.url;
  const query = new URL(req.headers.referer || url).searchParams.get("native");
  const saved = /(?:^|; *)preview_native=([a-zA-Z-]+)/.exec(req.headers.cookie || "")?.[1];
  const native = languages.find(item => item.code === (query || saved))?.code || browserNative(req.headers["accept-language"] || "");
  let body = "";
  for await (const chunk of req) body += chunk;
  function json(data) {
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Cache-Control", "no-store");
    res.end(JSON.stringify(data));
  }
  if (path === "/api/integrations") return json({ integrations: [] });
  if (path === "/api/settings/native-language") {
    if (req.method === "PUT") {
      const language = JSON.parse(body).nativeLanguage;
      if (!languages.some(item => item.code === language)) return res.writeHead(400).end();
      res.setHeader("Set-Cookie", "preview_native=" + language + "; Path=/; SameSite=Lax");
      return json({ nativeLanguage: language });
    }
    return json({ nativeLanguage: native, languages });
  }
  await handleApi({
    request: () => ({ method: () => req.method, url: () => url, postDataJSON: () => JSON.parse(body) }),
    fallback: () => res.writeHead(404).end(),
    fulfill: ({ status, contentType, headers, body }) => {
      const payload = JSON.parse(body);
      if (payload.chats) Object.assign(payload, { dictationProvider: null, localDictation: { model: "tinyasr-v10", native } });
      res.writeHead(status, { ...headers, "Content-Type": contentType }).end(JSON.stringify(payload));
    },
    continue: ({ url }) => {
      const job = state.jobs.get(new URL(url).pathname.slice(1));
      res.writeHead(200, {
        "Content-Type": "text/event-stream", "Cache-Control": "no-store",
        "x-vercel-ai-ui-message-stream": "v1",
      });
      return runStreamJob(state, job, res, res);
    },
  }, { state, streamPort: port });
}

// Vite fingerprints plugin names but not cacheDir. Include the directory in
// the fingerprint so cached vinext modules cannot import a second React
// from an earlier preview's optimizer directory on the same origin.
const cacheDir = "node_modules/.vite-dictation-preview";
const app = await createServer({
  cacheDir,
  server: { host: "127.0.0.1", port, strictPort: true },
  plugins: [{
    name: "dictation-preview:" + cacheDir, enforce: "pre",
    configureServer(server) {
      server.middlewares.use((req, res, next) => void preview(req, res, next).catch(next));
    },
  }],
});
await app.listen();
console.log("http://127.0.0.1:" + port + "/settings");
