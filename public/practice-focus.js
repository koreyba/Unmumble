// Alternate presentation for /trainer?view=focus. Move the original controls
// before the trainer starts so there is only one player and one set of handlers.
(() => {
  const view = new URLSearchParams(location.search).get("view");
  if (view !== "focus" && view !== "compact") return;
  document.documentElement.dataset.practiceView = view;

  const find = selector => document.querySelector(selector);
  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = "/practice-focus.css";
  document.head.append(css);

  const icon = path => `<span class="button-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="${path}"/></svg></span>`;
  const button = (label, path, id) => {
    const node = document.createElement("button");
    node.type = "button";
    node.className = "focus-action";
    node.title = label;
    node.setAttribute("aria-label", label);
    node.innerHTML = icon(path);
    if (id) node.id = id;
    return node;
  };

  function panel(label, path, id) {
    const open = button(label, path, id + "Button");
    const dialog = document.createElement("dialog");
    dialog.id = id;
    dialog.className = "focus-panel";
    dialog.setAttribute("aria-labelledby", id + "Title");
    open.setAttribute("aria-haspopup", "dialog");
    open.setAttribute("aria-controls", id);
    const heading = document.createElement("header");
    const title = document.createElement("h2");
    title.id = id + "Title";
    title.textContent = label;
    const close = button("Close", "m6 6 12 12M6 18 18 6");
    heading.append(title, close);
    dialog.append(heading);
    document.body.append(dialog);
    open.addEventListener("click", () => dialog.showModal());
    close.addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", event => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right ||
          event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
    });
    return { open, dialog };
  }

  const options = panel("Practice settings", "M3 7h3m4 0h11M3 17h11m4 0h3M10 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm8 10a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z", "practiceSettings");
  const menu = panel("Menu", "M4 8h16M4 16h16", "practiceMenu");
  const header = find(".viewer-header");
  const save = find("#saveExampleBtn");
  const watch = find("#watchFullVideoBtn");
  const speed = find("#slowPlaybackBtn");
  const back = find("#backBtn");
  back.setAttribute("aria-label", "Back");
  back.title = "Back";
  save.querySelector(".button-icon").outerHTML = icon("M6 4.5A1.5 1.5 0 0 1 7.5 3h9A1.5 1.5 0 0 1 18 4.5V21l-6-4-6 4Z");
  watch.querySelector(".button-icon").outerHTML = icon("M4.5 4.5h15A2.5 2.5 0 0 1 22 7v10a2.5 2.5 0 0 1-2.5 2.5h-15A2.5 2.5 0 0 1 2 17V7a2.5 2.5 0 0 1 2.5-2.5ZM10 8.5l5 3.5-5 3.5z");
  speed.innerHTML = '<span class="normal-rate">1×</span><span class="slow-rate">0.75×</span>';
  find("#prevVideoBtn .button-icon").outerHTML = icon("M5 5v14m14-14L9 12l10 7Z");
  find("#nextVideoBtn .button-icon").outerHTML = icon("M19 5v14M5 5l10 7-10 7Z");

  const theme = find(".theme-toggle");
  watch.querySelector(".button-label").textContent = "Full video";
  header.append(watch, options.open, menu.open);

  // Let the heading wrap once. Longer phrases are readable without moving
  // the transport or video, even if the player changes captions underneath.
  const phrase = find("#viewerPhrase");
  const heading = find(".viewer-heading");
  const detail = panel("Full phrase", "m6 9 6 6 6-6", "phraseDetail");
  const text = document.createElement("div");
  detail.dialog.append(text);
  detail.open.hidden = true;
  heading.append(detail.open);
  const measure = () => {
    text.textContent = phrase.textContent;
    detail.open.hidden = phrase.scrollHeight <= phrase.clientHeight + 1;
  };
  new ResizeObserver(measure).observe(phrase);
  new MutationObserver(measure).observe(phrase, { childList: true });
  css.addEventListener("load", measure);

  const site = find(".site-navigation");
  const topBar = find(".site-navigation-inner");
  const nav = find(".site-primary-links");
  const account = find(".site-account");

  find(".source-row > span").textContent = "Source";
  const accent = find("#accentControl");
  accent.querySelector("span").classList.remove("ui-visually-hidden");
  const mode = find(".example-settings");
  const modeLabel = document.createElement("span");
  modeLabel.textContent = "Examples";
  mode.prepend(modeLabel);
  find(".example-actions").remove();
  options.dialog.append(find(".source-row"), accent, find("#exampleTools"));
  const tip = document.createElement("p");
  tip.textContent = "Tap a word to translate it. Select a phrase to listen or add it to your vocabulary.";
  options.dialog.append(tip);

  // Both mobile layouts reuse the same links and share the desktop header.
  const phone = matchMedia("(max-width: 760px)");
  function arrangeNavigation() {
    const compact = phone.matches && view === "compact";
    site.hidden = phone.matches;
    menu.open.hidden = !compact;
    if (!compact && menu.dialog.open) menu.dialog.close();
    if (!phone.matches) {
      topBar.append(nav, account);
    } else if (compact) {
      menu.dialog.append(nav, account);
    } else {
      document.body.prepend(nav);
      options.dialog.append(account);
    }
    const feedback = find("[data-feedback-open]");
    if (feedback) (compact ? menu.dialog : options.dialog).append(feedback);
  }
  document.addEventListener("DOMContentLoaded", () => {
    const feedback = find("[data-feedback-open]");
    feedback?.addEventListener("click", () => feedback.closest("dialog")?.close(), { capture: true });
    arrangeNavigation();
  });
  phone.addEventListener("change", arrangeNavigation);

  const caption = find(".caption-box");
  // Chromium confines a drag that starts on a focusable word. Restore its
  // keyboard tab stop as soon as the browser has started the selection.
  find("#captionText").addEventListener("pointerdown", event => {
    const word = event.target.closest(".caption-word");
    if (!word || event.button !== 0) return;
    word.removeAttribute("tabindex");
    requestAnimationFrame(() => { word.tabIndex = 0; });
  });
  const actions = find("#selectionActions");
  actions.setAttribute("role", "group");
  actions.setAttribute("aria-label", "Selected text");
  actions.setAttribute("aria-describedby", "selectionPreview");
  find("#selectionPreview").classList.add("ui-visually-hidden");
  actions.append(button("Clear selection", "m6 6 12 12M6 18 18 6", "clearSelectionBtn"));
  const dismiss = find("#clearTranslationBtn");
  dismiss.classList.add("focus-action");
  dismiss.setAttribute("aria-label", "Hide translation");
  dismiss.title = "Hide translation";
  dismiss.innerHTML = icon("m6 6 12 12M6 18 18 6");
  caption.querySelector(".caption-label").remove();
  caption.prepend(find("#captionNavigation"));
  const controls = find("#playerControls");
  controls.replaceChildren(speed, find("#replayBtn"), find("#prevVideoBtn"),
    find("#playPauseBtn"), find("#nextVideoBtn"), find("#repeatCaptionBtn"), save);
  for (const control of [back, watch, theme, ...controls.children, ...find("#captionNavigation").children]) {
    control.classList.add("focus-action");
  }
  const workspace = find(".learning-workspace");
  workspace.classList.remove("ui-card");
  find(".media-panel").classList.remove("ui-card");
  workspace.append(find("#exampleMessage"));

  const shortcuts = new Map([
    [" ", "#playPauseBtn"],
    ["ArrowLeft", "#prevVideoBtn"],
    ["ArrowRight", "#nextVideoBtn"],
  ]);
  document.addEventListener("keydown", event => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey ||
        event.shiftKey || event.target !== document.body || find("dialog[open], .feedback-backdrop:not([hidden])")) return;
    const selector = shortcuts.get(event.key);
    if (!selector || !find(selector).getClientRects().length) return;
    event.preventDefault();
    if (!event.repeat) find(selector).click();
  });
})();
