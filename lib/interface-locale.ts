// Only the server imports all languages. Each response carries the selected one.
const files = import.meta.glob("../locales/*.json", { eager: true }) as Record<string, { default: Record<string, string> }>;
const catalogs = new Map(Object.entries(files).map(([file, catalog]) => [
  file.slice("../locales/".length, -".json".length), catalog.default,
]));

const codes = [...catalogs.keys()];

function match(tag: string) {
  const lower = tag.toLowerCase();
  const base = lower.split("-")[0];
  return codes.find(code => code.toLowerCase() === lower)
    ?? codes.find(code => code === base)
    ?? codes.find(code => code.split("-")[0] === base);
}

function detect(header: string) {
  const languages = header.split(",").map(entry => {
    const [tag, weight] = entry.trim().split(/\s*;\s*q=/i);
    return { tag, weight: weight == null ? 1 : Number(weight) };
  }).filter(({ weight }) => weight > 0 && weight <= 1).sort((a, b) => b.weight - a.weight);
  for (const { tag } of languages) {
    const code = match(tag);
    if (code) return code;
  }
  return "en";
}

export function interfaceLocale(headers: Pick<Headers, "get">) {
  const saved = headers.get("cookie")?.match(/(?:^|;\s*)unmumble_ui=([^;]+)/)?.[1];
  const lang = saved && catalogs.has(saved) ? saved : detect(headers.get("accept-language") ?? "");
  return { lang, catalog: lang === "en" ? null : catalogs.get(lang) ?? null };
}
