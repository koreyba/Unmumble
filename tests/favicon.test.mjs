import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("the browser icon uses a self-contained, square illustration of the listener", async () => {
  const svg = await readFile(new URL("../public/favicon.svg", import.meta.url), "utf8");
  assert.match(svg, /viewBox="0 0 64 64"/);
  assert.match(svg, /id="hair"[^>]*fill="#242322"/);
  assert.match(svg, /id="face"[^>]*fill="#fff6e8"/);
  assert.doesNotMatch(svg, /<(image|text|script)\b|href=/);
});

test("the headband and earcup use the same red as the homepage listener", async () => {
  const svg = await readFile(new URL("../public/favicon.svg", import.meta.url), "utf8");
  const source = await readFile(new URL("../app/components/listener.tsx", import.meta.url), "utf8");
  const red = source.match(/const red = "(#[a-f0-9]+)"/)?.[1];
  assert.ok(red);
  assert.equal(svg.match(/id="headband"[^>]*stroke="([^"]+)"/)?.[1], red);
  assert.equal(svg.match(/id="earcup"[^>]*fill="([^"]+)"/)?.[1], red);
});

test("root layout serves the favicon from the current host", async () => {
  const layout = await readFile(new URL("../app/layout.tsx", import.meta.url), "utf8");

  assert.match(layout, /<link rel="icon" href="\/favicon\.svg\?v=9" type="image\/svg\+xml" \/>/);
});

test("standalone trainer serves the same favicon as the app pages", async () => {
  const trainer = await readFile(new URL("../public/trainer.html", import.meta.url), "utf8");
  const head = trainer.match(/<head>([\s\S]*?)<\/head>/)?.[1] ?? "";

  assert.equal(head.includes('<link rel="icon" href="/favicon.svg?v=9" type="image/svg+xml" />'), true);
});

test("the ICO fallback includes 16, 32 and 48 pixel listener icons", async () => {
  const ico = await readFile(new URL("../public/favicon.ico", import.meta.url));
  assert.equal(ico.readUInt16LE(2), 1);
  assert.equal(ico.readUInt16LE(4), 3);
  for (const [index, size] of [16, 32, 48].entries()) {
    const entry = 6 + index * 16;
    assert.equal(ico[entry], size);
    assert.equal(ico[entry + 1], size);
    const start = ico.readUInt32LE(entry + 12);
    const length = ico.readUInt32LE(entry + 8);
    const png = await readFile(new URL(`../public/favicon-${size}.png`, import.meta.url));
    assert.deepEqual(ico.subarray(start, start + length), png);
  }
});
