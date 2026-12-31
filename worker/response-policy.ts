const PUBLIC_DOCUMENT_PATHS = new Set([
  "/",
  "/delete-account",
  "/delete-account/",
  "/ai",
  "/ai/",
  "/beta",
  "/beta/",
  "/extension",
  "/extension/",
  "/library",
  "/library/",
  "/trainer",
  "/trainer/",
  "/trainer.html",
  "/practice",
  "/practice/",
  "/chat",
  "/chat/",
  "/videos",
  "/videos/",
  "/progress",
  "/progress/",
  "/settings",
  "/settings/",
  "/integrations",
  "/integrations/",
  "/privacy",
  "/privacy/",
  "/terms",
  "/terms/",
]);
const PUBLIC_DISCOVERY_PATHS = new Set([
  "/robots.txt",
  "/sitemap.xml",
  "/llms.txt",
]);
const PUBLIC_LONG_CACHE_PATHS = new Set([
  "/caption-navigation.js",
  "/youglish-player.js",
  "/feedback-widget.css",
  "/feedback-widget.js",
  "/video-progress-sync.js",
  "/favicon.ico",
  "/favicon.svg",
  "/file.svg",
  "/globe.svg",
  "/og.png",
  "/og-dark.png",
  "/og-video.mp4",
  "/x.png",
  "/x-dark.png",
  "/window.svg",
]);

function publicCacheControl(pathname: string) {
  if (pathname.startsWith("/_next/")) return "public, max-age=31536000, immutable";
  if (PUBLIC_LONG_CACHE_PATHS.has(pathname)) return "public, max-age=86400, stale-while-revalidate=604800";
  // HTML references a particular build's modules. Validate it before use so
  // a navigation after a deployment never starts from yesterday's manifest.
  if (PUBLIC_DOCUMENT_PATHS.has(pathname)) return "private, no-cache, must-revalidate";
  if (PUBLIC_DISCOVERY_PATHS.has(pathname)) return "public, max-age=300, stale-while-revalidate=86400";
  return "";
}

export function withPublicCache(response: Response, pathname: string) {
  const cacheControl = publicCacheControl(pathname);
  const existingCacheControl = response.headers.get("Cache-Control") || "";
  if (
    !cacheControl
    || !response.ok
    || response.headers.has("Set-Cookie")
    || /(?:^|[, ])(?:private|no-store)(?:[, ]|$)/i.test(existingCacheControl)
    || existingCacheControl === cacheControl
  ) {
    return response;
  }
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", cacheControl);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

export function privatePageResponse(response: Response, page: "delete-account" | "subscription") {
  const safe = new Response(response.body, response);
  safe.headers.set("Cache-Control", "private, no-store");
  safe.headers.set("X-Frame-Options", "DENY");
  if (page === "delete-account") {
    safe.headers.append("Content-Security-Policy", "frame-ancestors 'none'");
  } else {
    safe.headers.set("X-Robots-Tag", "noindex");
  }
  return safe;
}
