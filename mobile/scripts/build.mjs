import { writeTrainerScript } from "../../scripts/trainer-bundle.mjs";
import { createHash } from "node:crypto";
import { copyFileSync, cpSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import tailwind from "@tailwindcss/postcss";
import { build } from "vite";
import { mode, site, scheme } from "./target.mjs";

const common = (popupHash = "") => ({
  configFile: false, publicDir: false, logLevel: "error", mode,
  define: {
    "import.meta.env.MOBILE_POPUP_HASH": JSON.stringify(popupHash),
    "import.meta.env.MOBILE_CHANNEL": JSON.stringify(site + "/mobile/v2/"),
    "import.meta.env.MOBILE_SCHEME": JSON.stringify(scheme),
  },
  resolve: { alias: { "@": resolve(".."), "next/link": resolve("src/link.jsx") } },
  build: { outDir: "www", target: ["chrome105", "safari15.4"] },
});
// No remote content, URL parameters or clipboard are involved in selection.
const selection = await build({
  ...common(), build: { ...common().build, write: false, lib: {
    entry: "src/selection.js", formats: ["iife"], name: "SelectionPopup",
  } },
});
const script = selection[0].output[0].code;
const template = readFileSync("src/selection.html", "utf8");
const style = template.split("<style>")[1].split("</style>")[0];
const digest = value => createHash("sha256").update(value).digest("base64");
// Both native views load a standalone document, including the site's own logo.
const brand = theme => "data:image/svg+xml;base64," +
  readFileSync("../public/brand/unmumble-logo-" + theme + ".svg").toString("base64");
const popup = template
  .replace("LOGO_LIGHT", brand("light"))
  .replace("LOGO_DARK", brand("dark"))
  .replace("STYLE_HASH", digest(style))
  .replace("SCRIPT_HASH", digest(script))
  .replace("/* selection-script */", () => script);
const app = common(digest(popup));

await build({
  ...app,
  // The standalone Vite project cannot discover the website's PostCSS config.
  // Scan the shared components so accessibility and layout utilities ship together.
  css: { postcss: { plugins: [tailwind({ base: resolve("../app") })] } },
});
// The standalone trainer needs the same adapter before its inline startup script.
await build({
  ...app,
  build: { ...app.build, emptyOutDir: false,
    lib: { entry: "src/runtime.js", formats: ["iife"], name: "Unmumble", fileName: () => "mobile-runtime.js" },
  },
});
await writeTrainerScript("www");
for (const name of ["favicon.svg", "app-theme.css", "ui.css", "site-navigation.css", "focus-theme.css",
  "interface-language.js", "theme-controller.js", "caption-navigation.js", "english-speech.js", "selection-toolbar.js", "practice-focus.css", "practice-focus.js",
  "practice-tour.css", "trainer-tour.js", "tour-status.js", "youglish-player.js", "youglish-video-restore.js", "video-progress-sync.js"]) {
  copyFileSync("../public/" + name, "www/" + name);
}
cpSync("../locales", "www/locales", { recursive: true });
cpSync("../public/brand", "www/brand", { recursive: true, filter: path =>
  !path.includes("brand/") || /\/(unmumble-logo-(dark|light)\.png|apple-180\.png)$/.test(path) });
copyFileSync("src/trainer-media.js", "www/trainer-media.js");
const trainer = readFileSync("../public/trainer.html", "utf8")
  .replace('<script src="/practice-focus.js"></script>',
    '$&<script>window.unmumbleMediaBlocked = true;</script><script src="/trainer-media.js"></script>')
  .replace('<script src="/trainer-labels.js"></script>', '<script src="/mobile-runtime.js"></script>')
  .replace('<link rel="manifest" href="/manifest.webmanifest" />', "")
  .replace('<link rel="stylesheet" href="/feedback-widget.css" />', "")
  .replace('<script src="/feedback-widget.js" defer></script>', "")
  .replace(", viewport-fit=cover", "");
if (!trainer.includes('src="/mobile-runtime.js"') || !trainer.includes('src="/trainer-media.js"')) {
  throw new Error("Trainer entry point changed");
}
writeFileSync("www/trainer.html", trainer);
writeFileSync("www/selection.html", popup);
