import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { socialPreviewMetadata } from "../lib/social-preview.ts";
import { isPublicGuestRequest } from "../lib/guest-access.ts";

test("sharing uses the light artwork by default and dark only for an explicit dark preview", () => {
  for (const [value, suffix, url] of [
    [undefined, "", "/"],
    ["light", "", "/"],
    ["unknown", "", "/"],
    [["dark", "light"], "", "/"],
    ["dark", "-dark", "/?preview=dark"],
  ]) {
    const { openGraph, twitter } = socialPreviewMetadata(value);
    assert.equal(openGraph.url, url);
    assert.equal(openGraph.title, "Unmumble — Learn to understand spoken English.");
    assert.equal(twitter.card, "summary_large_image");
    for (const [channel, name, height] of [[openGraph, "og", 630], [twitter, "x", 600]]) {
      const [image] = channel.images;
      assert.equal(image.url, `/${name}${suffix}.png?v=3`);
      assert.equal(image.width, 1200);
      assert.equal(image.height, height);
      assert.match(image.alt, /Learn to understand spoken English/);
      assert.equal(channel.description, "Listen. Check. Repeat. Hear.");
    }
  }
});

test("preview PNGs match the declared size and allow anonymous reads", async () => {
  for (const preview of ["light", "dark"]) {
    const { openGraph, twitter } = socialPreviewMetadata(preview);
    for (const image of [...openGraph.images, ...twitter.images]) {
      const url = new URL(image.url, "https://unmumble.online");
      const png = await readFile(new URL(`../public${url.pathname}`, import.meta.url));
      assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
      assert.equal(png.readUInt32BE(16), image.width);
      assert.equal(png.readUInt32BE(20), image.height);
      assert.ok(png.length < 600_000, "keep link previews within the WhatsApp size budget");
      for (const method of ["GET", "HEAD"]) {
        assert.equal(isPublicGuestRequest(new Request(url, { method })), true);
      }
      assert.equal(isPublicGuestRequest(new Request(url, { method: "POST" })), false);
    }
  }
});
