export const dynamic = "force-dynamic";

const manifest = {
  "id": "/",
  "name": "Unmumble",
  "short_name": "Unmumble",
  "description": "Practice listening to real English, one phrase at a time.",
  "lang": "en",
  "start_url": "/",
  "scope": "/",
  "display": "standalone",
  "theme_color": "#fdfcf9",
  "background_color": "#fdfcf9",
  "icons": [
    { "src": "/brand/app-192.png", "sizes": "192x192", "type": "image/png", "purpose": "any" },
    { "src": "/brand/app-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any" },
    { "src": "/brand/maskable-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable" }
  ]
};

export function GET(request: Request) {
  // Desktop Chromium requires the resolved ID even when the manifest uses "/".
  const id = new URL(manifest.id, request.url).href;
  return Response.json({
    ...manifest,
    related_applications: [{ platform: "webapp", url: "/manifest.webmanifest", id }],
  }, { headers: { "Content-Type": "application/manifest+json" } });
}
