import { parseFragment, type DefaultTreeAdapterTypes as Tree } from "parse5";
import { MAX_SOURCE, type ExerciseNode } from "./protocol.ts";

const tags = new Set([
  "div", "section", "p", "span", "b", "strong", "em", "i", "small", "mark", "code", "br",
  "h2", "h3", "h4", "ul", "ol", "li", "label", "input", "textarea", "button", "select", "option",
  "table", "thead", "tbody", "tr", "th", "td", "details", "summary", "hr",
]);
const fields = new Set(["input", "textarea", "select"]);
const properties = new Set([
  "color", "background-color", "border", "border-color", "border-radius", "border-bottom",
  "font-size", "font-weight", "font-style", "text-align", "text-decoration", "line-height",
  "margin", "margin-top", "margin-bottom", "padding", "gap", "display", "flex-direction",
  "flex-wrap", "justify-content", "align-items", "width", "max-width",
]);

// CSS is data. Never forward a stylesheet, a selector or a function to the browser.
function declarations(source: string) {
  const result: Record<string, string> = {};
  for (const pair of source.split(";")) {
    const [name, raw] = pair.split(":").map(s => s.trim().toLowerCase());
    const key = name === "background" ? "background-color" : name;
    if (!properties.has(key) || !raw || raw.length > 64) continue;
    if (!/^[a-z0-9#.% -]+$/u.test(raw) || /[0-9]{4}|[0-9]e[0-9]|-[.0-9]/u.test(raw)) continue;
    if (key === "display" && !/^(?:block|flex|inline|inline-block|inline-flex|none)$/u.test(raw)) continue;
    if (key === "font-size" && !/^(?:1[2-9]|2[0-9]|3[0-2])px$/u.test(raw)) continue;
    if (key === "line-height" && !/^[12](?:\.[0-9])?$/u.test(raw)) continue;
    if (key !== "font-weight" && /[0-9](?:em|rem|vh|vw|cm|in|pt|ex|lh|ch)/u.test(raw)) continue;
    result[key] = raw;
  }
  return result;
}

function readRules(css: string) {
  const rules = [];
  for (const rule of css.split("}")) {
    const [selector, body] = rule.split("{");
    if (!body) continue;
    const style = declarations(body);
    for (const token of selector.split(",")) {
      if (rules.length >= 64) throw new Error("Too many style rules");
      if (/^[.#]?[a-zA-Z][\w-]*$/u.test(token.trim())) rules.push({ selector: token.trim(), style });
    }
  }
  return rules;
}

function readAttributes(node: Tree.Element) {
  const attrs: Record<string, string> = Object.create(null);
  for (const { name, value } of node.attrs) {
    if (!["class", "id", "style", "hidden", "disabled", "aria-label", "lang", "placeholder",
      "type", "for", "value", "selected", "checked"].includes(name)) throw new Error("Unsupported attribute");
    if (name === "type" && !["button", "text", "checkbox"].includes(value)) throw new Error("Unsupported control");
    attrs[name] = value;
  }
  return attrs;
}

/** Pure data parser running in the worker. No browser parser or resource requests. */
export function compileExercise(source: string, replacement = false) {
  if (!source || source.length > MAX_SOURCE) throw new Error("Invalid source size");
  const fragment = parseFragment(source, {
    onParseError() { throw new Error("Invalid markup"); },
  });
  const ids = new Set<string>();
  const buttons = new Set<string>();
  let program: string | null = null;
  let css = "";
  let count = 0;
  function convert(node: Tree.ChildNode, depth: number): ExerciseNode | null {
    if (++count > 300 || depth > 16) throw new Error("Markup too complex");
    if (node.nodeName === "#text" && "value" in node) return node.value;
    if (node.nodeName === "#comment") return null;
    if (!("tagName" in node) || node.namespaceURI !== "http://www.w3.org/1999/xhtml") {
      throw new Error("Unsupported markup");
    }
    const tag = node.tagName;
    if (tag === "style" || tag === "script") {
      if (depth !== 0 || node.attrs.length) throw new Error("Invalid resource");
      const content = node.childNodes.map(n => "value" in n ? n.value : "").join("");
      if (tag === "style") css += content;
      else {
        if (replacement || program !== null) throw new Error("Unexpected script");
        program = content;
      }
      return null;
    }
    if (!tags.has(tag)) throw new Error("Unsupported element");
    const attrs = readAttributes(node);
    const id = attrs.id || "";
    if (id) {
      if (!/^[a-zA-Z][\w-]{0,47}$/u.test(id) || ids.has(id)) throw new Error("Invalid id");
      ids.add(id);
    }
    if (!id && (fields.has(tag) || tag === "button")) throw new Error("Control requires an id");
    if (tag === "button") buttons.add(id);
    const children = node.childNodes.map(child => convert(child, depth + 1)).filter(child => child !== null);
    return { tag, id, children, attrs, style: {} };
  }
  const nodes = fragment.childNodes.map(node => convert(node, 0)).filter(node => node !== null);
  if (!nodes.some(n => typeof n !== "string" || n.trim())) throw new Error("Empty exercise");

  const rules = readRules(css);
  function paint(node: ExerciseNode) {
    if (typeof node === "string") return;
    const tokens = new Set([node.tag, "#" + node.id, ...(node.attrs.class || "").split(/\s+/u).map(c => "." + c)]);
    for (const rule of rules) {
      if (tokens.has(rule.selector)) Object.assign(node.style, rule.style);
    }
    Object.assign(node.style, declarations(node.attrs.style || ""));
    delete node.attrs.style;
    node.children.forEach(paint);
  }
  nodes.forEach(paint);
  return { nodes, program: program as string | null, ids, buttons };
}
