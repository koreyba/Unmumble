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

  // The React layout already sent this catalog with the page. Reuse it for
  // the live translator and for controls outside React (such as feedback).
  function hydrate(lang, catalog, source) {
    english = source;
    if (catalog && state.awaitingCatalog && state.requested === lang) {
      publish(state.preference, state.detected, lang, localizedMessages(source, catalog));
    }
  }

  const trainer = window.unmumbleTrainerLabels;
  delete window.unmumbleTrainerLabels;
  let revision = 0;
  async function apply(preference, initial = false) {
    const current = ++revision;
    const detected = detect();
    const requested = preference === "auto" ? detected : preference;
    const path = catalogs.get(requested);
    if (!path) {
      publish(preference, detected, requested, new Map());
      return;
    }
    if (initial && requested === trainer?.lang) {
      publish(preference, detected, requested, new Map(trainer.entries));
      return;
    }
    if (initial && requested === document.documentElement.lang) {
      state = { preference, detected, requested, lang: requested, languages, awaitingCatalog: true, t: message => message };
      return;
    }

    // Keep the previous translation while switching between two languages.
    if (!state) publish(preference, detected, requested, new Map());
    else state = { ...state, preference, detected, requested, awaitingCatalog: false };
    let messages = new Map();
    try {
      const response = await fetch(path);
      const catalog = response.ok ? await response.json() : null;
      if (current !== revision) return;
      if (catalog && typeof catalog === "object" && !Array.isArray(catalog) && Object.keys(catalog).length) {
        messages = localizedMessages(await loadEnglish(), catalog);
      }
    } catch {
      // A missing catalog or offline request leaves the English interface intact.
    }
    if (current === revision) publish(preference, detected, requested, messages);
  }

  function savedCookie() {
    try {
      return preferenceFor(document.cookie.match(/(?:^|;\s*)unmumble_ui=([^;]+)/)?.[1]);
    } catch {
      return "auto";
    }
  }

  function saveCookie(preference) {
    try {
      const age = preference === "auto" ? 0 : 31536000;
      document.cookie = "unmumble_ui=" + preference + "; Path=/; Max-Age=" + age + "; SameSite=Lax" + (location.protocol === "https:" ? "; Secure" : "");
    } catch {
      // Language changes still work when cookies are disabled.
    }
  }

  function choose(value) {
    const preference = preferenceFor(value);
    saveCookie(preference);
    try {
      if (preference === "auto") localStorage.removeItem(key);
      else localStorage.setItem(key, preference);
    } catch {
      // The current page can still switch languages if persistence is blocked.
    }
    void apply(preference);
  }

  // The trainer binds the menu and main controls as they are parsed, then
  // the whole document including mobile consent. Keep each original label once.
  const bound = new WeakSet();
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
    const bindings = nodes.filter(node => !bound.has(node)).map(node => {
      bound.add(node);
      return { node, source: node.nodeValue, last: node.nodeValue };
    });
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
    return () => {
      window.removeEventListener("unmumble-language", update);
      for (const { node } of bindings) bound.delete(node);
    };
  }

  window.unmumbleLanguage = { get state() { return state; }, choose, bindStatic, hydrate };
  window.addEventListener("storage", event => {
    if (event.key === key || event.key === null) void apply(preferenceFor(event.newValue));
  });
  window.addEventListener("languagechange", () => void apply(state.preference));
  let initial = savedCookie();
  if (initial === "auto") {
    try {
      initial = preferenceFor(localStorage.getItem(key));
    } catch {
      // Use browser preferences when storage is disabled.
    }
    // Migrate the pre-cookie preference once, before the document body is parsed.
    if (initial !== "auto") {
      saveCookie(initial);
      const rendered = trainer?.lang ?? document.documentElement.lang;
      if (rendered !== initial && savedCookie() === initial && document.currentScript) {
        location.reload();
        return;
      }
    }
  }
  void apply(initial, true);
})();
