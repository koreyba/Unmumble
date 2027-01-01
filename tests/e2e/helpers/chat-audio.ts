import { expect, type Locator } from "@playwright/test";

export async function expectNoPlaybackActions(card: Locator) {
  await expect(card.getByRole("button", { name: /^(Loop|Translate|Check comprehension)$/ })).toHaveCount(0);
}

export async function expectIdlePlayer(card: Locator, seconds?: number) {
  const audio = card.locator("audio[controls]");
  await expect(audio).toBeVisible();
  await expect(card.getByRole("button", { name: "Listen", exact: true })).toHaveCount(0);
  await expect(audio).toHaveJSProperty("autoplay", false);
  await expect.poll(() => audio.evaluate((el: HTMLAudioElement) =>
    Number.isFinite(el.duration) && el.duration > 0)).toBe(true);
  await expect(audio).toHaveJSProperty("paused", true);
  await expect(audio).toHaveJSProperty("currentTime", 0);
  const duration = await audio.evaluate((el: HTMLAudioElement) => el.duration);
  if (seconds !== undefined) expect(duration).toBeCloseTo(seconds, 1);
  const bounds = (await audio.boundingBox())!;
  const parent = (await card.boundingBox())!;
  expect(bounds.x).toBeGreaterThanOrEqual(parent.x);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(parent.x + parent.width + 1);
  return duration;
}

export async function checkPassagePlayback(card: Locator) {
  const audio = card.locator("audio[controls]");
  await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => el.currentTime)).toBeGreaterThan(0.1);
  await expect(audio).toHaveJSProperty("loop", false);
  await expectNoPlaybackActions(card);
  await audio.evaluate((el: HTMLAudioElement) => el.pause());
  await expect(audio).toHaveJSProperty("paused", true);
}
