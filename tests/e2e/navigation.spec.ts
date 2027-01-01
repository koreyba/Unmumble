import { expect, test } from "@playwright/test";
import { stubCatalog } from "./helpers/catalog";

const pages = [
  { path: "/library", label: "Library", heading: "Library" },
  { path: "/practice", label: "Practice", heading: "Practice" },
  { path: "/chat", label: "AI Chat", heading: "AI Chat" },
  { path: "/videos", label: "Videos", heading: "Videos" },
  { path: "/settings", label: "Settings", heading: "Settings" },
];

test.describe("site navigation", () => {
  test.beforeEach(async ({ page }) => {
    await stubCatalog(page);
  });

  for (const { path, label, heading } of pages) {
    test(`${path} opens its own page without runtime errors`, async ({ page }) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("console", (message) => {
        if (message.type() === "error" && !/Failed to load resource/.test(message.text())) errors.push(message.text());
      });

      await page.goto(path);
      await expect(page.locator("h1", { hasText: heading })).toBeAttached();
      await expect(page.getByRole("link", { name: label, exact: true })).toHaveAttribute("aria-current", "page");
      expect(errors).toEqual([]);
    });
  }

  test("primary navigation moves between sections", async ({ page }) => {
    await page.goto("/library");
    const nav = page.getByRole("navigation", { name: "Primary navigation" });
    await expect(nav).toBeVisible();

    await nav.getByRole("link", { name: "Practice" }).click();
    await expect(page).toHaveURL(/\/practice$/);
    await nav.getByRole("link", { name: "Videos" }).click();
    await expect(page).toHaveURL(/\/videos$/);
  });

  test("the tab bar is docked to the bottom on phones and stays on top on desktop", async ({ page, isMobile }) => {
    await page.goto("/library");
    const nav = page.getByRole("navigation", { name: "Primary navigation" });
    const box = await nav.boundingBox();
    const viewport = page.viewportSize();
    expect(box).not.toBeNull();
    if (isMobile) {
      expect(box!.y + box!.height).toBeGreaterThan(viewport!.height - 4);
      await expect(nav.locator(".site-primary-link-icon").first()).toBeVisible();
    } else {
      expect(box!.y).toBeLessThan(120);
      await expect(nav.locator(".site-primary-link-icon").first()).toBeHidden();
    }
  });

  test("the theme switch flips the palette and remembers the choice", async ({ page }) => {
    await page.goto("/library");
    const root = page.locator("html");
    const toggle = page.getByRole("button", { name: /Switch to (light|dark) theme/ });
    const before = await root.getAttribute("data-theme");

    await toggle.click();
    const after = await root.getAttribute("data-theme");
    expect(after).not.toBe(before);

    await page.reload();
    await expect(root).toHaveAttribute("data-theme", after!);
  });
});

test.describe("localized phone tabs", () => {
  test.use({ locale: "ru-RU", viewport: { width: 400, height: 740 } });

  for (const path of ["/library", "/trainer?phrase=did+you"]) {
    test(`tabs adapt to larger text and recover when space returns on ${path}`, async ({ page }) => {
      await stubCatalog(page);
      await page.route("https://youglish.com/**", route => route.abort());
      await page.goto(path);
      const nav = page.locator(".site-primary-links");
      const labels = nav.locator(".site-primary-link-label");
      const icon = nav.locator(".site-primary-link-svg").first();
      await expect(labels.first()).toHaveText("Библиотека");
      await expect(icon).toHaveCSS("width", "22px");
      const gaps = await labels.evaluateAll(items => {
        const text = items.map(item => {
          const range = document.createRange();
          range.selectNodeContents(item);
          return range.getBoundingClientRect();
        });
        return text.slice(1).map((rect, i) => rect.left - text[i].right);
      });
      expect(Math.min(...gaps)).toBeGreaterThanOrEqual(11.5); // Allow subpixel rounding.

      // Simulate a larger WebView text scale without resizing the phone.
      const scale = await page.addStyleTag({ content: ".site-primary-link-label { font-size: 16px !important; }" });
      await expect(icon).toHaveCSS("width", "26px");
      await expect(nav.getByRole("link", { name: "Практика", exact: true })).toBeVisible();
      await expect(nav.getByRole("link", { name: "Библиотека", exact: true })).toBeVisible();
      await expect(nav.locator("[aria-current] .site-primary-link-icon")).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      expect(await nav.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      expect(await labels.evaluateAll(items => items.every(item => getComputedStyle(item).clipPath !== "none"))).toBe(true);

      await page.setViewportSize({ width: 600, height: 740 });
      await expect(icon).toHaveCSS("width", "22px");
      await expect(labels.first()).toHaveCSS("clip-path", "none");
      await page.setViewportSize({ width: 400, height: 740 });
      await expect(icon).toHaveCSS("width", "26px");
      await scale.evaluate(el => { el.textContent = ""; });
      await expect(icon).toHaveCSS("width", "22px");

      // Even on a wide bar, oversized text must not push the bar into the page.
      await page.setViewportSize({ width: 760, height: 740 });
      await expect(icon).toHaveCSS("width", "22px");
      const height = await nav.evaluate(el => el.clientHeight);
      await scale.evaluate(el => { el.textContent = ".site-primary-link-label { line-height: 32px; }"; });
      await expect(icon).toHaveCSS("width", "26px");
      expect(await nav.evaluate(el => el.clientHeight)).toBe(height);
    });
  }
});
