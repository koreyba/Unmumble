// Optional loopback and CI fixtures. Real deployments stream packs on demand.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { assetPath, speechPlan, upstream } from "../lib/dictation/catalog.ts";

const dir = new URL("../outputs" + assetPath, import.meta.url);
await mkdir(dir, { recursive: true });

async function prepare(file) {
  const path = new URL(file.name, dir);
  const matches = data => createHash("sha256").update(data).digest("hex") === file.sha;
  const cached = await readFile(path).catch(() => null);
  if (cached && matches(cached)) return;
  const response = await fetch(upstream(file), { signal: AbortSignal.timeout(90000) });
  if (!response.ok) throw new Error("Cannot download " + file.name);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!matches(bytes)) throw new Error("Unexpected TinyASR asset " + file.name);
  await writeFile(path, bytes);
}
await Promise.all(speechPlan("de", "auto").files.map(prepare));
