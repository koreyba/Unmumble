import vinext from "vinext";
import { defineConfig } from "vite";

// macOS Seatbelt blocks FSEvents, so Codex previews need polling for HMR.
const isCodexSeatbeltSandbox = process.env.CODEX_SANDBOX === "seatbelt";

export default defineConfig(async ({ command }) => {
  // Keep Wrangler and Miniflare state project-local. These are non-secret tool
  // settings; application environment belongs in ignored `.env*` files.
  process.env.WRANGLER_WRITE_LOGS ??= "false";
  process.env.WRANGLER_LOG_PATH ??= ".wrangler/logs";
  process.env.MINIFLARE_REGISTRY_PATH ??= ".wrangler/registry";

  // Wrangler snapshots its log path while the Cloudflare plugin is imported.
  const { cloudflare } = await import("@cloudflare/vite-plugin");

  return {
    worker: { format: "es" as const },
    // Loading the exercise worker for the first time must not reload another
    // chat tab mid-recording while Vite discovers its dependencies.
    optimizeDeps: {
      include: ["quickjs-emscripten-core", "@jitl/quickjs-singlefile-browser-release-sync", "parse5"],
    },
    server: {
      host: "0.0.0.0",
      allowedHosts: ["terminal.local"],
      watch: {
        // Packaging the mobile app must not reload an open web chat mid-dictation.
        ignored: ["**/mobile/www/**"],
        ...(isCodexSeatbeltSandbox ? { useFsEvents: false, usePolling: true } : {}),
      },
    },
    plugins: [
      vinext(),
      cloudflare({
        viteEnvironment: { name: "rsc", childEnvironments: ["ssr"] },
        inspectorPort: false,
        // AI always runs remotely, including in Vite. Keep local tests offline by default.
        config(config) {
          if (command === "serve" && process.env.UNMUMBLE_REMOTE_AI !== "1") delete config.ai;
        },
      }),
    ],
  };
});
