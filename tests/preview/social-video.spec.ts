import { expect, test } from "@playwright/test";

// Vite's dev server supports ranges by default, so check the built Worker.
test("link preview clients can inspect and stream the homepage video anonymously", async ({ request }) => {
  const path = "/og-video.mp4?v=4";
  const response = await request.head(path);
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("video/mp4");
  expect(response.headers()["accept-ranges"]).toBe("bytes");
  const range = await request.get(path, { headers: { Range: "bytes=0-31" } });
  expect(range.status()).toBe(206);
  expect(range.headers()["content-range"]).toMatch(/^bytes 0-31\/\d+$/);
  const start = await range.body();
  expect(start.length).toBe(32);
  expect(start.toString("ascii", 4, 8)).toBe("ftyp");
});
