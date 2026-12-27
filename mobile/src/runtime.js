import { Capacitor, CapacitorHttp, registerPlugin } from "@capacitor/core";
import { App } from "@capacitor/app";
import { LiveUpdate } from "@capawesome/capacitor-live-update";
import { channel, scheme, stageUpdate } from "./updates.js";
import { beginLogin, finishLogin } from "./auth.js";
import { nativeFetch } from "./transport.js";

async function checkUpdates() {
  const { currentBundleId } = await LiveUpdate.ready();
  if (sessionStorage.getItem("updateChecked")) return;
  sessionStorage.setItem("updateChecked", "1");
  const { status, data } = await CapacitorHttp.get({
    url: channel + "latest.json", headers: { "Cache-Control": "no-cache" }, readTimeout: 10000,
  });
  if (status === 200) await stageUpdate(LiveUpdate, data, currentBundleId);
}

if (Capacitor.isNativePlatform()) {
  const api = registerPlugin("Unmumble");
  window.fetch = nativeFetch(api, location, window.fetch.bind(window));
  const failed = () => window.alert("Sign-in failed. Please try again from Unmumble.");
  document.addEventListener("click", event => {
    const link = event.target.closest("a[href]");
    if (link?.host === location.host && link.protocol === location.protocol && link.pathname === "/login") {
      event.preventDefault();
      const path = new URL(link.href).searchParams.get("returnTo") || location.pathname + location.search;
      void beginLogin(api, localStorage, path).catch(failed);
    }
  }, true);
  const callback = async info => {
    try {
      const path = await finishLogin(api, localStorage, info?.url, scheme);
      if (path) location.replace(path);
    } catch { failed(); }
  };
  void App.addListener("appUrlOpen", callback);
  void App.getLaunchUrl().then(callback);
  if (Capacitor.getPlatform() === "android") {
    void App.addListener("backButton", ({ canGoBack }) => {
      if (canGoBack) history.back();
      else void App.minimizeApp();
    });
  }
  const event = location.pathname === "/trainer.html" ? "DOMContentLoaded" : "unmumble:ready";
  window.addEventListener(event, () => {
    void checkUpdates().catch(() => console.warn("Live update unavailable. Keeping the installed version."));
  }, { once: true });
}
