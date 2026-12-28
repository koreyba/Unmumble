import { MAX_ANSWER, type ExerciseNode, type ExerciseRequest, type ExerciseUpdate } from "./protocol.ts";
import baseRules from "./surface.css?inline";

// Class names in generated markup are private to the allowlisted CSS matcher.
function configureControl(el: HTMLElement, type?: string) {
  if (el instanceof HTMLButtonElement) {
    el.type = "button";
    el.className = "ui-button";
  }
  if (el instanceof HTMLSelectElement) el.className = "ui-select";
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    if (el instanceof HTMLInputElement) {
      el.type = type === "checkbox" ? "checkbox" : "text";
      if (el.type === "text") el.className = "ui-input";
    } else el.className = "ui-textarea";
    el.autocomplete = "off";
    el.maxLength = MAX_ANSWER;
    el.spellcheck = false;
  }
}

// Only the trusted compiler produces these nodes. No DOM parsing of strings,
// guest event handlers, URL-bearing attributes or stylesheet injection.
function materialize(node: ExerciseNode): Node {
  if (typeof node === "string") return document.createTextNode(node);
  const el = document.createElement(node.tag);
  if (node.id) el.id = node.id;
  for (const key of ["hidden", "disabled", "aria-label", "lang", "placeholder", "for", "value", "selected", "checked"]) {
    if (Object.hasOwn(node.attrs, key)) el.setAttribute(key, node.attrs[key]);
  }
  configureControl(el, node.attrs.type);
  for (const [name, value] of Object.entries(node.style)) el.style.setProperty(name, value);
  for (const child of node.children) el.appendChild(materialize(child));
  return el;
}

function apply(root: ShadowRoot, update: ExerciseUpdate) {
  if (update.nodes) {
    const base = document.createElement("style");
    base.textContent = baseRules;
    root.replaceChildren(base, ...update.nodes.map(materialize));
  }
  for (const [id, text] of Object.entries(update.text || {})) {
    const target = root.getElementById(id);
    if (target) target.textContent = text;
  }
  for (const key of ["hidden", "disabled"] as const) {
    for (const [id, flag] of Object.entries(update[key] || {})) root.getElementById(id)?.toggleAttribute(key, flag);
  }
}

function collectFields(root: ShadowRoot) {
  const values: Record<string, string> = Object.create(null);
  let length = 0;
  for (const field of root.querySelectorAll("input,textarea,select")) {
    if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement || field instanceof HTMLSelectElement)) continue;
    const value = field instanceof HTMLInputElement && field.type === "checkbox" ? String(field.checked) : field.value;
    length += value.length;
    if (length > 12_000) throw new Error("Too much input");
    values[field.id] = value;
  }
  return values;
}

export type ExerciseState = { status: "loading" | "ready" | "failed"; answer?: string };

export function mountExercise(host: HTMLElement, source: string, notify: (state: ExerciseState) => void) {
  let root: ShadowRoot;
  let worker: Worker;
  try {
    root = host.shadowRoot || host.attachShadow({ mode: "open" });
    worker = new Worker(new URL("./exercise.worker.ts", import.meta.url), { type: "module" });
  } catch {
    // Fail closed on unsupported clients. Never use native script evaluation.
    notify({ status: "failed" });
    return;
  }
  let timer: ReturnType<typeof setTimeout> | null = null;
  let closed = false;

  function close() {
    closed = true;
    if (timer !== null) clearTimeout(timer);
    worker.terminate();
    root.removeEventListener("click", click);
    root.removeEventListener("input", edit);
    root.replaceChildren();
  }
  function fail() {
    if (closed) return;
    close();
    notify({ status: "failed" });
  }
  function request(data: ExerciseRequest) {
    timer = setTimeout(fail, "source" in data ? 12_000 : 1000);
    worker.postMessage(data);
  }
  let edited = false;
  function edit() {
    edited = true;
    notify({ status: "ready" });
  }
  function click(event: Event) {
    if (timer !== null || closed || !(event.target instanceof Element)) return;
    const button = event.target.closest("button");
    if (!button || button.disabled) return;
    try {
      notify({ status: "ready" });
      edited = false;
      request({ id: button.id, fields: collectFields(root) });
    } catch { fail(); }
  }
  worker.onmessage = ({ data }: MessageEvent<ExerciseUpdate | null>) => {
    if (closed || timer === null) return;
    clearTimeout(timer);
    timer = null;
    if (!data) return fail();
    try {
      apply(root, data);
      notify({ status: "ready", answer: edited ? undefined : data.answer });
    } catch { fail(); }
  };
  worker.onmessageerror = fail;
  worker.onerror = event => {
    event.preventDefault();
    fail();
  };
  root.addEventListener("click", click);
  root.addEventListener("input", edit);
  try { request({ source }); } catch { fail(); }
  return close;
}
