import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { folder, mode, site } from "./target.mjs";
import { verifyBundle } from "./signing.mjs";

// Keep the signed channel intact when Workers Builds deploys the site before
// GitHub finishes testing and signing the next release on a separate runner.
const command = process.argv[2];
if (mode !== "production" || !["restore", "verify"].includes(command)) throw new Error("Expected restore or verify in production");
const dir = folder + "/v2/";
async function download(name) {
  const res = await fetch(site + "/mobile/v2/" + name, {
    redirect: "error", headers: { "Cache-Control": "no-cache" }, signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error("OTA fetch failed: " + res.status);
  return Buffer.from(await res.arrayBuffer());
}

const { checksum, signature } = JSON.parse(await download("latest.json"));
if (typeof checksum !== "string" || !/^[a-f0-9]{64}$/.test(checksum)) throw new Error("Invalid live checksum");
const zip = checksum + ".zip";
const archive = await download(zip);
verifyBundle({ checksum, signature }, archive);
if (command === "restore") {
  mkdirSync(dir, { recursive: true });
  writeFileSync(dir + zip, archive);
  writeFileSync(dir + "latest.json", JSON.stringify({ checksum, signature }) + "\n");
} else if (JSON.parse(readFileSync(dir + "latest.json")).checksum !== checksum) {
  throw new Error("Live channel does not match the signed release");
}
console.log("Verified live OTA", checksum, archive.length, "bytes");
