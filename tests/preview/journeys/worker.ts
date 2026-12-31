import { randomBytes } from "node:crypto";
import { globSync, readFileSync } from "node:fs";
import { readD1Migrations } from "@cloudflare/vitest-plugin";
import { convertV4MiniflareOptions, Miniflare, Response } from "miniflare";
import { hashAppSessionToken } from "../../../lib/app-session";

function builtWorker() {
  const preview = JSON.parse(readFileSync("wrangler.preview.jsonc", "utf8"));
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
  const access = randomBytes(32).toString("base64url");
  const unexpected: string[] = [];
  // The built entry and split modules are real. No remote bindings, account data or .dev.vars.
  const worker = new Miniflare(convertV4MiniflareOptions({
    ...builtWorker(),
    host: "127.0.0.1", port: 0, https: true,
    d1Databases: ["DB"],
    kvNamespaces: ["OAUTH_KV"],
    bindings: {
      DEMO_CODE_SHA256: await hashAppSessionToken(access),
      DEEPL_DEFAULT_API_KEY: "local-only",
      BILLING_DEFAULT_PLAN: "pro",
      BILLING_UI: "on",
    },
    async outboundService(request) {
      if (request.url === "https://api.deepl.com/v2/translate") {
        const { text } = await request.json() as { text: string[] };
        return Response.json({ translations: text.map(() => ({ text: "перевод" })) });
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
    return { origin, db, access, unexpected, close: () => worker.dispose() };
  } catch (error) {
    await worker.dispose();
    throw error;
  }
}
