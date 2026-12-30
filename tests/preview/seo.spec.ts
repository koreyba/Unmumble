import { expect, test, type Page } from "@playwright/test";
import english from "../../locales/en.json" with { type: "json" };
import ukrainian from "../../locales/uk.json" with { type: "json" };
import russian from "../../locales/ru.json" with { type: "json" };

test.use({ javaScriptEnabled: false });

const origin = "https://unmumble.online";

async function checkHead(page: Page, path: string, previewPath = path) {
  const title = await page.locator("head title").textContent();
  const description = await page.locator('head meta[name="description"]').getAttribute("content");
  expect(title).toContain("Unmumble");
  expect(description).toBeTruthy();
  await expect(page.locator('head meta[property="og:url"]')).toHaveAttribute("content", origin + previewPath);
  for (const [prefix, attribute] of [["og", "property"], ["twitter", "name"]]) {
    await expect(page.locator(`head meta[${attribute}="${prefix}:title"]`)).toHaveAttribute("content", title!);
    await expect(page.locator(`head meta[${attribute}="${prefix}:description"]`)).toHaveAttribute("content", description!);
  }
  return { title, description };
}

test("sitemap pages have distinct initial metadata and clean canonical links", async ({ page, request }) => {
  const sitemap = await (await request.get("/sitemap.xml")).text();
  const urls = [...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map(match => new URL(match[1]));
  expect(urls.length).toBeGreaterThan(0);
  const titles = new Set();
  const descriptions = new Set();
  for (const { pathname, href } of urls) {
    const response = await page.goto(pathname + "?utm_source=test&view=focus");
    expect(response?.status(), pathname).toBe(200);
    expect(response?.headers()["x-robots-tag"]).toBeUndefined();
    await expect(page.locator('head link[rel="canonical"]')).toHaveAttribute("href", href);
    await expect(page.locator('head meta[name="robots"]')).toHaveCount(0);
    const { title, description } = await checkHead(page, pathname);
    titles.add(title);
    descriptions.add(description);
    await expect(page.locator('script[type="application/ld+json"]')).toHaveCount(pathname === "/" ? 1 : 0);
  }
  expect(titles.size).toBe(urls.length);
  expect(descriptions.size).toBe(urls.length);
});

test("language preference applies to search, sharing and structured data before scripts run", async ({ page, context }) => {
  await page.goto("/");
  expect((await checkHead(page, "/")).description).toBe(english["seo.home.description"]);
  await context.addCookies([{ name: "unmumble_ui", value: "ru", url: page.url() }]);
  await page.goto("/?preview=dark");
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", origin + "/");
  const { description } = await checkHead(page, "/", "/?preview=dark");
  expect(description).toBe(russian["seo.home.description"]);
  const json = await page.locator('script[type="application/ld+json"]').textContent();
  expect(JSON.parse(json!)["@graph"]).toMatchObject([
    { "@type": "WebSite", name: "Unmumble", url: origin + "/" },
    { "@type": "WebApplication", name: "Unmumble", description, applicationCategory: "EducationalApplication" },
  ]);
  await page.goto("/ai");
  await expect(page).toHaveTitle(russian["seo.ai.title"] + " | Unmumble");
});

test.describe("Ukrainian search and link previews", () => {
  test.use({ locale: "uk-UA" });

  test("regional locale selects Ukrainian copy before JavaScript runs", async ({ page }) => {
    for (const section of ["home", "library", "extension", "ai", "beta", "practice", "chat", "videos", "settings"] as const) {
      const path = section === "home" ? "/" : `/${section}`;
      await page.goto(path);
      await expect(page.locator("html")).toHaveAttribute("lang", "uk");
      const title = section === "settings" ? ukrainian["nav.settings"] : ukrainian[`seo.${section}.title`];
      expect(await checkHead(page, path)).toEqual({
        title: title + " | Unmumble",
        description: ukrainian[`seo.${section}.description`],
      });
    }
    await page.goto("/delete-account");
    const deletion = await checkHead(page, "/delete-account");
    expect(deletion.title).toContain("Як видалити");
    expect(deletion.description).toContain("англійською");
  });
});

test("personal pages never expose query values in previews or advertise a canonical URL", async ({ page }) => {
  for (const path of ["/practice", "/chat", "/videos", "/progress", "/settings", "/logout", "/trainer"]) {
    await page.goto(path + "?chat=private-id&phrase=private-word");
    await expect(page.locator('head meta[name="robots"]')).toHaveAttribute("content", "noindex");
    await expect(page.locator('head link[rel="canonical"]')).toHaveCount(0);
    const { title, description } = await checkHead(page, path);
    expect(title + " " + description).not.toContain("private-");
  }
});
