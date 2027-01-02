import { expect, test } from "@playwright/test";
import { GERMAN_HOME_SAMPLES } from "../../lib/catalog/german";

test("the homepage waits for the course and sends each German sample to the German trainer", async ({ page }) => {
  const session = Promise.withResolvers<void>();
  let lookups = 0;
  await page.addInitScript(() => {
    // A previous English device default must not override this tab.
    localStorage.setItem("unmumble.study", "en");
    sessionStorage.setItem("unmumble.study", "de");
  });
  await page.route("**/api/session", async route => {
    lookups++;
    await session.promise;
    await route.fulfill({ json: { user: { id: "learner" } } });
  });
  await page.route("https://youglish.com/**", route => route.abort());
  await page.goto("/");
  const samples = page.locator(".home-example");
  try {
    await expect(samples.first()).toBeHidden();
  } finally {
    session.resolve();
  }
  await expect(samples.first()).toBeVisible();
  expect(lookups).toBe(1);
  await expect(samples.locator('strong[lang="de"]')).toHaveText(GERMAN_HOME_SAMPLES.map(item => item.phrase));
  await expect(samples.locator("small")).toHaveText(["Good morning", "Thank you very much", "I don’t know"]);
  await expect(page.locator("main")).not.toContainText("English");
  await expect(page.locator(".home-actions a[href='/library']")).toBeVisible();
  for (const [index, { phrase }] of GERMAN_HOME_SAMPLES.entries()) {
    await expect(samples.nth(index)).toHaveAttribute("href", "/trainer?phrase=" + encodeURIComponent(phrase) + "&play=1&study=de");
  }
  await samples.last().click();
  await expect(page).toHaveURL(/\/trainer\?.*study=de/);
  await expect(page.locator("#viewerPhrase")).toHaveText("Ich weiß nicht");
  expect(await page.evaluate(() => localStorage.getItem("unmumble.study"))).toBe("en");
});

test("signed-out visitors keep the English samples after a German session expires", async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: "unmumble_ui", value: "de", url: baseURL! }]);
  await page.addInitScript(() => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.setItem("unmumble.study", "de");
  });
  await page.route("**/api/session", route => route.fulfill({ json: { user: null } }));
  await page.goto("/", { waitUntil: "commit" });
  await expect(page.locator("html")).toHaveAttribute("lang", "de");
  await expect(page.locator(".home-example").first()).toBeVisible();
  await expect(page.locator('.home-example strong[lang="en"]')).toHaveText(["did you", "tell him", "I was gonna say"]);
  await expect(page.locator('.home-example[href$="study=en"]')).toHaveCount(3);
});

test("an unavailable session cannot mix the guest library into a German tab", async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("unmumble.study", "de"));
  await page.route("**/api/session", route => route.fulfill({ status: 503 }));
  const requests: string[] = [];
  page.on("request", req => { if (req.url().includes("/api/catalog")) requests.push(req.url()); });
  await page.goto("/library");
  await expect(page.getByText("Could not load account phrases.")).toBeVisible();
  expect(requests).toEqual([]);
  await expect(page.locator(".phrase-row")).toHaveCount(0);
});
