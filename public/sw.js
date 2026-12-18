// Apply the network policy even when a tab still has a previous release open.
self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));

// During a rollout the HTML and a hashed file can reach different releases.
// Retry the missing file once, including styles and scripts needed by the error UI.
async function fetchBuildAsset(request) {
  const response = await fetch(request);
  if (response.status !== 404) return response;
  await new Promise(resolve => setTimeout(resolve, 500));
  return fetch(request, { cache: "reload" });
}

// An empty document cannot run any page-level recovery. Check just the first
// chunk on home reloads so launches and the rest of the response still stream.
async function fetchPage(request, pathname) {
  const reload = request.isReloadNavigation || request.cache === "no-cache" || request.cache === "reload";
  const checkBody = pathname === "/" && reload;
  for (const cache of ["no-cache", "reload"]) {
    const response = await fetch(request, { cache });
    if (!checkBody || response.status !== 200 || response.redirected) return response;
    const reader = response.clone().body?.getReader();
    if (reader) {
      try {
        if (!(await reader.read()).done) return response;
      } finally {
        // A tee's cancellation can wait for the other branch to finish.
        void reader.cancel().catch(() => {});
      }
    }
  }
  return retryPage("Could not load this page.");
}

// Leave API, authentication, downloads and media to the browser. Never cache user data.
self.addEventListener("fetch", event => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if ((request.destination === "script" || request.destination === "style")
      && /^\/assets\/[^/]+\.(?:js|css)$/.test(url.pathname)) {
    event.respondWith(fetchBuildAsset(request));
    return;
  }
  if (request.mode !== "navigate" ||
      !/^\/(?:practice|library|videos|settings|chat|trainer(?:\.html)?)?$/.test(url.pathname)) return;
  // Revalidate even documents already stored with the old five-minute TTL.
  event.respondWith(fetchPage(request, url.pathname).catch(() => retryPage("You're offline. Reconnect to keep listening.")));
});

function retryPage(message) {
  return new Response(`<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Unmumble · Offline</title>
<style>html{color-scheme:light dark}body{font:17px/1.5 system-ui;text-align:center;padding:18vh 1rem}button{background:#d33a2a;color:white;border:0;border-radius:12px;padding:12px 24px;font:inherit}</style>
<h1>Unmumble</h1><p>${message}</p>
<button onclick="location.reload()">Try again</button></html>`, {
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}
