import assert from "node:assert/strict";
import test from "node:test";
import { courseRecoveryTarget, courseSwitchTarget } from "../lib/course-navigation.ts";

const target = (path, tab) => courseSwitchTarget(new URL(path, "https://unmumble.test"), tab);

test("switches keep the current page and only carry shared navigation state", () => {
  for (const path of ["/", "/ai", "/library", "/chat", "/videos", "/progress", "/settings", "/integrations"]) {
    assert.equal(target(path + "?signedIn=1&study=en"), path);
  }
  assert.equal(target("/settings/?section=notifications"), "/settings?section=notifications");
  assert.equal(target("/settings?section=chat&signedIn=1"), "/settings?section=chat");
  assert.equal(target("/settings#subscription"), "/settings#subscription");
  assert.equal(target("/chat?chat=previous&study=de"), "/chat");
  assert.equal(target("/practice?tab=learnt&from=reminder", "review"), "/practice?tab=review");
  assert.equal(target("/practice", "learning_now"), "/practice?tab=learning_now");
});

test("there is no course switch for individual items, pending actions or unrelated pages", () => {
  for (const url of [
    "/trainer?phrase=hello", "/trainer.html?fullVideo=1", "/videos?video=example0001",
    "/videos?save=draft", "/practice?save=draft", "/admin", "/plans", "/extension",
    "/beta", "/delete-account", "/logout", "/unrecognised",
  ]) assert.equal(target(url, "review"), null, url);
  assert.equal(target("/practice?tour=1"), null);
  assert.equal(target("/practice"), null);
});

test("only complete legacy video links pin the provider's course in the current tab", async t => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
  t.after(() => descriptor ? Object.defineProperty(globalThis, "window", descriptor) : delete globalThis.window);
  const video = "video=example0001&query=day&restoreQuery=day&restoreAnchorTime=0";
  for (const [path, expected] of [
    ["/videos?" + video, "en"],
    ["/videos/?" + video + "&language=english", "en"],
    ["/videos?video=example0001", "de"],
    ["/videos?" + video.replace("&restoreAnchorTime=0", ""), "de"],
    ["/videos?" + video + "&language=unknown", "de"],
    ["/trainer?phrase=Gift", "de"],
  ]) {
    let tab = "de";
    const window = {
      location: new URL(path, "https://unmumble.test"),
      sessionStorage: { getItem: () => tab, setItem: (_, code) => { tab = code; } },
    };
    Object.defineProperty(globalThis, "window", { value: window, configurable: true });
    const { clientLanguage } = await import("../lib/learning-language.ts?" + encodeURIComponent(path));
    assert.equal(clientLanguage(), expected, path);
    assert.equal(tab, expected, path);
  }
});

test("course recovery keeps sections while dropping pending actions and disabled item links", () => {
  const recover = path => courseRecoveryTarget(new URL(path, "https://unmumble.test"));
  assert.equal(recover("/practice?tab=review&from=reminder&study=de"), "/practice?tab=review");
  assert.equal(recover("/settings?section=chat&study=de"), "/settings?section=chat");
  assert.equal(recover("/practice?save=draft"), "/practice");
  assert.equal(recover("/practice?tab=review%26save%3Ddraft"), "/practice?tab=review%26save%3Ddraft");
  assert.equal(recover("/videos?video=example0001"), "/videos");
  assert.equal(recover("/chat?chat=previous&study=de"), "/chat");
  assert.equal(recover("/trainer.html?phrase=Gift&study=de"), "/");
});
