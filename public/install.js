(() => {
  let pending;
  const help = () => document.getElementById("install-help");

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(error => console.warn("Offline page unavailable", error));
  }

  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (!ios && !/Android/i.test(navigator.userAgent)) return;
  const root = document.documentElement;
  root.dataset.installPlatform = ios ? "ios" : "android";
  const standalone = navigator.standalone || window.matchMedia?.("(display-mode: standalone)").matches;
  const manifest = new URL("/manifest.webmanifest", location.href).href;
  let revision = 0;

  function setInstalled(installed) {
    revision++;
    root.toggleAttribute("data-installed", installed);
    if (installed) {
      pending = null;
      help()?.close();
    }
  }

  async function checkInstallation() {
    if (standalone || !navigator.getInstalledRelatedApps) return;
    const current = ++revision;
    try {
      const apps = await navigator.getInstalledRelatedApps();
      // A newer event or browser check takes precedence over this snapshot.
      if (current !== revision) return;
      const installed = apps.some(app => app.platform === "webapp" && app.url === manifest);
      if (installed !== root.hasAttribute("data-installed")) setInstalled(installed);
    } catch { /* Keep the last confirmed state when the browser cannot check. */ }
  }

  if (standalone) {
    setInstalled(true);
  } else {
    void checkInstallation();
    window.addEventListener("focus", checkInstallation);
    window.addEventListener("pageshow", event => {
      if (event.persisted) void checkInstallation();
    });
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void checkInstallation();
    });
  }

  window.addEventListener("beforeinstallprompt", event => {
    event.preventDefault();
    if (standalone) return;
    setInstalled(false);
    pending = event;
    const dialog = help();
    if (dialog?.open) dialog.querySelector("[data-install]")?.removeAttribute("hidden");
  });
  window.addEventListener("appinstalled", () => setInstalled(true));

  function showInstructions() {
    // A click can arrive before React hydrates the navigation. Keep this
    // short-lived native dialog outside of that server-rendered subtree.
    const dialog = document.createElement("dialog");
    dialog.id = "install-help";
    dialog.setAttribute("aria-labelledby", "install-title");
    dialog.innerHTML = `
      <h2 id="install-title">Install Unmumble</h2>
      <p></p>
      <form method="dialog">
        <button type="submit">Close</button>
        <button type="button" data-install hidden>Install</button>
      </form>`;
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    document.body.append(dialog);
    if (root.hasAttribute("data-installed")) {
      dialog.querySelector("h2").textContent = "Unmumble is installed";
      dialog.querySelector("p").textContent = "Open Unmumble from your home screen or app list.";
      dialog.querySelector("[data-install]").remove();
    } else {
      dialog.querySelector("p").textContent = ios
        ? "In Safari, tap Share, then Add to Home Screen. Turn on Open as Web App if shown, then tap Add."
        : "Open this page in Chrome. Tap ⋮, choose Add to Home screen or Install app, then confirm.";
      dialog.querySelector("[data-install]").hidden = !pending;
    }
    for (const element of dialog.querySelectorAll("h2, p, button")) {
      element.textContent = window.unmumbleLanguage?.state.t(element.textContent) ?? element.textContent;
    }
    dialog.showModal();
  }

  document.addEventListener("click", async event => {
    if (!event.target.closest?.("[data-install]")) return;
    if (navigator.getInstalledRelatedApps && !root.hasAttribute("data-installed")) {
      await checkInstallation();
    }
    if (!pending) {
      if (!help()?.open) showInstructions();
      return;
    }
    const prompt = pending;
    pending = null;
    help()?.close();
    try {
      const result = await prompt.prompt() ?? await prompt.userChoice;
      if (result?.outcome === "accepted" && !root.hasAttribute("data-installed")) {
        await checkInstallation();
      }
    } catch {
      await checkInstallation();
      if (!help()?.open) showInstructions();
    }
  });
})();
