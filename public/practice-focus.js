(() => {
  const find = selector => document.querySelector(selector);

  function bindPanel(id) {
    const open = find("#" + id + "Button");
    const dialog = find("#" + id);
    const close = dialog.querySelector("header button");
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

  const options = bindPanel("practiceSettings");
  const header = find(".viewer-header");
  const controls = find("#playerControls");
  const back = find("#backBtn");
  const theme = find(".theme-toggle");

  // Let the heading wrap once. Longer phrases are readable without moving
  // the transport or video, even if the player changes captions underneath.
  const phrase = find("#viewerPhrase");
  const detail = bindPanel("phraseDetail");
  const text = detail.dialog.querySelector("div");
  const measure = () => {
    text.textContent = phrase.textContent;
    detail.open.hidden = phrase.scrollHeight <= phrase.clientHeight + 1;
  };
  new ResizeObserver(measure).observe(phrase);
  new MutationObserver(measure).observe(phrase, { childList: true });

  const topBar = find(".site-navigation-inner");
  const nav = find(".site-primary-links");
  window.UnmumbleTrainer.observeNavigationLabels?.(nav);
  const account = find(".site-account");

  // Only the account and player actions change position on phones or in full video.
  const phone = matchMedia("(max-width: 760px)");
  function arrangeNavigation() {
    const fullVideo = document.body.classList.contains("full-video-mode");
    const active = fullVideo ? "/videos" : "/practice";
    for (const link of nav.querySelectorAll("a")) {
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
    if (phone.matches) {
      if (fullVideo) options.dialog.querySelector("header").prepend(theme);
      else options.open.before(theme);
      options.dialog.append(account);
    } else {
      account.prepend(theme);
      topBar.append(account);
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
    if (event.button !== 0 || event.pointerType !== "mouse") return;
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
