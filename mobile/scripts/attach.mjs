import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { createHash, verify } from "node:crypto";
import { fileURLToPath } from "node:url";
import { folder, mode } from "./target.mjs";
import { pinnedKey } from "./signing.mjs";

// Run only after the web build has finished and before uploading its static assets.
const dist = fileURLToPath(new URL("../../dist", import.meta.url));
const build = JSON.parse(readFileSync(dist + "/server/wrangler.json"));
if (mode === "device-test" || build.name !== (mode === "production" ? "unmumble-prod" : "unmumble-preview")) {
  throw new Error("Refusing to attach OTA to a different environment.");
}
const source = folder + "/v2/";
const dest = dist + "/client/mobile/v2/";
const manifests = ["latest.json", "previous.json"].filter(file => file === "latest.json" || existsSync(source + file));
const archives = manifests.map(file => {
  const { checksum, signature } = JSON.parse(readFileSync(source + file));
  if (!/^[a-f0-9]{64}$/.test(checksum)) throw new Error("Bad checksum");
  const zip = checksum + ".zip";
  const bytes = readFileSync(source + zip);
  if (createHash("sha256").update(bytes).digest("hex") !== checksum ||
      !verify("sha256", bytes, pinnedKey(), Buffer.from(signature, "base64"))) throw new Error("Invalid OTA archive");
  return zip;
});
mkdirSync(dest, { recursive: true });
for (const name of [...archives, "latest.json"]) copyFileSync(source + name, dest + name);
const headers = dist + "/client/_headers";
if (!existsSync(headers) || !readFileSync(headers, "utf8").includes("/mobile/v2/latest.json")) {
  appendFileSync(headers, "\n/mobile/v2/latest.json\n  Cache-Control: no-store\n  X-Content-Type-Options: nosniff\n");
}
console.log("Verified OTA assets are ready for deployment.");
