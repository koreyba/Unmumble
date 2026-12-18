import { readFile } from "node:fs/promises";

const GLOBALS = new URL("../../app/globals.css", import.meta.url);
const SURFACE_IMPORT = /@import "\.\/styles\/([\w-]+\.css)";\n?/g;

/**
 * Collect styles from the layout and the components that own split stylesheets.
 * Leave shared public imports intact for tests that check their order.
 */
export async function readGlobalStyles() {
  let css = await readFile(GLOBALS, "utf8");
  const files = [...css.matchAll(SURFACE_IMPORT)].map((match) => match[1]);
  const contents = new Map(await Promise.all(files.map(async (file) => [
    file,
    await readFile(new URL(`../../app/styles/${file}`, import.meta.url), "utf8"),
  ])));
  css = css.replace(SURFACE_IMPORT, (_match, file) => contents.get(file));
  for (const component of ["phrase-workspace", "ai-practice-chat"]) {
    const source = await readFile(new URL(`../../app/components/${component}.tsx`, import.meta.url), "utf8");
    for (const [, name] of source.matchAll(/import "\.\.\/styles\/([\w-]+)\.css";/g)) {
      css += "\n" + await readSurfaceStyles(name);
    }
  }
  return css;
}

export async function readSurfaceStyles(name) {
  return readFile(new URL(`../../app/styles/${name}.css`, import.meta.url), "utf8");
}
