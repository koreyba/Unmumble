import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { socialPreviewMetadata } from "../lib/social-preview.ts";
import { isPublicGuestRequest } from "../lib/guest-access.ts";
import { previewVideoResponse } from "../worker/preview-video.ts";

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

test("the homepage pairs its light poster with a public, fast-start MP4", async () => {
  const { openGraph, twitter } = socialPreviewMetadata(undefined, "home");
  assert.equal(openGraph.type, "video.other");
  assert.deepEqual(openGraph.images, socialPreviewMetadata().openGraph.images);
  assert.deepEqual(twitter, socialPreviewMetadata().twitter);
  const [video] = openGraph.videos;
  assert.equal(video.type, "video/mp4");
  const url = new URL(video.url, "https://unmumble.online");
  const data = await readFile(new URL(`../public${url.pathname}`, import.meta.url));
  assert.equal(data.toString("ascii", 4, 8), "ftyp");
  assert.ok(data.length < 1_000_000, "keep the preview small enough to serve byte ranges in memory");
  assert.ok(data.indexOf("moov") > 0 && data.indexOf("moov") < data.indexOf("mdat"));
  for (const method of ["GET", "HEAD"]) {
    assert.ok(isPublicGuestRequest(new Request(url, { method })));
  }
  assert.equal(isPublicGuestRequest(new Request(url, { method: "POST" })), false);
  for (const meta of [socialPreviewMetadata(), socialPreviewMetadata("dark", "home")]) {
    assert.equal(meta.openGraph.type, "website");
    assert.equal(meta.openGraph.videos, undefined);
  }
});

test("video probes support bounded, open and suffix ranges when the asset binding sends a full file", async () => {
  for (const [range, status, contentRange, body] of [
    ["bytes=0-1", 206, "bytes 0-1/6", "ab"],
    ["bytes=3-", 206, "bytes 3-5/6", "def"],
    ["bytes=-2", 206, "bytes 4-5/6", "ef"],
    ["bytes=4-99", 206, "bytes 4-5/6", "ef"],
    ["bytes=6-", 416, "bytes */6", ""],
    ["bytes=0-1,4-5", 200, null, "abcdef"],
  ]) {
    const request = new Request("https://unmumble.online/og-video.mp4", { headers: { Range: range } });
    const asset = new Response("abcdef", { headers: { "Content-Type": "video/mp4" } });
    const response = await previewVideoResponse(request, asset);
    assert.equal(response.status, status);
    assert.equal(response.headers.get("Content-Range"), contentRange);
    assert.equal(await response.text(), body);
  }
});
