import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = fileURLToPath(new URL("../../", import.meta.url));

export async function compileRoute(entry = "app/api/phrases/route.ts") {
  const result = await build({
    absWorkingDir: root,
    bundle: true,
    entryPoints: [entry],
    format: "esm",
    platform: "node",
    target: "node24",
    write: false,
    plugins: [{
      name: "phrases-route-test-boundaries",
      setup(esbuild) {
        const mocks = new Map([
          ["@/db", `
            export function getD1() {
              return globalThis.__phrasesRouteDatabase;
            }
          `],
          ["@/lib/auth", `
            export const LEGACY_OWNER_EMAIL = "legacy@example.com";
            export async function getCurrentUser() {
              return globalThis.__phrasesRouteUser;
            }
            export function unauthorizedResponse() {
              return Response.json({ error: "unauthorized" }, { status: 401 });
            }
          `],
          ["@/lib/deepl", `
            export class DeepLError extends Error {
              constructor(code, message) {
                super(message);
                this.code = code;
              }
            }
            export async function translateEnglishToNativeLanguage(texts) {
              globalThis.__phrasesRouteTranslationCalls += 1;
              const translations = globalThis.__phrasesRouteTranslations;
              return texts.map((text, index) => translations[index] || ("translated:" + text));
            }
          `],
        ]);
        esbuild.onResolve({ filter: /^@\/(db|lib\/auth|lib\/deepl)$/ }, (args) => ({
          path: args.path,
          namespace: "phrases-route-test",
        }));
        esbuild.onLoad({ filter: /.*/, namespace: "phrases-route-test" }, (args) => ({
          contents: mocks.get(args.path),
          loader: "ts",
        }));
      },
    }],
  });
  const source = result.outputFiles[0].text;
  return import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);
}

export const route = await compileRoute();

export function edit(id, previous, changes) {
  return route.PUT(new Request("http://local.test/api/phrases", {
    method: "PUT",
    body: JSON.stringify({ id, previous, ...previous, ...changes }),
  }));
}

export async function practicePhrase(id) {
  const list = await route.GET(new Request("http://local.test/api/phrases"));
  assert.equal(list.status, 200);
  return (await list.json()).phrases.find(item => item.id === id);
}
