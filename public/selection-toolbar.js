// One document listener serves all messages. Native selection handles can move
// the range after touchend, or take over the gesture and send touchcancel.
/** @typedef {{ capture: () => boolean, clear: () => void, touchOnly?: boolean }} SelectionHandlers */
/** @type {Map<HTMLElement, SelectionHandlers>} */
const surfaces = new Map();
/** @type {SelectionHandlers | null} */
let active = null;
let touch = false;

function prepareSelection(event) {
  // A toolbar press can collapse the range before the button consumes its text.
  if (event.target.closest(".ui-selection-actions")) active = null;
  touch = event.pointerType === "touch" || event.pointerType === "pen";
  if (!touch) return;
  // Let Chromium select across focusable words. Chat uses roving tab stops.
  const word = event.target.closest('.ui-selection-text [role="button"][tabindex]');
  if (!word) return;
  const index = word.tabIndex;
  word.removeAttribute("tabindex");
  requestAnimationFrame(() => { word.tabIndex = index; });
}

function syncSelection() {
  const selection = document.getSelection();
  const anchor = selection?.anchorNode;
  const element = anchor?.nodeType === Node.ELEMENT_NODE ? anchor : anchor?.parentElement;
  const surface = element?.closest(".ui-selection-text");
  const next = surface && !selection.isCollapsed && surface.contains(selection.focusNode)
    ? surfaces.get(surface) : null;
  if (!next && document.activeElement?.closest(".ui-selection-actions")) return;
  if (active && active !== next) active.clear();
  active = null;
  // Chat finishes mouse drags on pointerup. Captions pause as soon as selection starts.
  if (!next || (next.touchOnly && !touch)) return;
  if (next.capture()) active = next;
  else next.clear();
}

// Some WebViews expose a range at release without notifying the document.
function finishTouch(event) {
  const surface = event.target.closest(".ui-selection-text");
  if (!surface) return;
  touch = true;
  window.requestAnimationFrame(() => {
    if (!active && surface.contains(document.getSelection()?.anchorNode)) syncSelection();
  });
}

/**
 * @param {HTMLElement} surface
 * @param {SelectionHandlers} handlers
 */
export function observeTextSelection(surface, handlers) {
  if (!surfaces.size) {
    touch = window.matchMedia?.("(pointer: coarse)").matches ?? false;
    document.addEventListener("pointerdown", prepareSelection, true);
    document.addEventListener("selectionchange", syncSelection);
    document.addEventListener("touchend", finishTouch);
  }
  surfaces.set(surface, handlers);
  return () => {
    if (active === handlers) active = null;
    surfaces.delete(surface);
    if (surfaces.size) return;
    document.removeEventListener("pointerdown", prepareSelection, true);
    document.removeEventListener("selectionchange", syncSelection);
    document.removeEventListener("touchend", finishTouch);
  };
}

/**
 * The trainer and chat share the button list, icons and labels here. Read the
 * text only when an action runs, since a caption can change during playback.
 * @param {HTMLElement} root
 * @param {{
 *   t: (label: string) => string, getText: () => string,
 *   translate: (text: string) => void, listen: (text: string) => void,
 *   add: (text: string) => void, close: () => void,
 *   translating?: boolean, saving?: boolean, canTranslate?: boolean,
 *   canAdd?: boolean, addDescriptionId?: string
 * }} options
 */
export function renderSelectionToolbar(root, {
  t, getText, translate, listen, add, close, translating = false, saving = false,
  canTranslate = true, canAdd = true, addDescriptionId = "",
}) {
  const withSelection = run => () => {
    const text = getText();
    if (text) run(text);
  };

  function action(id, path, label, run, disabled = false, busy = false) {
    // Keep focus on the same button through language and request-state changes.
    let button = root.querySelector("#" + id);
    if (!button) {
      button = document.createElement("button");
      button.type = "button";
      button.id = id;
      button.className = "ui-button";
      // Only fixed icon paths go into the markup. Labels are always plain text.
      button.innerHTML = `<span class="button-icon" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false"><path d="${path}"/></svg></span><span class="button-label"></span>`;
      root.append(button);
    }
    button.lastElementChild.textContent = t(label);
    button.onclick = run;
    button.disabled = disabled || busy;
    button.setAttribute("aria-busy", String(busy));
    return button;
  }

  root.classList.add("ui-selection-actions");
  action("translateSelectionBtn", "M5 4h14M12 4v2M8 20l4-10 4 10M9.5 17h5M5 8h5M5 8c.7 4 3.1 6 7 7M19 8h-5",
    translating ? "Translating…" : "Translate", withSelection(translate), !canTranslate, translating);
  action("listenSelectionBtn", "M5 9v6h4l5 4V5L9 9H5zM17 9.5a4 4 0 0 1 0 5M19.5 7a7 7 0 0 1 0 10",
    "Listen", withSelection(listen));
  const save = action("addSelectionBtn", "M12 5v14M5 12h14", saving ? "Adding…" : "To Learn",
    withSelection(add), !canAdd, saving);
  if (addDescriptionId) save.setAttribute("aria-describedby", addDescriptionId);
  else save.removeAttribute("aria-describedby");
  const clear = action("clearSelectionBtn", "m6 6 12 12M6 18 18 6", "Clear selection", close, saving);
  clear.classList.add("ui-button--icon");
  clear.title = clear.textContent;
  clear.setAttribute("aria-label", clear.title);
}
