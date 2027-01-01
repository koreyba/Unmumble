import { expect, type Locator } from "@playwright/test";

export async function expectNoPlaybackActions(card: Locator) {
  await expect(card.getByRole("button", { name: /^(Loop|Translate|Check comprehension)$/ })).toHaveCount(0);
}

export async function checkPassagePlayback(card: Locator) {
  const audio = card.locator("audio[controls]");
  await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => el.currentTime)).toBeGreaterThan(0.1);
  await expect(audio).toHaveJSProperty("loop", false);
  await expectNoPlaybackActions(card);
  await audio.evaluate((el: HTMLAudioElement) => el.pause());
  await expect(audio).toHaveJSProperty("paused", true);
}
