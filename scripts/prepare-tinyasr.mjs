// Optional loopback and CI fixtures. Real deployments stream packs on demand.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { speechAssets } from "../worker/speech-catalog.ts";
import { prepareTinyAsr } from "./speech-models.mjs";
import { mkdir } from "node:fs/promises";
import { assetPath, speechPlan } from "../lib/dictation/catalog.ts";

const dir = new URL("../outputs" + assetPath, import.meta.url);
await mkdir(dir, { recursive: true });

const required = speechPlan("de", "auto").files;
await Promise.all(required.map(file => prepareTinyAsr(file, new URL(file.name, dir))));

// Keep the browser journey on the built Worker and real model bytes, with no
// Cloudflare credentials or touches to a developer's usual local bindings.
if (process.argv.includes("--preview")) {
  const local = (...args) => execFileSync(fileURLToPath(new URL("../node_modules/.bin/wrangler", import.meta.url)), [
    ...args, "--config", "wrangler.preview.jsonc", "--local", "--persist-to", "./outputs/preview-bindings",
  ], { env: { ...process.env, CI: "true", WRANGLER_SEND_METRICS: "false" } });
  local("d1", "migrations", "apply", "DB");
  for (const file of required) {
    const { key } = speechAssets.get(assetPath + file.name);
    local("r2", "object", "put", "unmumble-speech-models/" + key, "--file", fileURLToPath(new URL(file.name, dir)));
  }
}
