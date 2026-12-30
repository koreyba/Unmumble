import { assetPath, files, upstream } from "../lib/dictation/catalog.ts";

// Public, immutable model bytes only. No account headers or audio go upstream.
// Stream through the Worker because complete model packs exceed the static file limit.
export async function speechModel(request: Request) {
  const name = new URL(request.url).pathname.slice(assetPath.length);
  const file = files.find(item => item.name === name);
  if (!file || request.method !== "GET") return new Response(null, { status: 404 });
  try {
    const response = await fetch(upstream(file), {
      redirect: "manual",
      cf: { cacheEverything: true, cacheTtlByStatus: { "100-199": -1, "200": 86400, "201-599": -1 } },
    });
    if (response.status === 200) {
      return new Response(response.body, { headers: {
        "Content-Type": "application/octet-stream", "Access-Control-Allow-Origin": "*",
        "Cache-Control": "public, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff",
      } });
    }
  } catch { /* Never expose upstream errors. */ }
  return new Response(null, { status: 502, headers: { "Cache-Control": "no-store" } });
}
