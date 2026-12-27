import { expect, test, type Page } from "@playwright/test";

// The real widget can report ready before YouTube accepts play(), then stay
// UNSTARTED with no further callback. Only PLAYING confirms a successful start.
async function openListeningLink(page: Page, scenario: "unstarted" | "buffering" | "blocked") {
  await page.clock.install();
  await page.route("**/api/session", route => route.fulfill({ json: { user: null } }));
  await page.route("https://youglish.com/public/emb/widget.js", route => route.fulfill({
    contentType: "application/javascript",
    body: `
      const scenario = "${scenario}";
      window.YG = { Widget: class {
        constructor(id, { events }) {
          this.events = events;
          window.addEventListener("message", event => {
            if (event.source === parent && event.data === "trusted-play-click") this.activated = true;
          });
        }
        fetch() {
          queueMicrotask(() => {
            this.events.onVideoChange({ video: "example0001", trackNumber: 0 });
            this.events.onPlayerReady();
            this.state(scenario === "buffering" ? 3 : -1);
            if (scenario === "buffering") setTimeout(() => this.state(5), 650);
          });
        }
        state(state) {
          document.body.dataset.providerState = String(state);
          this.events.onPlayerStateChange({ state });
        }
        play() {
          const data = document.body.dataset;
          data.attempts = String(Number(data.attempts || 0) + 1);
          if (data.providerState === "3") data.interruptedBuffering = "true";
          if (scenario === "blocked" && !this.activated) return;
          if (scenario === "unstarted" && data.attempts === "1") return;
          this.state(1);
        }
        pause() { this.state(2); }
      } };
      window.onYouglishAPIReady();
    `,
  }));
  await page.goto("/trainer?phrase=serendipity&play=1");
  const body = page.frameLocator("#youglishWidgetHost iframe").locator("body");
  await expect(body).toHaveAttribute("data-provider-state", /-1|3|5/);
  return body;
}

for (const scenario of ["unstarted", "buffering"] as const) {
  test(`a listening link starts a clip left ${scenario} by the player`, async ({ page }) => {
    const body = await openListeningLink(page, scenario);
    await page.clock.runFor(4_000);
    await expect(body).toHaveAttribute("data-provider-state", "1");
    expect(await body.getAttribute("data-interrupted-buffering")).toBeNull();
    await page.getByRole("button", { name: "Pause playback" }).click();
    await page.clock.runFor(10_000);
    await expect(body).toHaveAttribute("data-provider-state", "2");
  });
}

test("a blocked listening link stops retrying and still accepts one tap", async ({ page }) => {
  const body = await openListeningLink(page, "blocked");
  await page.clock.runFor(10_000);
  const attempts = Number(await body.getAttribute("data-attempts"));
  expect(attempts).toBeGreaterThan(1);
  expect(attempts).toBeLessThanOrEqual(4);
  await page.clock.runFor(30_000);
  expect(Number(await body.getAttribute("data-attempts"))).toBe(attempts);
  // The fake provider cannot observe trusted clicks in its parent anymore.
  await page.locator("#playPauseBtn").evaluate(button => {
    button.addEventListener("click", event => {
      const frame = document.querySelector<HTMLIFrameElement>("#youglishWidgetHost iframe");
      if (event.isTrusted) frame?.contentWindow?.postMessage("trusted-play-click", "*");
    }, { capture: true, once: true });
  });
  await page.getByRole("button", { name: "Play playback" }).click();
  await expect(body).toHaveAttribute("data-provider-state", "1");
});
