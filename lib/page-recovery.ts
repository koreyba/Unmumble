// Both the page boundary and the initial document share one reload budget.
// The marker survives reload, but a new navigation gets a fresh entry.
export function reloadOnce() {
  try {
    if (history.state?.unmumbleRetried) return;
    history.replaceState({ ...history.state, unmumbleRetried: true }, "");
    location.reload();
  } catch {
    // Keep the manual retry available if the browser blocks history changes.
  }
}

let startup: MutationObserver | undefined;

export function watchHomeStartup() {
  const main = document.querySelector("body > main");
  if (!main || location.pathname !== "/") return;
  const { loadError, retry } = document.body.dataset;

  // React can remove the server-rendered page before the layout or error
  // boundary loads. Never replace a successful render or an existing error UI.
  startup = new MutationObserver(() => {
    if (main.isConnected) return;
    startup?.disconnect();
    if (location.pathname !== "/" || document.querySelector("main")) return;

    const fallback = document.createElement("main");
    fallback.className = "page-shell page-shell--narrow recovery-page";
    const alert = document.createElement("p");
    alert.role = "alert";
    alert.textContent = loadError ?? "Could not load this page.";
    const button = document.createElement("button");
    button.className = "ui-button ui-button--primary";
    button.textContent = retry ?? "Retry";
    button.onclick = () => location.reload();
    fallback.appendChild(alert);
    fallback.appendChild(button);
    document.body.appendChild(fallback);
    reloadOnce();
  });
  startup.observe(document.body, { childList: true });
}

export function finishHomeStartup() {
  if (!startup) return;
  startup.disconnect();
  startup = undefined;
  if (!history.state?.unmumbleRetried || document.querySelector(".recovery-page")) return;
  const state = { ...history.state };
  delete state.unmumbleRetried;
  try {
    history.replaceState(state, "");
  } catch {
    // Keeping the marker only disables a later automatic retry.
  }
}
