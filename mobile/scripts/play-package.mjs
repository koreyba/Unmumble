// Copy only the signed Play binary and store materials. No credentials, APK or OTA.
import "../play/listing/verify.mjs";
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, posix } from "node:path";
import { fileURLToPath } from "node:url";

const mobile = fileURLToPath(new URL("../", import.meta.url));
const root = join(mobile, "release/play");
const commit = process.env.GITHUB_SHA ?? "main";
if (!/^(?:main|[a-f0-9]{40})$/.test(commit)) throw new Error("Invalid source revision");
const base = "https://github.com/koreyba/Unmumble/blob/" + commit + "/";
const hashes = [];
if (lstatSync(root, { throwIfNoEntry: false })) throw new Error("Use a clean mobile/release/play directory");
mkdirSync(root, { recursive: true });

function include(source, target = source) {
  const path = join(mobile, source);
  if (!lstatSync(path).isFile()) throw new Error("Expected a file at " + source);
  let bytes = readFileSync(path);
  if (source.endsWith(".md")) {
    // Keep references to the code usable after extraction outside the repository.
    bytes = Buffer.from(bytes.toString().replace(/\]\((\.\.\/[^)]+)\)/g, (_, relative) =>
      "](" + base + posix.join("mobile", posix.dirname(source), relative) + ")"));
  }
  mkdirSync(posix.dirname(join(root, target)), { recursive: true });
  writeFileSync(join(root, target), bytes, { flag: "wx" });
  hashes.push(createHash("sha256").update(bytes).digest("hex") + "  " + target);
}

include("release/mobile/unmumble.aab", "unmumble.aab");
include("GOOGLE_PLAY.md");
for (const name of ["data-safety.md", "review-access.txt", "closed-test.md", "listing/README.md", "listing/icon.png"]) {
  include("play/" + name);
}
for (const locale of ["en-US", "ru-RU"]) {
  const dir = "play/listing/" + locale + "/";
  for (const name of ["title.txt", "short-description.txt", "full-description.txt", "release-notes.txt", "alt-text.tsv", "feature-graphic.png"]) {
    include(dir + name);
  }
  for (const name of readdirSync(join(mobile, dir, "phone")).sort()) {
    if (/^\d{2}-[a-z-]+\.png$/.test(name)) include(dir + "phone/" + name);
  }
}
writeFileSync(join(root, "SHA256SUMS"), hashes.join("\n") + "\n");
console.log("Play package ready.", hashes.length, "files plus checksum list.");
