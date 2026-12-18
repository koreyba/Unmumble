(() => {
  const STORAGE_KEY = "unmumble:theme";
  const root = document.documentElement;
  const media = typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-color-scheme: dark)")
    : { matches: false };

  function validTheme(value) {
    return value === "light" || value === "dark";
  }

  function readStoredTheme() {
    try {
      const value = window.localStorage.getItem(STORAGE_KEY);
      return validTheme(value) ? value : null;
    } catch {
      return null;
    }
  }

  function writeStoredTheme(theme) {
    try {
      if (theme === "system") window.localStorage.removeItem(STORAGE_KEY);
      else window.localStorage.setItem(STORAGE_KEY, theme);
    } catch {
      // Theme switching remains available when storage is blocked.
    }
  }

  function updateControls(theme) {
    const next = theme === "dark" ? "light" : "dark";
    const message = `Switch to ${next} theme`;
    const label = window.unmumbleLanguage?.state.t(message) ?? message;
    document.querySelectorAll("[data-theme-toggle]").forEach((control) => {
      control.setAttribute("aria-pressed", String(theme === "dark"));
      control.setAttribute("aria-label", label);
      control.setAttribute("title", label);
    });
  }

  function updateThemeColor(theme) {
    const color = theme === "dark" ? "#0d1116" : "#f5f3ec";
    document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => {
      meta.setAttribute("content", color);
    });
  }

  function applyTheme(theme, preference = readStoredTheme() || "system") {
    root.dataset.theme = theme;
    root.dataset.themePreference = preference;
    window.dispatchEvent(new Event("unmumble-theme"));
    updateThemeColor(theme);
    updateControls(theme);
  }

  function resolvedTheme() {
    return readStoredTheme() || (media.matches ? "dark" : "light");
  }

  applyTheme(resolvedTheme());

  // Handle the first click before React can stop it while hydrating the page.
  window.addEventListener("click", (event) => {
    const target = event.target instanceof Element
      ? event.target.closest("[data-theme-toggle], [data-theme-choice]")
      : null;
    if (!target) return;
    const preference = target.dataset.themeChoice || (root.dataset.theme === "dark" ? "light" : "dark");
    const next = preference === "system" ? (media.matches ? "dark" : "light") : preference;
    writeStoredTheme(preference);
    applyTheme(next, preference);
  }, { capture: true });

  document.addEventListener("DOMContentLoaded", () => updateControls(resolvedTheme()), { once: true });
  window.addEventListener("unmumble-language", () => updateControls(root.dataset.theme));
  window.addEventListener("storage", (event) => {
    if (event.key === STORAGE_KEY) applyTheme(validTheme(event.newValue) ? event.newValue : resolvedTheme());
  });
  media.addEventListener?.("change", () => {
    if (!readStoredTheme()) applyTheme(media.matches ? "dark" : "light");
  });
})();
