import { Capacitor, CapacitorHttp, registerPlugin } from "@capacitor/core";
import { App } from "@capacitor/app";
import { LiveUpdate } from "@capawesome/capacitor-live-update";
import { activateBundle, channel, scheme, stageUpdate } from "./updates.js";
import { beginLogin, demoLogin, finishLogin } from "./auth.js";
import { nativeFetch } from "./transport.js";
import { clientLanguage, isLearningLanguage, pinTab, storedLanguage } from "../../lib/learning-language.ts";
import { installPullToRefresh } from "./pull-to-refresh.js";

window.addEventListener("DOMContentLoaded", installPullToRefresh, { once: true });

async function checkUpdates(api) {
  const currentBundleId = await activateBundle(LiveUpdate, api, import.meta.env.MOBILE_POPUP_HASH);
  if (sessionStorage.getItem("updateChecked")) return;
  sessionStorage.setItem("updateChecked", "1");
  const { status, data } = await CapacitorHttp.get({
    url: channel + "latest.json", headers: { "Cache-Control": "no-cache" }, readTimeout: 10000,
  });
  if (status === 200) await stageUpdate(LiveUpdate, data, currentBundleId);
}

if (Capacitor.isNativePlatform()) {
  const api = registerPlugin("Unmumble");
  // An older shell may lack setStudy. Serialize changes so a late startup
  // sync never overwrites an explicit selection on the first screen.
  let pendingStudy = Promise.resolve();
  window.unmumbleStudy = {
    select(code) {
      const change = pendingStudy.then(() => api.setStudy({ code })).catch(error => {
        if (error?.code !== "UNIMPLEMENTED") throw error;
      });
      pendingStudy = change.catch(() => {});
      return change;
    },
  };
  // Sync the device default for reminders and the popup. A course pinned
  // by a deep link applies only to the current WebView.
  const syncStudy = () => window.unmumbleStudy.select(storedLanguage()).catch(() => {
    console.warn("Could not sync learning language");
  });
  if (!sessionStorage.getItem("updateChecked")) void syncStudy();
  // An OTA can update the composer before the app declares microphone access.
  window.unmumbleSupportsDictation = () => api.supportsDictation().then(() => true, () => false);
  if (location.pathname.replace(/\/$/, "") === "/settings" || location.pathname === "/integrations") {
    window.unmumbleDemoLogin = async access => {
      await demoLogin(api, access, localStorage);
      await syncStudy();
    };
  }
  window.fetch = nativeFetch(api, location, window.fetch.bind(window));
  const failed = () => window.alert("Sign-in failed. Please try again from Unmumble.");
  document.addEventListener("click", event => {
    const link = event.target.closest("a[href]");
    if (link?.host === location.host && link.protocol === location.protocol && ["/sign-in", "/login"].includes(link.pathname)) {
      event.preventDefault();
      const returnTo = new URL(link.href).searchParams.get("returnTo");
      void beginLogin(api, localStorage, returnTo, clientLanguage()).catch(failed);
    }
  }, true);
  const callback = async info => {
    try {
      const connected = await finishLogin(api, localStorage, info?.url, scheme);
      if (!connected) return;
      await syncStudy();
      if (connected.savePath) {
        // A deep link may have changed the WebView's course during sign-in.
        // Resume the course that owns the draft without changing the device default.
        if (isLearningLanguage(connected.study)) pinTab(connected.study);
        location.replace(connected.savePath);
      } else location.reload();
    } catch { failed(); }
  };
  void App.addListener("appUrlOpen", callback);
  void App.getLaunchUrl().then(callback);
  if (Capacitor.getPlatform() === "android") {
    if (Capacitor.isPluginAvailable("Kokoro")) {
      const speech = registerPlugin("Kokoro");
      window.unmumbleKokoro = {
        state: () => speech.state(),
        download: options => speech.download(options),
        cancel: () => speech.cancel(),
        remove: () => speech.remove(),
        open: async () => Capacitor.convertFileSrc((await speech.open()).directory),
        run: options => speech.run(options),
        release: () => speech.release(),
      };
    }
    // A signed web update can run inside an older Android app.
    if (Capacitor.isPluginAvailable("ReviewReminders")) {
      const reminders = registerPlugin("ReviewReminders");
      window.unmumbleReminders = reminders;
      const syncLanguage = () => {
        const state = window.unmumbleLanguage?.state;
        if (state && !state.awaitingCatalog) void reminders.setLanguage({ language: state.lang }).catch(() => {});
      };
      window.addEventListener("unmumble-language", syncLanguage);
      syncLanguage();
    }
    void App.addListener("backButton", ({ canGoBack }) => {
      if (canGoBack) history.back();
      else void App.minimizeApp();
    });
  }
  const event = location.pathname === "/trainer.html" ? "DOMContentLoaded" : "unmumble:ready";
  window.addEventListener(event, () => {
    void checkUpdates(api).catch(() => console.warn("Live update unavailable. Keeping the installed version."));
  }, { once: true });
}
