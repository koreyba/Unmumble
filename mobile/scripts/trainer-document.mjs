import { parse } from "parse5";

// Web-only tags are bracketed. Empty insertion points use a single marker.
// Keep all other bytes intact, including the inline scripts.
const webTags = {
  viewport: '<meta name="viewport" content="width=device-width, initial-scale=1" />',
  manifest: "",
  "feedback-style": "",
  runtime: '<script src="/mobile-runtime.js"></script>',
  "feedback-script": "",
};
const consent = '<script>window.unmumbleMediaBlocked = true;</script><script src="/trainer-media.js"></script>';

export function mobileTrainer(source) {
  function locate(marker) {
    const at = source.indexOf(marker);
    if (at < 0 || at !== source.lastIndexOf(marker)) throw new Error("Expected one Trainer slot " + marker);
    return at;
  }

  let start = 0;
  let html = "";
  for (const [name, content] of Object.entries({ ...webTags, media: consent, startup: "" })) {
    const marker = "<!-- mobile:" + name + " -->";
    const end = Object.hasOwn(webTags, name) ? "<!-- /mobile:" + name + " -->" : marker;
    const from = locate(marker);
    const to = locate(end);
    if (from < start || to < from) throw new Error("Invalid Trainer slot order for " + name);
    html += source.slice(start, from) + content;
    start = to + end.length;
  }
  return html + source.slice(start);
}

export function trainerAssets(html) {
  const assets = new Set();
  const scripts = [];
  function visit(node) {
    const attr = node.tagName === "link" ? "href" : "src";
    const path = node.attrs?.find(item => item.name === attr)?.value;
    if (path) {
      if (!/^\/(?!\/)[A-Za-z0-9._/-]+(?:\?[^#]*)?$/.test(path) || path.includes("..")) {
        throw new Error("Trainer asset must be local: " + path);
      }
      const name = path.slice(1).split("?")[0];
      assets.add(name);
      if (node.tagName === "script") scripts.push(name);
    }
    node.childNodes?.forEach(visit);
  }
  visit(parse(html));
  let previous = -1;
  for (const name of ["mobile-runtime.js", "interface-language.js", "trainer-core.js", "caption-navigation.js",
    "youglish-player.js", "youglish-video-restore.js", "video-progress-sync.js", "practice-focus.js", "trainer-media.js"]) {
    const at = scripts.indexOf(name);
    if (at <= previous || at !== scripts.lastIndexOf(name)) {
      throw new Error("Trainer script missing, repeated or out of order: " + name);
    }
    previous = at;
  }
  return assets;
}
