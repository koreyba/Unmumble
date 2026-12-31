import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { build } from "vite";

const digest = value => createHash("sha256").update(value).digest("base64");
const brand = theme => "data:image/svg+xml;base64," +
  readFileSync("../public/brand/unmumble-logo-" + theme + ".svg").toString("base64");

// Both native views load a standalone document, including the site's own logo.
// Hash the exact inline bytes for CSP before pinning the full document in the runtime.
export async function buildSelection(config) {
  const [selection] = await build({
    ...config, build: { ...config.build, write: false, lib: {
      entry: "src/selection.js", formats: ["iife"], name: "SelectionPopup",
    } },
  });
  const script = selection.output[0].code;
  const template = readFileSync("src/selection.html", "utf8");
  const style = template.split("<style>")[1].split("</style>")[0];
  const values = {
    LOGO_LIGHT: brand("light"), LOGO_DARK: brand("dark"),
    STYLE_HASH: digest(style), SCRIPT_HASH: digest(script), "/* selection-script */": script,
  };
  let popup = template;
  for (const [slot, value] of Object.entries(values)) {
    const parts = popup.split(slot);
    if (parts.length !== 2) throw new Error("Expected one selection slot for " + slot);
    popup = parts.join(value);
  }
  return { popup, hash: digest(popup) };
}
