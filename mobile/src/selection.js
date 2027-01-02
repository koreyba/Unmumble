// A standalone, network-disabled document shared by the Android dialog and iOS action.
import { pageTextChunks, vocabularyLimitMessage } from "./selection-limits.js";
const byId = id => document.getElementById(id);
const meaning = byId("meaning");
const action = byId("action");
const pending = new Map();
let serial = 0;
let revision = 0;
let timer;
let text;
let owner;

function send(message) {
  if (window.UnmumbleSelection) window.UnmumbleSelection.postMessage(JSON.stringify(message));
  else window.webkit.messageHandlers.selection.postMessage(message);
}
window.receiveSelectionResponse = ({ id, status, body }) => {
  pending.get(id)?.({ status, body });
  pending.delete(id);
};
async function request(operation, data = {}) {
  const id = ++serial;
  const { status, body } = await new Promise(resolve => {
    pending.set(id, resolve);
    send({ id, operation, data });
  });
  if (status === 503 && JSON.parse(body)?.code === "STUDY_UNAVAILABLE") throw new Error("study");
  if (status === 401 || status === 403) throw new Error("account");
  if (operation === "translate" && status === 422 && JSON.parse(body)?.code === "unsupported_language") {
    throw new Error("language");
  }
  if (status !== 200 && status !== 201) throw new Error("network");
  return JSON.parse(body);
}
function display(status, label, next) {
  byId("status").textContent = status;
  action.disabled = !next;
  action.dataset.save = String(next === save);
  action.dataset.undo = String(label === "Undo");
  byId("action-label").textContent = label || "Save to Unmumble";
  action.onclick = next || null;
}
function failure(error, retry) {
  if (error.message === "account") {
    display("Sign in from the Unmumble app, then select the text again.", "Close", closePopup);
  } else if (error.message === "study") {
    display("This learning language is temporarily unavailable. Open Unmumble to switch languages.", "Close", closePopup);
  } else if (error.message === "language") {
    display("Choose a different native language in Unmumble settings, then select the text again.", "Close", closePopup);
  } else display("Could not reach Unmumble. Check your connection.", "Try again", retry);
}
function closePopup() {
  clearTimeout(timer);
  send({ operation: "close" });
}
byId("close").onclick = closePopup;
byId("cancel").onclick = closePopup;
const themeButton = byId("theme");
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  const next = theme === "dark" ? "light" : "dark";
  themeButton.setAttribute("aria-label", `Switch to ${next} theme`);
  themeButton.onclick = () => {
    applyTheme(next);
    send({ operation: "theme", theme: next });
  };
}
const pair = () => ({ text, translation: meaning.value.trim().replace(/\s+/gu, " ") });

async function save() {
  const card = pair();
  meaning.disabled = true;
  display("Saving…");
  try {
    const saved = await request("save", card);
    if (!saved.id) throw new Error("unconfirmed");
    if (saved.created === true && saved.updated_at) {
      display("✓ Saved to Unmumble", "Undo", () => undo(card, saved));
    } else display("✓ In your vocabulary", "Done", closePopup);
  } catch (error) {
    meaning.disabled = false;
    failure(error, () => lookup());
  }
}
async function undo(card, saved) {
  display("Checking your card…");
  try {
    const data = await request("read", { id: saved.id });
    const row = data.phrases?.length === 1 && data.phrases[0];
    if (data.user?.id !== owner || row?.id !== saved.id || row.updated_at !== saved.updated_at ||
      row.status !== "to_learn" || row.text?.toLowerCase() !== card.text.toLowerCase() ||
      row.translation !== saved.translation) throw new Error("changed");
    const result = await request("undo", { id: saved.id });
    if (result.ok !== true) throw new Error("unconfirmed");
    meaning.disabled = false;
    display("Removed", "Save to Unmumble", save);
  } catch {
    display("Could not confirm removal. Check your vocabulary.", "Close", closePopup);
  }
}
async function lookup(delay = 0) {
  const check = ++revision;
  clearTimeout(timer);
  const card = pair();
  const limit = vocabularyLimitMessage(text, card.translation);
  if (limit || !card.translation) return display(limit || "Enter a translation.");
  if (!owner) return display("Sign in from the Unmumble app to save.", "Close", closePopup);
  display("Checking your vocabulary…");
  timer = setTimeout(async () => {
    try {
      const { match } = await request("lookup", card);
      if (check !== revision) return;
      if (match === "saved") display("✓ Already in your vocabulary", "Done", closePopup);
      else if (match === "partial") display("Some meanings are already saved.", "Save separately in Unmumble", save);
      else if (match === "none") display("", "Save to Unmumble", save);
      else throw new Error("invalid");
    } catch (error) {
      if (check === revision) failure(error, () => lookup());
    }
  }, delay);
}
async function translate() {
  byId("cancel").hidden = true;
  document.querySelector(".translation").hidden = false;
  display("Translating…");
  meaning.disabled = true;
  try {
    const session = await request("session");
    const study = byId("term").lang;
    if (study !== "en" && !session.studyLanguages?.includes(study)) throw new Error("study");
    owner = session.user?.id;
    const translations = [];
    for (const chunk of pageTextChunks(text)) {
      const result = await request("translate", { text: chunk });
      if (!result.translation?.trim()) throw new Error("empty");
      translations.push(result.translation);
    }
    meaning.value = translations.join(" ");
    meaning.disabled = false;
    await lookup();
  } catch (error) {
    failure(error, translate);
  }
}
meaning.oninput = () => lookup(300);
window.showSelection = (selection, preference, approved, study = "en") => {
  byId("study").textContent = study.toUpperCase();
  byId("term").lang = study;
  const systemTheme = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  applyTheme(preference === "light" || preference === "dark" ? preference : systemTheme);
  text = selection.normalize("NFC").trim().replace(/\s+/gu, " ");
  byId("term").textContent = text;
  if (!text || text.length > 5000) return display("Select between 1 and 5,000 characters.", "Close", closePopup);
  if (approved === true) return void translate();
  byId("cancel").hidden = false;
  const notice = approved === false
    ? "When you use this shortcut, Unmumble sends the selected text to DeepL for translation. Allow this on this device?"
    : "Unmumble will send this selection to DeepL for translation.";
  display(notice, approved === false ? "Allow and translate" : "Translate", () => {
    // Older OTA-compatible shells have no preference store for this permission.
    if (approved === false) send({ operation: "consent" });
    void translate();
  });
};
send({ operation: "ready" });
