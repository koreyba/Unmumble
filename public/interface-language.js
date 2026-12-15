// Shared by the React app and the standalone trainer. English UI copy is the
// message key and fallback. Never pass learner text or media through this API.
(() => {
  const key = "unmumble:interface-language";
  const languages = Object.freeze({
    en: "English",
    de: "Deutsch",
    es: "Español",
    fr: "Français",
    it: "Italiano",
    pl: "Polski",
    "pt-BR": "Português (Brasil)",
    ru: "Русский",
    tr: "Türkçe",
    uk: "Українська",
  });
  const codes = Object.keys(languages);
  const catalogs = new Map(codes.filter(code => code !== "en").map(code => [code, "/locales/" + code + ".json"]));
  const preferenceFor = value => codes.find(code => code === value) ?? "auto";

  function detect() {
    for (const tag of navigator.languages?.length ? navigator.languages : [navigator.language]) {
      if (!tag) continue;
      const lower = tag.toLowerCase();
      const base = lower.split("-")[0];
      const match = codes.find(code => code.toLowerCase() === lower)
        || codes.find(code => code === base)
        || codes.find(code => code.split("-")[0] === base);
      if (match) return match;
    }
    return "en";
  }

  let state;
  function publish(preference, detected, requested, messages) {
    const lang = messages.size ? requested : "en";
    state = { preference, detected, requested, lang, languages, t: message => messages.get(message) ?? message };
    document.documentElement.lang = lang;
    window.dispatchEvent(new Event("unmumble-language"));
  }

  async function apply(preference) {
    const detected = detect();
    const requested = preference === "auto" ? detected : preference;
    publish(preference, detected, requested, new Map());
    const path = catalogs.get(requested);
    if (!path) return;

    const pending = state;
    try {
      const response = await fetch(path);
      if (!response.ok) return;
      const catalog = await response.json();
      if (pending !== state || !catalog || typeof catalog !== "object" || Array.isArray(catalog)) return;
      const messages = new Map(Object.entries(catalog).filter(([, text]) => typeof text === "string" && text.trim()));
      if (messages.size) publish(preference, detected, requested, messages);
    } catch {
      // A missing catalog or offline request leaves the English interface intact.
    }
  }

  function choose(value) {
    const preference = preferenceFor(value);
    try {
      if (preference === "auto") localStorage.removeItem(key);
      else localStorage.setItem(key, preference);
    } catch {
      // The current page can still switch languages if persistence is blocked.
    }
    void apply(preference);
  }

  // Bind only fixed controls in the standalone HTML and feedback widget, before
  // any dynamic content is inserted. Keep icons, listeners and form values intact.
  function bindStatic(root) {
    const nodes = [];
    for (const element of root.querySelectorAll("[data-i18n]")) {
      for (const node of element.childNodes) {
        if (node.nodeType === Node.TEXT_NODE && node.nodeValue.trim()) nodes.push(node);
      }
    }
    for (const name of ["aria-label", "title", "placeholder"]) {
      for (const element of root.querySelectorAll("[" + name + "]")) nodes.push(element.getAttributeNode(name));
    }
    const bindings = nodes.map(node => ({ node, source: node.nodeValue, last: node.nodeValue }));
    function update() {
      for (const binding of bindings) {
        const { node, source, last } = binding;
        if (node.nodeValue !== last) continue;
        const next = source.replace(source.trim(), () => state.t(source.trim()));
        if (last !== next) node.nodeValue = binding.last = next;
      }
    }
    update();
    window.addEventListener("unmumble-language", update);
  }

  window.unmumbleLanguage = { get state() { return state; }, choose, bindStatic };
  window.addEventListener("storage", event => {
    if (event.key === key || event.key === null) void apply(preferenceFor(event.newValue));
  });
  window.addEventListener("languagechange", () => void apply(state.preference));
  let initial = "auto";
  try {
    initial = preferenceFor(localStorage.getItem(key));
  } catch {
    // Use browser preferences when storage is disabled.
  }
  void apply(initial);
})();
