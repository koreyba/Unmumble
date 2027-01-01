import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import tailwind from "@tailwindcss/postcss";
import { build } from "vite";
import { buildSelection } from "./build-selection.mjs";
import { packageTrainer } from "./package-trainer.mjs";
import { mode, site, scheme } from "./target.mjs";

const common = (popupHash = "") => ({
  configFile: false, publicDir: false, logLevel: "error", mode,
  worker: { format: "es" },
  define: {
    "import.meta.env.MOBILE_POPUP_HASH": JSON.stringify(popupHash),
    "import.meta.env.MOBILE_CHANNEL": JSON.stringify(site + "/mobile/v2/"),
    "import.meta.env.MOBILE_SCHEME": JSON.stringify(scheme),
  },
  resolve: { alias: { "@": resolve(".."), "next/link": resolve("src/link.jsx") } },
  build: { outDir: "www", target: ["chrome105", "safari15.4"] },
});

const { popup, hash } = await buildSelection(common());
const app = common(hash);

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
await packageTrainer();
writeFileSync("www/selection.html", popup);
