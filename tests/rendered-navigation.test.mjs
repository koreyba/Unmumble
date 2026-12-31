import english from "../locales/en.json" with { type: "json" };
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { readGlobalStyles } from "./helpers/styles.mjs";

test("AI Chat has a public shell with an explicit account boundary", async () => {
  const [page, chat, styles] = await Promise.all([
    readFile(new URL("../app/chat/page.tsx", import.meta.url), "utf8").catch(() => ""),
    readFile(new URL("../app/components/ai-practice-chat.tsx", import.meta.url), "utf8").catch(() => ""),
    readGlobalStyles(),
  ]);

  assert.match(page, /<AiPracticeChat\s*\/>/);
  assert.match(chat, /<SiteNavigation active="chat"/);
  assert.match(chat, /accountSession\(\)/);
  assert.match(chat, /setReturnTo\(`\$\{window\.location\.pathname\}\$\{window\.location\.search\}`\)/);
  assert.match(chat, /<GuestSignInCard section="chat" returnTo=\{returnTo\}/);
  assert.ok(chat.includes('"chat.intro"'));
  assert.ok(english["chat.intro"].includes("Turn words into conversation"));
  assert.ok(chat.includes('"chat.introHint"'));
  assert.match(english["chat.introHint"], /select any useful phrase to translate or add to learning/i);
  assert.match(english["preview.chat"], /ask your own questions/i);
  assert.match(styles, /\.ai-chat-shell \{/);
  assert.match(styles, /@media \(max-width: 760px\)[\s\S]*?\.ai-chat-shell \{/);
});

test("every navigation keeps Beta with the brand and omits the private repository link", async () => {
  const [navigation, trainer] = await Promise.all([
    readFile(new URL("../app/components/site-navigation.tsx", import.meta.url), "utf8"),
    readFile(new URL("../public/trainer.html", import.meta.url), "utf8"),
  ]);

  for (const source of [navigation, trainer]) {
    const brandIndex = source.indexOf("site-brand-context");
    const betaIndex = source.indexOf("site-beta-badge");
    const accountIndex = source.indexOf("site-account");

    assert.ok(brandIndex < betaIndex && betaIndex < accountIndex);
    assert.doesNotMatch(source, /github\.com\/koreyba\/Unmumble/i);
    assert.match(source, source === navigation
      ? /className="site-beta-badge">\{t\("nav\.beta"\)\}</
      : /class="site-beta-badge">Beta</);
  }
});

test("unified navigation stays on top for desktop and moves to the bottom on mobile", async () => {
  const styles = await readFile(
    new URL("../public/site-navigation.css", import.meta.url),
    "utf8",
  );
  const layout = await readFile(new URL("../app/layout.tsx", import.meta.url), "utf8");
  const globalStyles = await readGlobalStyles();
  const trainer = await readFile(new URL("../public/trainer.html", import.meta.url), "utf8");

  assert.match(globalStyles, /@import "\.\.\/public\/site-navigation\.css";/);
  assert.doesNotMatch(layout, /href="\/site-navigation\.css"/);
  assert.match(trainer, /href="\/site-navigation\.css\?v=2"/);
  assert.match(styles, /\.site-navigation \{[\s\S]*?position: sticky;[\s\S]*?top: 0;/);
  assert.match(styles, /@media \(max-width: 760px\)[\s\S]*?\.site-primary-links \{[\s\S]*?position: fixed;[\s\S]*?bottom: 0;/);
  assert.match(styles, /@media \(max-width: 760px\)[\s\S]*?\.site-navigation \{[\s\S]*?backdrop-filter: none;/);
  assert.match(styles, /grid-template-columns: repeat\(5, minmax\(0, 1fr\)\)/);
  assert.match(styles, /env\(safe-area-inset-bottom\)/);
  assert.match(styles, /\.site-primary-link \{[\s\S]*?min-height: 50px;/);
  // The Trainer body must not become a scroll container, or the sticky navigation would never stick.
  assert.doesNotMatch(trainer, /body \{[^}]*overflow-x: hidden/);
});
