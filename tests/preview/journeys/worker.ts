import { globSync, readFileSync } from "node:fs";
import { readD1Migrations } from "@cloudflare/vitest-plugin";
import { convertV4MiniflareOptions, Miniflare, Response } from "miniflare";
import { chatCompletion } from "./provider";

const preview = JSON.parse(readFileSync("wrangler.preview.jsonc", "utf8"));

function builtWorker() {
  const entry = preview.main.replace(/^\.\//, "");
  const paths = [entry, ...globSync("dist/server/**/*.js").filter(path => path !== entry)];
  return {
    name: "local-journey",
    compatibilityDate: preview.compatibility_date,
    compatibilityFlags: preview.compatibility_flags,
    modulesRoot: "dist/server",
    modules: paths.map(path => ({ path, type: "ESModule" as const })),
    assets: { ...preview.assets, routerConfig: { has_user_worker: true } },
    ratelimits: Object.fromEntries(preview.ratelimits.map(({ name, ...options }: { name: string }) => [name, options])),
  };
}

export async function startWorker() {
  const unexpected: string[] = [];
  const provider = { calls: 0, sources: [] as string[] };
  // The built entry and split modules are real. No remote bindings, account data or .dev.vars.
  const worker = new Miniflare(convertV4MiniflareOptions({
    ...builtWorker(),
    host: "127.0.0.1", port: 0, https: true,
    d1Databases: ["DB"],
    kvNamespaces: ["OAUTH_KV"],
    bindings: {
      STUDY_DE: "all",
      OPENROUTER_API_KEY: "local-only",
      OPENROUTER_MODEL: preview.vars.OPENROUTER_MODEL,
      DEEPL_DEFAULT_API_KEY: "local-only",
      BILLING_DEFAULT_PLAN: preview.vars.BILLING_DEFAULT_PLAN,
      BILLING_UI: preview.vars.BILLING_UI,
    },
    async outboundService(request) {
      if (request.url === "https://api.deepl.com/v3/languages?resource=translate_text") {
        return new Response("Language list temporarily unavailable", { status: 503 });
      }
      if (request.url === "https://api.deepl.com/v2/translate") {
        const { text, source_lang } = await request.json() as { text: string[]; source_lang: string };
        provider.sources.push(source_lang);
        return Response.json({ translations: text.map(() => ({ text: "перевод" })) });
      }
      if (request.url === "https://openrouter.ai/api/v1/chat/completions") {
        provider.calls++;
        return chatCompletion(request);
      }
      unexpected.push(new URL(request.url).origin);
      return new Response("External network disabled", { status: 502 });
    },
  }));
  try {
    const { origin } = await worker.ready;
    const db = await worker.getD1Database("DB");
    for (const { queries } of await readD1Migrations("drizzle")) {
      await db.batch(queries.map(query => db.prepare(query)));
    }
    return { origin, db, provider, unexpected, close: () => worker.dispose() };
  } catch (error) {
    await worker.dispose();
    throw error;
  }
}
