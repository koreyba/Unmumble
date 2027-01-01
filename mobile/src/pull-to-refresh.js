// The main app and standalone trainer share this runtime. Leave scrolling and
// long-press / swipe gestures with the WebView and existing touch handlers.
const threshold = 96;
const interruptions = [
  "dialog[open]", '[aria-modal="true"]', "[data-dragging]", ".practice-undo",
  ".practice-tour", ".trainer-tour:not([hidden])",
  ".ai-chat-conversation[data-turn-busy]", ".ai-chat-composer-field.has-draft",
].join(", ");

function blocked() {
  return window.scrollY > 0 || window.visualViewport?.scale > 1 ||
    document.querySelector(interruptions) || document.querySelector('input[type="password"]')?.value;
}

export function installPullToRefresh() {
  if (location.pathname === "/logout") return;
  const indicator = document.createElement("div");
  indicator.id = "pull-refresh";
  indicator.setAttribute("aria-hidden", "true");
  indicator.style.cssText = `
    position: fixed; z-index: 9999; pointer-events: none; left: 50%; top: env(safe-area-inset-top, 0px);
    width: 40px; height: 40px; display: grid; place-items: center; border-radius: 50%;
    box-shadow: 0 2px 12px #0003;
  `;
  indicator.innerHTML = `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M20 11a8 8 0 1 0-2 6M20 5v6h-6"/></svg>`;
  let start;
  let ready = false;
  const reset = () => {
    start = null;
    ready = false;
    indicator.remove();
  };
  const passive = { passive: true };
  document.addEventListener("touchstart", event => {
    reset();
    if (event.touches.length !== 1 || event.defaultPrevented || blocked()) return;
    if (event.target.closest("input, textarea, select, [contenteditable], .phrase-row__grip, #captionText, video")) return;
    if (event.composedPath().some(node => node.scrollTop > 0)) return;
    start = event.touches[0];
  }, passive);
  document.addEventListener("touchmove", event => {
    if (!start) return;
    if (event.defaultPrevented || event.touches.length !== 1 || window.scrollY > 0) return reset();
    const dx = Math.abs(event.touches[0].clientX - start.clientX);
    const dy = event.touches[0].clientY - start.clientY;
    if (!indicator.isConnected && Math.max(dx, Math.abs(dy)) < 10) return;
    if (dy <= dx * 1.5 || (!indicator.isConnected && blocked())) return reset();
    const progress = Math.min(1, dy / threshold);
    ready = progress === 1;
    indicator.style.background = ready ? "var(--play, #ef4936)" : "var(--paper, white)";
    indicator.style.color = ready ? "white" : "var(--accent-ink, #b83121)";
    indicator.style.opacity = String(progress);
    indicator.style.transform = `translate(-50%, ${progress * 60 - 44}px) rotate(${progress * 270}deg)`;
    if (!indicator.isConnected) document.body.append(indicator);
  }, passive);
  document.addEventListener("touchcancel", reset, passive);
  document.addEventListener("touchend", event => {
    const refresh = ready && !event.defaultPrevented && !blocked();
    reset();
    if (refresh) location.reload();
  }, passive);
}
