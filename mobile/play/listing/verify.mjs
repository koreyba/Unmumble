import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const file = name => new URL(name, import.meta.url);

function text(name, limit) {
  const value = readFileSync(file(name), "utf8").trim();
  const length = [...value].length;
  assert.ok(length > 0 && length <= limit, name + " exceeds limit or is empty");
  return value;
}

async function png(name, width, height, channels) {
  const image = sharp(fileURLToPath(file(name)));
  const info = await image.metadata();
  assert.deepEqual([info.format, info.width, info.height, info.channels, info.depth, info.space],
    ["png", width, height, channels, "uchar", "srgb"], name);
  assert.ok((await image.stats()).isOpaque, name);
}

await png("icon.png", 512, 512, 4);
assert.ok(statSync(file("icon.png")).size <= 1024 * 1024);

for (const locale of ["en-US", "ru-RU"]) {
  const title = text(locale + "/title.txt", 30);
  const short = text(locale + "/short-description.txt", 80);
  const full = text(locale + "/full-description.txt", 4000);
  const notes = text(locale + "/release-notes.txt", 500);
  assert.doesNotMatch(title + short, /[\r\n]/);
  await png(locale + "/feature-graphic.png", 1024, 500, 3);

  const shots = readdirSync(file(locale + "/phone")).filter(name => name.endsWith(".png")).sort();
  assert.ok(shots.length >= 4 && shots.length <= 8);
  const images = ["icon.png", "feature-graphic.png"];
  for (const name of shots) {
    await png(locale + "/phone/" + name, 1080, 1920, 3);
    images.push("phone/" + name);
  }

  const rows = readFileSync(file(locale + "/alt-text.tsv"), "utf8").trim().split(/\r?\n/);
  assert.equal(rows.shift(), "file\talt");
  assert.deepEqual(rows.map(row => row.split("\t")[0]), images);
  for (const row of rows) {
    const [name, alt, extra] = row.split("\t");
    assert.ok(alt?.trim() && [...alt].length <= 140 && extra === undefined, name);
  }
  console.log(locale, shots.length, "phone captures. Character counts for title, short, full and release notes",
    [title, short, full, notes].map(item => [...item].length));
}
