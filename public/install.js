// Keep existing web apps working without prompting visitors to install one.
window.addEventListener("beforeinstallprompt", event => event.preventDefault());

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(error => console.warn("Offline page unavailable", error));
}

// The desktop Chrome extension isn't available on mobile, even on wide tablets.
if (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) {
  document.documentElement.setAttribute("data-mobile", "");
}
