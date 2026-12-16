import { expect, test } from "@playwright/test";

test("shared links expose the chosen image in initial HTML for crawlers", async ({ request }) => {
  for (const [path, suffix] of [
    ["/", ""],
    ["/?preview=dark", "-dark"],
    ["/?preview=unknown", ""],
    ["/videos", ""],
    ["/trainer?phrase=hello", ""],
  ]) {
    const response = await request.get(path);
    expect(response.ok()).toBe(true);
    const html = await response.text();
    const head = html.split("</head>")[0];
    if (path === "/" || path === "/?preview=unknown") {
      expect(head).toContain('property="og:type" content="video.other"');
      expect(head).toContain('property="og:video" content="https://unmumble.online/og-video.mp4?v=4"');
      expect(head).toContain('property="og:video:secure_url" content="https://unmumble.online/og-video.mp4?v=4"');
      expect(head).toContain('property="og:video:type" content="video/mp4"');
      expect(head).toContain('property="og:video:width" content="1200"');
      expect(head).toContain('property="og:video:height" content="630"');
    } else {
      expect(head).not.toContain('property="og:video');
    }
    expect(html).toContain(`property="og:image" content="https://unmumble.online/og${suffix}.png?v=3"`);
    expect(html).toContain('property="og:image:width" content="1200"');
    expect(html).toContain('property="og:image:height" content="630"');
    expect(html).toContain(`name="twitter:image" content="https://unmumble.online/x${suffix}.png?v=3"`);
    expect(html).toContain('name="twitter:image:width" content="1200"');
    expect(html).toContain('name="twitter:image:height" content="600"');
    expect(html).toContain('rel="apple-touch-icon" href="/brand/apple-180.png?v=2"');
  }
  for (const filename of ["og.png", "og-dark.png", "x.png", "x-dark.png"]) {
    const response = await request.get(`/${filename}?v=3`);
    expect(response.ok()).toBe(true);
    expect(response.headers()["content-type"]).toContain("image/png");
  }
});

test("trainer and video pages declare the same loadable favicon", async ({ request }) => {
  for (const path of ["/videos", "/trainer?phrase=hello", "/trainer.html?phrase=hello"]) {
    const response = await request.get(path);
    expect(response.ok()).toBe(true);
    expect(await response.text()).toContain('rel="icon" href="/favicon.svg?v=9" type="image/svg+xml"');
  }
  const icon = await request.get("/favicon.svg?v=9");
  expect(icon.ok()).toBe(true);
  expect(icon.headers()["content-type"]).toContain("image/svg+xml");
});
