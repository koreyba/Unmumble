// The packaged trainer starts blocked, even if this file fails to load.
// Run after practice-focus.js and before the trainer binds translated labels.
(() => {
  const settings = document.getElementById("practiceSettings");
  const dialog = document.createElement("dialog");
  dialog.id = "mediaConsent";
  dialog.className = "focus-panel";
  dialog.setAttribute("aria-labelledby", "mediaConsentTitle");
  dialog.setAttribute("aria-describedby", "mediaQuery mediaPlayback mediaChoice");
  dialog.innerHTML = `
    <h2 data-i18n id="mediaConsentTitle" tabindex="-1" autofocus>Allow online examples?</h2>
    <p data-i18n id="mediaQuery">For video, Unmumble sends the phrase and accent to YouGlish. For audio, it sends the phrase or recording ID to Tatoeba.</p>
    <p data-i18n id="mediaPlayback">These services and YouTube (Google) receive your IP address and device details for playback. They may use cookies for analytics and advertising.</p>
    <p data-i18n id="mediaChoice">You can change this choice in Practice settings on this device.</p>
    <button data-i18n type="button" class="ui-button ui-button--block ui-button--primary" id="allowMedia">Allow examples</button>
    <button data-i18n type="button" class="ui-button ui-button--block" id="declineMedia">Don’t allow</button>`;
  const review = document.createElement("button");
  review.type = "button";
  review.className = "ui-button ui-button--block";
  review.dataset.i18n = "";
  review.textContent = "Online examples";
  review.setAttribute("aria-haspopup", "dialog");
  review.disabled = true;
  review.id = "mediaSettings";
  settings.append(review);
  const placeholder = document.createElement("div");
  placeholder.id = "mediaDisabled";
  placeholder.hidden = true;
  placeholder.innerHTML = '<p data-i18n>Online examples are off.</p>';
  const open = review.cloneNode(true);
  open.id = "reviewMedia";
  placeholder.append(open);
  document.getElementById("mediaFrameSlot").before(placeholder);
  const style = document.createElement("style");
  style.textContent = `
    #mediaConsent { padding: 22px; }
    #mediaConsentTitle:focus { outline: none; }
    #allowMedia { --ui-bg: var(--accent-ink); --ui-fg: var(--paper); --ui-bg-hover: var(--accent-ink); }
    #mediaConsent p, #mediaDisabled p { font-size: 15px; line-height: 1.45; color: var(--ink); }
    #mediaConsent button, #mediaSettings { min-height: 46px; white-space: normal; margin-top: 12px; }
    #mediaDisabled { text-align: center; padding: 22px; background: var(--wash); border-radius: 18px; }
    #mediaDisabled:not([hidden]) + #mediaFrameSlot,
    body.media-blocked :is(.caption-box, #status, #playerControls > :not(#backBtn, #practiceSettingsButton)) { display: none; }
  `;
  document.head.append(style);
  document.body.append(dialog);

  let key, start;
  const showBlocked = blocked => {
    window.unmumbleMediaBlocked = blocked;
    placeholder.hidden = !blocked;
    document.body.classList.toggle("media-blocked", blocked);
  };
  window.requestTrainerMedia = (play, userId) => {
    key = "unmumble.mediaConsent.v1:" + encodeURIComponent(userId || "anonymous");
    let saved;
    try { saved = localStorage.getItem(key); } catch { /* Ask each time without storage. */ }
    start = play;
    open.disabled = review.disabled = false;
    showBlocked(saved !== "allow");
    if (saved === "allow") play();
    else if (saved !== "deny") dialog.showModal();
  };
  open.onclick = () => dialog.showModal();
  review.onclick = () => {
    settings.close();
    dialog.showModal();
  };
  dialog.querySelector("#allowMedia").onclick = () => {
    dialog.close();
    try { localStorage.setItem(key, "allow"); } catch { /* Allow only in this document. */ }
    if (!window.unmumbleMediaBlocked) return;
    showBlocked(false);
    start?.();
  };
  dialog.querySelector("#declineMedia").onclick = () => {
    dialog.close();
    const playing = !window.unmumbleMediaBlocked;
    showBlocked(true);
    try {
      localStorage.removeItem(key);
      localStorage.setItem(key, "deny");
    } catch { /* The next visit will ask again. */ }
    // Tear down the whole player, pending requests and any embedded sessions.
    if (playing) location.reload();
  };
})();
