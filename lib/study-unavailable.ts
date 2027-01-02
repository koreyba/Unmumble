// Both the React app and the standalone trainer may resume a disabled course
// from a bookmark, an old tab or a mobile reminder. Never replay that URL in EN.
export function showStudyUnavailable(continueInEnglish: () => Promise<void>) {
  if (typeof document === "undefined" || document.getElementById("study-unavailable")) return;
  const dialog = document.createElement("dialog");
  dialog.id = "study-unavailable";
  dialog.className = "ui-card ui-card--padded";
  dialog.setAttribute("aria-labelledby", "study-unavailable-label");
  const label = document.createElement("p");
  label.id = "study-unavailable-label";
  const retry = document.createElement("button");
  retry.className = "ui-button ui-button--ghost";
  retry.onclick = () => window.location.reload();
  const next = document.createElement("button");
  next.className = "ui-button ui-button--primary";
  let failed = false;
  function translate() {
    const t = window.unmumbleLanguage?.state.t ?? ((text: string) => text);
    label.textContent = failed
      ? t("Could not switch languages. Allow storage in your browser and try again.")
      : t("This learning language is temporarily unavailable.");
    next.textContent = t("Continue in English");
    retry.textContent = t("Retry");
  }
  next.onclick = async () => {
    next.disabled = true;
    try { await continueInEnglish(); }
    catch {
      next.disabled = false;
      failed = true;
      translate();
    }
  };
  translate();
  window.addEventListener("unmumble-language", translate);
  dialog.addEventListener("cancel", event => event.preventDefault());
  dialog.appendChild(label);
  dialog.appendChild(retry);
  dialog.appendChild(next);
  document.body.appendChild(dialog);
  dialog.showModal();
}
