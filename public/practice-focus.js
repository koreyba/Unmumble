// Prepare the existing controls before the trainer attaches its handlers.
(() => {
  document.documentElement.dataset.practiceView = "focus";

  const find = selector => document.querySelector(selector);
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
    title.dataset.i18n = "";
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
  const header = find(".viewer-header");
  const save = find("#saveExampleBtn");
  const watch = find("#watchFullVideoBtn");
  const speed = find("#slowPlaybackBtn");
  const back = find("#backBtn");
  back.setAttribute("aria-label", "Back");
  back.title = "Back";
  const tourParams = new URLSearchParams(location.search);
  const resumeWord = tourParams.get("tour") === "1" && tourParams.get("from") === "practice"
    ? tourParams.get("phrase") : null;
  if (resumeWord) back.classList.add("tour-back");
  save.querySelector(".button-icon").outerHTML = icon("M6 4.5A1.5 1.5 0 0 1 7.5 3h9A1.5 1.5 0 0 1 18 4.5V21l-6-4-6 4Z");
  speed.innerHTML = '<span class="normal-rate">1×</span><span class="slow-rate">0.75×</span>';
  find("#prevVideoBtn .button-icon").outerHTML = icon("M5 5v14m14-14L9 12l10 7Z");
  find("#nextVideoBtn .button-icon").outerHTML = icon("M19 5v14M5 5l10 7-10 7Z");

  const theme = find(".theme-toggle");
  header.append(watch, options.open);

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

  const site = find(".site-navigation");
  const topBar = find(".site-navigation-inner");
  const nav = find(".site-primary-links");
  const account = find(".site-account");

  find(".source-row > span").textContent = "Source";
  const accent = find("#accentControl");
  accent.querySelector("span").classList.remove("ui-visually-hidden");
  const mode = find(".example-settings");
  const modeLabel = document.createElement("span");
  modeLabel.dataset.i18n = "";
  modeLabel.textContent = "Examples";
  mode.prepend(modeLabel);
  find(".example-actions").remove();
  options.dialog.append(find(".source-row"), accent, find("#exampleTools"));
  const tip = document.createElement("p");
  tip.dataset.i18n = "";
  tip.textContent = "Tap a word to translate it. Select a phrase to listen or add it to your vocabulary.";
  options.dialog.append(tip);

  // Keep the five destinations in reach while the player scrolls on phones.
  const phone = matchMedia("(max-width: 760px)");
  function arrangeNavigation() {
    const fullVideo = document.body.classList.contains("full-video-mode");
    const active = fullVideo ? "/videos" : "/practice";
    for (const link of nav.querySelectorAll("a")) {
      if (resumeWord && link.pathname === "/practice") {
        link.href = "/practice?tour=1#" + new URLSearchParams({ resume: resumeWord });
      }
      if (link.pathname === active) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
    if (fullVideo) {
      controls.prepend(back);
      controls.append(options.open);
    } else {
      header.prepend(back);
      header.append(options.open);
    }
    site.hidden = phone.matches;
    if (phone.matches) {
      document.body.prepend(nav);
      if (fullVideo) options.dialog.querySelector("header").prepend(theme);
      else options.open.before(theme);
      options.dialog.append(account);
    } else {
      find("#loginLink").before(theme);
      topBar.append(nav, account);
    }
    const feedback = find("[data-feedback-open]");
    if (feedback) options.dialog.append(feedback);
  }
  document.addEventListener("DOMContentLoaded", () => {
    find("[data-feedback-open]")?.addEventListener("click", () => options.dialog.close(), { capture: true });
    arrangeNavigation();
  });
  phone.addEventListener("change", arrangeNavigation);
  window.addEventListener("unmumble-full-video-change", arrangeNavigation);

  const caption = find(".caption-box");
  const captionText = find("#captionText");

  // Keep the browser selection so copying and the caption actions use the same text.
  function captionWords() {
    const words = [];
    const range = document.createRange();
    const nodes = document.createTreeWalker(captionText, NodeFilter.SHOW_TEXT);
    while (nodes.nextNode()) {
      const node = nodes.currentNode;
      for (const match of node.data.matchAll(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)) {
        const start = match.index;
        const end = start + match[0].length;
        range.setStart(node, start);
        range.setEnd(node, end);
        words.push({ node, start, end, rects: range.getClientRects() });
      }
    }
    return words;
  }

  function nearestWord(words, x, y) {
    let best = Infinity;
    let nearest = 0;
    words.forEach(({ rects }, index) => {
      for (const rect of rects) {
        // Prefer the same line when the pointer is in a gap.
        const dx = Math.max(rect.left - x, x - rect.right, 0);
        const dy = Math.max(rect.top - y, y - rect.bottom, 0);
        const score = dx + 4 * dy;
        if (score < best) {
          best = score;
          nearest = index;
        }
      }
    });
    return nearest;
  }

  let drag = null;
  captionText.addEventListener("pointerdown", event => {
    if (event.button !== 0) return;
    if (event.pointerType !== "mouse") {
      // Let native touch selection cross focusable words in Chromium.
      const word = event.target.closest(".caption-word");
      if (!word) return;
      word.removeAttribute("tabindex");
      requestAnimationFrame(() => { word.tabIndex = 0; });
      return;
    }
    if (!captionText.querySelector(".caption-word")) return;
    event.preventDefault();
    window.getSelection().removeAllRanges();
    event.target.setPointerCapture(event.pointerId);
    const { clientX: x, clientY: y, pointerId } = event;
    drag = { pointerId, x, y, firstNode: captionText.firstChild };
  });
  captionText.addEventListener("pointermove", event => {
    if (drag?.pointerId !== event.pointerId || !(event.buttons & 1)) return;
    if (drag.firstNode !== captionText.firstChild) {
      drag = null;
      return;
    }
    // Measure once, only when movement distinguishes a drag from a click.
    if (!drag.words) {
      if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 3) return;
      drag.words = captionWords();
      drag.anchor = nearestWord(drag.words, drag.x, drag.y);
      drag.scrollY = window.scrollY + captionText.scrollTop;
    }
    const { words, anchor } = drag;
    if (!words.length) return;
    const y = event.clientY + window.scrollY + captionText.scrollTop - drag.scrollY;
    const focus = nearestWord(words, event.clientX, y);
    if (drag.focus === focus) return;
    drag.focus = focus;
    const start = words[Math.min(anchor, focus)];
    const end = words[Math.max(anchor, focus)];
    const selection = window.getSelection();
    if (focus < anchor) selection.setBaseAndExtent(end.node, end.end, start.node, start.start);
    else selection.setBaseAndExtent(start.node, start.start, end.node, end.end);
  });
  document.addEventListener("lostpointercapture", event => {
    if (drag?.pointerId === event.pointerId) drag = null;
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
