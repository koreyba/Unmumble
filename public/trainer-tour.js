// The trainer is a standalone page. Reuse the Practice guide's visuals, but
// follow the live player: caption timing and available words vary by clip.
export function startTrainerTour({
  uiText: t, setButtonLabel, pauseForCaption, fromPractice, phrase, playing, normalizeWordForTranslation,
}) {
  const control = name => document.querySelector(`[data-tour="${name}"]`);
  const nextVideo = control("next-video");
  const previousVideo = control("previous-video");
  const playPause = control("play-pause");
  const previousCaption = control("previous-caption");
  const nextCaption = control("next-caption");
  const captionText = control("caption-text");
  const addWordButton = control("add-word");
  const saveVideo = control("save-video");
  const backButton = control("trainer-back");
  const viewerPhrase = control("trainer-phrase");

  const style = document.createElement("link");
  style.rel = "stylesheet";
  style.href = "/practice-tour.css";
  const overlay = document.createElement("div");
  overlay.className = "practice-tour trainer-tour";
  overlay.hidden = true;
  overlay.innerHTML = `
    <svg aria-hidden="true" width="100%" height="100%">
      <mask id="tour-shade">
        <rect width="100%" height="100%" fill="white"/>
        <rect id="tour-target" rx="28"/>
        <rect id="tour-other" rx="28"/>
      </mask>
      <rect width="100%" height="100%" fill="#09090e" mask="url(#tour-shade)" class="trainer-tour__shade"/>
      <g fill="none" stroke="var(--play)" stroke-width="2">
        <use href="#tour-target"/><use href="#tour-other"/>
      </g>
    </svg>
    <aside class="practice-tour__tip" aria-labelledby="tour-title">
      <div class="practice-tour__top">
        <div class="practice-tour__meter" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>
        <span></span><a href="#back"></a>
      </div>
      <div aria-live="polite" aria-atomic="true" class="practice-tour__copy">
        <h2 id="tour-title"></h2><p id="tour-instruction"></p>
      </div>
      <a class="trainer-tour__skip" href="#word"></a>
      <div class="practice-tour__mcp"><a href="/ai" target="_blank" rel="noopener noreferrer"></a> <span></span></div>
    </aside>`;
  document.body.append(overlay);
  const find = selector => overlay.querySelector(selector);
  const tip = find("aside");
  const skip = find(".practice-tour__top a");
  const skipCaptions = find(".trainer-tour__skip");
  const meter = overlay.querySelectorAll("i");
  let targets = [];
  let step;
  let word;
  let ready = false;
  let switching = "";
  let pausing = false;
  let switchTimeout;
  let awaitingWord = false;

  function revealTarget(node, height, entering) {
    const area = node.getBoundingClientRect();
    const clipped = area.top < (entering ? 12 : 0) || area.bottom > height - (entering ? 72 : 0);
    if (area.height && area.height <= height && (clipped || (entering && step === "word"))) {
      node.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
    }
  }

  function position() {
    if (overlay.hidden) return;
    const width = window.innerWidth;
    const height = window.visualViewport?.height ?? innerHeight;
    tip.toggleAttribute("data-compact", height < 620 || width < 380);
    // The browser can adjust the scroll position after the translation panel changes size.
    revealTarget(targets[0], height, false);
    const rects = targets.map(node => node.getBoundingClientRect());
    for (const [i, id] of ["#tour-target", "#tour-other"].entries()) {
      const area = rects[i];
      const ring = find(id);
      ring.setAttribute("width", area ? area.width + 8 : 0);
      if (!area) continue;
      ring.setAttribute("x", area.left - 4);
      ring.setAttribute("y", area.top - 4);
      ring.setAttribute("height", area.height + 8);
      ring.setAttribute("rx", step === "word" || step === "add" ? 12 : 32);
    }
    const area = rects[0];
    const center = area.left + area.width / 2;
    const left = Math.max(12, Math.min(center - tip.offsetWidth / 2, width - tip.offsetWidth - 12));
    const above = area.top > tip.offsetHeight + 28 && (step !== "captions" || height - area.bottom < tip.offsetHeight + 28);
    const y = above ? area.top - tip.offsetHeight - 20 : area.bottom + 20;
    tip.dataset.side = above ? "top" : "bottom";
    tip.style.top = Math.max(8, Math.min(y, height - tip.offsetHeight - 8)) + "px";
    tip.style.left = left + "px";
    tip.style.setProperty("--pointer", Math.max(22, Math.min(center - left, tip.offsetWidth - 22)) + "px");
  }

  function show(next) {
    step = overlay.dataset.step = next;
    const captions = [previousCaption, nextCaption];
    if (previousCaption.disabled && !nextCaption.disabled) captions.reverse();
    const [stage, title, copy, ...controls] = {
      next: [1, "Next video", "Tap to hear the same phrase in another video.", nextVideo],
      previous: [1, "Previous video", "Tap to return to the first video.", previousVideo],
      playback: [2, playing() ? "Pause playback" : "Play playback", "Tap to play or pause the video.", playPause],
      captions: [3, "Captions", "The arrows beside the subtitles jump between lines in this video. Try either arrow when it lights up.", ...captions],
      word: [4, "Translate a word", "Tap “{word}” in the subtitles. You can look up any word, even outside the highlighted phrase.", word],
      add: [4, "To Learn", "Tap “{learn}” to add “{word}” to your practice list.", addWordButton],
      save: [5, "Want to watch the full video?", "Tap “{save}” to find it later in Videos.", saveVideo],
      back: [5, "Back to Practice", "Tap the arrow to continue the Practice tour. This demo leaves your library unchanged.", backButton],
    }[step];
    for (const target of targets) target.removeAttribute("aria-describedby");
    targets = controls;
    backButton.classList.toggle("tour-back", step === "back");
    meter.forEach((dot, i) => { dot.dataset.filled = String(i < stage); });
    find(".practice-tour__top span").textContent = stage + " / " + meter.length;
    skip.textContent = t("Skip tour");
    skip.hidden = step === "back";
    skipCaptions.textContent = t("Skip captions");
    skipCaptions.hidden = step !== "captions";
    find("h2").textContent = t(title);
    const waiting = step === "next" && nextVideo.disabled;
    find("p").textContent = waiting ? t("YouGlish is still loading. The phrase will start when it is ready.") :
      t(copy, { word: normalizeWordForTranslation(word?.textContent), learn: t("To Learn"), save: t("Save to Videos") });
    find(".practice-tour__mcp").hidden = !["word", "add"].includes(step);
    find(".practice-tour__mcp a").textContent = t("MCP connected?");
    find(".practice-tour__mcp span").textContent = t("Just ask your agent.");
    for (const target of targets) target.setAttribute("aria-describedby", "tour-instruction");
    const focus = controls.find(node => !node.disabled) ?? (step === "captions" ? skipCaptions : skip);
    focus.focus({ preventScroll: true });
    revealTarget(controls[0], innerHeight, true);
    position();
  }

  function chooseWord() {
    // Prefer a meaningful word over short function words. Never ask the
    // learner to add the search phrase again.
    const options = [...captionText.querySelectorAll('[data-tour="caption-word"]')];
    word = options.filter(node => /\p{L}/u.test(node.textContent) &&
      normalizeWordForTranslation(node.textContent).toLowerCase() !== phrase.toLowerCase())
      .sort((a, b) => b.textContent.length - a.textContent.length)[0];
    awaitingWord = !word;
    if (!word) {
      show("captions");
      if (!playing()) playPause.click();
      return;
    }
    pauseForCaption();
    show("word");
  }

  function back() {
    clearTimeout(switchTimeout);
    switching = "";
    awaitingWord = false;
    pauseForCaption();
    show("back");
  }
  skip.onclick = event => { event.preventDefault(); back(); };
  skipCaptions.onclick = event => { event.preventDefault(); chooseWord(); };
  const allowed = () => step === "captions" ? [...targets, playPause] : targets;
  function guard(event) {
    if (tip.contains(event.target)) return;
    if (!switching && allowed().some(node => node.contains(event.target))) {
      if (event.type === "click" && (step === "next" || step === "previous")) {
        // The provider may ignore an early command. Wait for a new clip and
        // its first subtitle before asking the user to switch again.
        switching = "video";
        switchTimeout = setTimeout(() => { switching = ""; }, 8000);
      }
      if (event.type === "click" && step === "playback") pausing = playing();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  }
  document.addEventListener("pointerdown", guard, true);
  document.addEventListener("click", guard, true);
  document.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      event.preventDefault();
      if (step === "back") backButton.click();
      else back();
    } else if (event.key === "Tab") {
      const items = [...allowed(), ...tip.querySelectorAll("a")].filter(node => !node.disabled && node.getClientRects().length);
      const i = items.indexOf(document.activeElement);
      event.preventDefault();
      items[(i + (event.shiftKey ? -1 : 1) + items.length) % items.length]?.focus();
    }
  }, true);
  // When the clip was already playing, let the learner resume it after
  // pausing. The provider needs playback to discover neighboring lines.
  playPause.addEventListener("click", () => {
    if (step === "playback" && !pausing) show("captions");
  });
  previousCaption.addEventListener("click", chooseWord);
  nextCaption.addEventListener("click", chooseWord);
  window.addEventListener("scroll", position, true);
  window.addEventListener("resize", position);
  window.visualViewport?.addEventListener("resize", position);
  const observer = new ResizeObserver(position);
  for (const node of [document.body, tip, captionText, viewerPhrase]) observer.observe(node);
  window.addEventListener("unmumble-language", () => show(step));
  style.onload = () => { overlay.hidden = false; position(); };
  style.onerror = back;
  document.head.append(style);
  nextVideo.disabled = true;
  show("next");

  function enableNavigation() {
    if (step === "next" && ready && nextVideo.disabled && captionText.querySelector('[data-tour="caption-word"], [data-tour="caption-match"]')) {
      nextVideo.disabled = false;
      show("next");
    }
  }

  return {
    ready() {
      ready = true;
      enableNavigation();
    },
    changedVideo() {
      if (switching) switching = "caption";
    },
    caption() {
      enableNavigation();
      if (switching === "caption") {
        clearTimeout(switchTimeout);
        switching = "";
        show(step === "next" ? "previous" : "playback");
      } else if (awaitingWord || step === "word" || step === "add") chooseWord();
      else if (step === "captions") show("captions");
      else position();
    },
    playback() {
      if (step === "playback") show(step);
    },
    unavailable(reason) {
      if (step !== "next" && step !== "previous") return;
      back();
      find("h2").textContent = t(reason);
    },
    translated() {
      if (step === "word") show("add");
    },
    addWord(text, context, translation) {
      if (step !== "add") return;
      if (fromPractice) {
        try {
          sessionStorage.setItem("unmumble:tour-word", JSON.stringify({ phrase, text, context, translation }));
        } catch { /* The guide can still finish with browser storage disabled. */ }
      }
      setButtonLabel(addWordButton, "Added");
      addWordButton.disabled = true;
      if (saveVideo.hidden) back();
      else show("save");
    },
    saved: back,
  };
}
