// Manual release operation. No network access on import or in a normal build.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { copyFile, mkdir, mkdtemp, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { assetPath, upstream } from "../lib/dictation/catalog.ts";
import { kokoroFiles, kokoroPath } from "../lib/kokoro/assets.ts";
import { speechAssets } from "../worker/speech-catalog.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const outputs = join(root, "outputs");
const bucket = "unmumble-speech-models";
const revision = "1939ad2a8e416c0acfeecc08a694d14ef25f2231";
const hf = "https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/" + revision;
const model = {
  name: "model.onnx", size: 325532232,
  sha: "8fbea51ea711f2af382e88c833d9e288c6dc82ce5e98421ea61c058ce21a34cb",
};
const run = promisify(execFile);

export async function verifyFile(path, file) {
  if ((await stat(path)).size !== file.size) throw new Error("Wrong length for " + file.name);
  const digest = createHash("sha256");
  for await (const chunk of createReadStream(path)) digest.update(chunk);
  if (digest.digest("hex") !== file.sha) throw new Error("Wrong digest for " + file.name);
}

// Local fixtures and publication may use the deployed, public release if
// the pinned GitHub revision vanishes. Never send account headers or cookies.
export async function fetchTinyAsr(file) {
  for (const url of [upstream(file), "https://unmumble.online" + assetPath + file.name]) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(45_000), redirect: "error", credentials: "omit" });
      if (response.status !== 200) {
        await response.body?.cancel();
        continue;
      }
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length === file.size && createHash("sha256").update(bytes).digest("hex") === file.sha) return bytes;
    } catch { /* Try the other verified copy. */ }
  }
  throw new Error("Cannot fetch a verified TinyASR file: " + file.name);
}

export async function prepareTinyAsr(file, path) {
  try {
    await verifyFile(path, file);
  } catch {
    await writeFile(path, await fetchTinyAsr(file));
  }
}

async function download(url, path, file) {
  try {
    await verifyFile(path, file);
    return;
  } catch {
    // Replace missing or stale local sources only after verifying the new file.
  }
  const tmp = path + ".part";
  await run("curl", ["--fail", "--silent", "--show-error", "--location", "--retry", "3",
    "--proto", "=https", "--max-time", "600", "--output", tmp, url]);
  await verifyFile(tmp, file);
  await rename(tmp, path);
}

async function splitModel() {
  const path = join(outputs, "speech", model.name);
  await download(hf + "/onnx/model.onnx", path, model);
  let start = 0;
  for (const file of kokoroFiles.filter(f => f.name.startsWith("model."))) {
    const end = start + file.size - 1;
    await pipeline(createReadStream(path, { start, end }), createWriteStream(join(outputs, kokoroPath, file.name)));
    start = end + 1;
  }
  if (start !== model.size) throw new Error("Incomplete model");
}

async function prepare({ family, path, file }) {
  if (family === "tinyasr") return prepareTinyAsr(file, path);
  if (file.name.startsWith("model.")) return;
  if (file.name.endsWith(".mp3")) return copyFile(join(root, "scripts/kokoro-demos", file.name), path);
  if (/^[ab][mf]_/.test(file.name)) return download(hf + "/voices/" + file.name, path, file);
  await copyFile(join(root, "node_modules/misaki-js/data", file.name), path);
}

async function wrangler(action, key, path) {
  const args = ["r2", "object", action, bucket + "/" + key, "--remote", "--file", path, "--config", "wrangler.production.jsonc"];
  await run(join(root, "node_modules/.bin/wrangler"), args, {
    cwd: root, env: { ...process.env, CI: "true", WRANGLER_SEND_METRICS: "false" },
  });
}

async function each(entries, task) {
  const queue = entries.values();
  // Finish in-flight readbacks before cleanup if another transfer fails.
  let failure;
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (const entry of queue) {
      if (failure) return;
      try {
        await task(entry);
      } catch (error) {
        failure = error;
      }
    }
  }));
  if (failure) throw failure;
}

async function main(mode, subset = "all") {
  if (!["prepare", "publish", "verify", "restore"].includes(mode) || !["all", "tinyasr", "kokoro", "demos"].includes(subset)) {
    throw new Error("Usage: node scripts/speech-models.mjs prepare|publish|verify|restore [all|tinyasr|kokoro|demos]");
  }
  const assets = [...speechAssets].map(([url, asset]) => ({ ...asset, path: join(outputs, url) }))
    .filter(({ family, file }) => subset === "all" || subset === (file.name.endsWith(".mp3") ? "demos" : family));
  if (!assets.length) throw new Error("No matching assets");
  await mkdir(join(outputs, "speech"), { recursive: true });
  if (mode === "prepare" || mode === "restore") {
    await mkdir(join(outputs, assetPath), { recursive: true });
    await mkdir(join(outputs, kokoroPath), { recursive: true });
  }
  if (mode === "prepare") {
    if (assets.some(({ file }) => file.name.startsWith("model."))) await splitModel();
    await each(assets, prepare);
  }
  // Reject the whole publication before uploading anything if a source is missing or corrupt.
  if (mode === "prepare" || mode === "publish") await each(assets, ({ path, file }) => verifyFile(path, file));
  if (mode !== "prepare") {
    const dir = await mkdtemp(join(outputs, "speech", "readback-"));
    try {
      await each(assets, async ({ path, key, file }) => {
        if (mode === "publish") await wrangler("put", key, path);
        const remote = join(dir, file.name);
        await wrangler("get", key, remote);
        await verifyFile(remote, file);
        if (mode === "restore") await rename(remote, path);
        else await rm(remote);
        console.log("Verified " + key + " " + file.name);
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
  const bytes = assets.reduce((sum, { file }) => sum + file.size, 0);
  console.log(mode + " complete: " + assets.length + " files, " + bytes + " bytes");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main(...process.argv.slice(2));
