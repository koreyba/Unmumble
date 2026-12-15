// Shared by the React app and the standalone trainer. Resolve stable IDs and
// original labels on static controls. Never pass learner text or media through this API.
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

  // Share the English lookup between language changes. The standalone
  // trainer has no React bundle and starts with its English HTML intact.
  let english;
  async function loadEnglish() {
    if (!english) {
      const response = await fetch("/locales/en.json");
      if (!response.ok) throw new Error("Missing English catalog");
      const source = await response.json();
      if (!source || typeof source !== "object" || Array.isArray(source)) throw new Error("Invalid English catalog");
      english = source;
    }
    return english;
  }

  let state;
  function publish(preference, detected, requested, messages) {
    const lang = messages.size ? requested : "en";
    function t(message) {
      const fallback = english && Object.hasOwn(english, message) ? english[message] : message;
      return messages.get(message) ?? fallback;
    }
    state = { preference, detected, requested, lang, languages, t };
    document.documentElement.lang = lang;
    window.dispatchEvent(new Event("unmumble-language"));
  }

  function localizedMessages(source, catalog) {
    const messages = new Map();
    for (const [id, original] of Object.entries(source)) {
      const translated = catalog[id];
      if (typeof translated === "string" && translated.trim()) {
        messages.set(id, translated);
        messages.set(original, translated);
      }
    }
    return messages;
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
      if (!Object.keys(catalog).length) return;
      const source = await loadEnglish();
      if (pending !== state) return;
      const messages = localizedMessages(source, catalog);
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
    return () => window.removeEventListener("unmumble-language", update);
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
