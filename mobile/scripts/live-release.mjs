import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { folder, mode, site } from "./target.mjs";
import { verifyBundle } from "./signing.mjs";

// Keep the signed channel intact when Workers Builds deploys the site before
// GitHub finishes testing and signing the next release on a separate runner.
const command = process.argv[2];
if (mode !== "production" || !["restore", "verify"].includes(command)) throw new Error("Expected restore or verify in production");
const dir = folder + "/v2/";
async function download(origin, name) {
  const res = await fetch(origin + "/mobile/v2/" + name, {
    redirect: "error", headers: { "Cache-Control": "no-cache" }, signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    throw Object.assign(new Error(`OTA fetch failed: ${origin} ${name} HTTP ${res.status}`), { status: res.status });
  }
  return Buffer.from(await res.arrayBuffer());
}

async function readRelease(origin) {
  const { checksum, signature } = JSON.parse(await download(origin, "latest.json"));
  if (typeof checksum !== "string" || !/^[a-f0-9]{64}$/.test(checksum)) throw new Error("Invalid live checksum");
  const archive = await download(origin, checksum + ".zip");
  verifyBundle({ checksum, signature }, archive);
  return { checksum, signature, archive };
}

const { checksum, signature, archive } = await readRelease(site).catch(error => {
  // Hosted runners can get a 403 on the custom domain. Fetch both files again
  // from the same production Worker's public hostname. Never retry a bad signature.
  if (error.status !== 403 || process.env.GITHUB_ACTIONS !== "true") throw error;
  console.warn(error.message, "Checking the unmumble-prod Worker directly.");
  return readRelease("https://unmumble-prod.koreybadenis.workers.dev");
});
if (command === "restore") {
  mkdirSync(dir, { recursive: true });
  writeFileSync(dir + checksum + ".zip", archive);
  writeFileSync(dir + "latest.json", JSON.stringify({ checksum, signature }) + "\n");
} else if (JSON.parse(readFileSync(dir + "latest.json")).checksum !== checksum) {
  throw new Error("Live channel does not match the signed release");
}
console.log("Verified live OTA", checksum, archive.length, "bytes");
