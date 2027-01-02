import assert from "node:assert/strict";
import test from "node:test";
import { courseSwitchTarget } from "../app/components/course-navigation.ts";

const target = (path, tab) => courseSwitchTarget(new URL(path, "https://unmumble.test"), tab);

test("switches keep the current page and only carry shared navigation state", () => {
  for (const path of ["/", "/ai", "/library", "/chat", "/videos", "/progress", "/settings", "/integrations"]) {
    assert.equal(target(path + "?signedIn=1&study=en"), path);
  }
  assert.equal(target("/settings/?section=notifications"), "/settings?section=notifications");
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
