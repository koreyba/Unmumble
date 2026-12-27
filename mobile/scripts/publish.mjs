import { execFileSync } from "node:child_process";
import { createHash, sign, verify } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync, utimesSync } from "node:fs";
import { folder, mode } from "./target.mjs";
import { productionKey, pinnedKey, testKey } from "./signing.mjs";

const key = mode === "production" ? readFileSync(productionKey) : testKey();
const sites = {
  production: "https://unmumble.online", stage: "https://unmumble-preview.koreybadenis.workers.dev",
  "device-test": "http://localhost:8799",
};
if (!readFileSync("www/mobile-runtime.js", "utf8").includes(sites[mode] + "/mobile/v2/")) {
  throw Error("Wrong OTA environment. Rebuild the mobile bundle.");
}

// Identical inputs produce the same bundle ID across deployments.
const files = readdirSync("www", { recursive: true, withFileTypes: true })
  .filter(entry => !entry.isDirectory()).map(entry => {
    if (!entry.isFile() || !/^[\w.-]+$/.test(entry.name) || entry.name.startsWith(".") ||
        !/\.(js|html|css|json|svg|png)$/.test(entry.name)) throw Error("Unexpected file in mobile bundle");
    const path = entry.parentPath + "/" + entry.name;
    utimesSync(path, 946684800, 946684800);
    return path.slice(4);
  }).sort();
for (const required of ["index.html", "selection.html", "trainer.html"]) {
  if (!files.includes(required)) throw Error("Missing " + required);
}
const archive = execFileSync("zip", ["-X", "-q", "-", "-@"], {
  cwd: "www", input: files.join("\n") + "\n", maxBuffer: 25_000_000, env: { ...process.env, TZ: "UTC" },
});
const checksum = createHash("sha256").update(archive).digest("hex");
const signature = sign("sha256", archive, key);
if (!verify("sha256", archive, pinnedKey(), signature)) throw Error("The OTA key does not match this native build.");
const root = folder + "/v2/";
mkdirSync(root, { recursive: true });
const latest = root + "latest.json";
if (existsSync(latest) && JSON.parse(readFileSync(latest)).checksum !== checksum) {
  writeFileSync(root + "previous.json", readFileSync(latest));
}
writeFileSync(root + checksum + ".zip", archive);
writeFileSync(latest + ".tmp", JSON.stringify({ checksum, signature: signature.toString("base64") }) + "\n");
renameSync(latest + ".tmp", latest);
console.log("Prepared signed update in", root, checksum);
