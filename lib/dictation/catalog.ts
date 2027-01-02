import type { LearningLanguage } from "../learning-language.ts";

// Languages reported by tinyasr_lang, including script and dialect variants.
// The pinned revision also fixes the model format understood by the WASM runtime.
export const revision = "c2e03f26442ab2e4b9e14c3919a85eede2f86d84";
export const assetPath = "/tinyasr/v10/assets/";
export type SpeechMode = "auto" | "native";
export type SpeechFile = { name: string; sha: string; size: number };
type Pack = SpeechFile & { languages: string[] };

const packs: Pack[] = [
  { name: "am", languages: ["am"], size: 36730123, sha: "51a75b6df8bdc1b1d220015c5a9849499dfe63b8e1c59b7e9d4fa5777f6bb827" },
  { name: "ar", languages: ["ar", "ar-EG", "ar-Levantine", "ar-Gulf", "ar-IQ", "ar-MA", "ar-DZ", "ar-TN", "ar-LY", "ar-SD", "ar-YE", "ar-MR"], size: 31288207, sha: "5fe1ead077de58c3ad899b9ca8f25bf64797872ca8f8a380d41a8ed927e8cbb4" },
  { name: "be", languages: ["be"], size: 36771925, sha: "550c75a2e67f7d9a8f9a294a30d174ea3d4e6823035ce7905581f034c406f744" },
  { name: "bg-sr-hr-bs-sl-mk", languages: ["bg", "sr", "sr_latn", "hr", "bs", "sl", "mk"], size: 36792926, sha: "633afa5ce0d5f8395bf340c40d74135e8c688e9039d7a29b2f3793ceb1fe55a9" },
  { name: "bn", languages: ["bn"], size: 35834382, sha: "acf676cdf33b97072f83224a5af7af105f1a4d86d7e448b6a4afc5d387cba791" },
  { name: "el", languages: ["el"], size: 35845004, sha: "d3f8672c1908d2bcc34c92ee33b32ea89deea0c0e94559b923d5b4a7f3cc2361" },
  { name: "en-es-it-pt", languages: ["en", "es", "it", "pt"], size: 32201841, sha: "7f2dcfcf16abd076769291aff538afa48ae08697c1ec69b90c7b9896f28b2e20" },
  { name: "en-fa", languages: ["en", "fa"], size: 30111631, sha: "026ec5da9f9eede7619f2c18e1fe2766a389dd6368f998572d2edc7cb9e36411" },
  { name: "en-km", languages: ["en", "km"], size: 30127841, sha: "3c967ecf85208ef859f8610084df306b844f01a82f072aeda1413f960774d590" },
  { name: "en-ru-uk", languages: ["en", "ru", "uk"], size: 33400935, sha: "5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53" },
  { name: "fa", languages: ["fa"], size: 35815700, sha: "aaec798b1752cac92070a21f76ade1eb5773d118990345006f92891978a81514" },
  { name: "fr-de", languages: ["fr", "de"], size: 32274593, sha: "bad824503ae2250abab9004e36e863746e540209e01200a2294314e185a6b226" },
  { name: "gu-bn-pa-si-or-as", languages: ["gu", "bn", "pa", "si", "or", "as"], size: 38290793, sha: "5199fb8981ed019731d7baa1b078043607814b9c10ee76f0ef741a4583d9c83d" },
  { name: "he", languages: ["he"], size: 37799563, sha: "dcda824d137c690816796803af6dfccaab82beb3a1d9387e446803b12aa2d365" },
  { name: "hi-mr-ur", languages: ["hi", "hi-Deva", "mr", "mr-Deva", "ur"], size: 31845599, sha: "5f537351717b1770462a9d5b5c073e02a8f861b7610afcf517f7b7127cff3840" },
  { name: "hu-fi-et", languages: ["hu", "fi", "et"], size: 37774766, sha: "1a9748a89206e1dd0d34111d36e9c26e6ce81118da9258287601adcaaebca353" },
  { name: "id-ms", languages: ["id", "ms"], size: 31307751, sha: "6182c427226c7ac59e92690fb86cde8414eba8ecb41af1d048bfb19d0e552756" },
  { name: "ja", languages: ["ja", "ja-Hira", "ja-Kana"], size: 38764152, sha: "a45ae9ceefd835f445129186d305162ee40a2c7603b2c8bd762e4a51cbb303d7" },
  { name: "ka-hy", languages: ["ka", "hy"], size: 36813389, sha: "28977ea8f4dae34968e1bc8f717dc8c34773fdbad97e5991c4fa369e22e5d73b" },
  { name: "kk-ky", languages: ["kk", "ky"], size: 37766871, sha: "8cebf29c2f128fbbeed46a93681f47303dc80d0418a723671ba56fe2c2da1f06" },
  { name: "ko", languages: ["ko"], size: 37771646, sha: "90628502ceb88b0d06f7d47a0d01f2a2c5be7ff5df940050c8a58837396a24f0" },
  { name: "ku", languages: ["ku-Kurmanji", "ku-Sorani"], size: 36787172, sha: "9036cad19914bbdef6e57e75632c397bfea8a38fa2c247ac07098deb73e4b04a" },
  { name: "lt-lv", languages: ["lt", "lv"], size: 36807639, sha: "908d833e27a77289c20ff114b9567e45836d33eb7b79af037df649906b7d6991" },
  { name: "mn", languages: ["mn"], size: 36715471, sha: "4ad0c074a4996f2e7de27a96504b5967fb53dc218b1c701c7c7b34d87f50f295" },
  { name: "my", languages: ["my"], size: 35838550, sha: "d0deec7b8c745e5f66424c3b98e745d300b0c5f881372a040216dfcbdffda7ce" },
  { name: "nl-sv-no-da-is-af", languages: ["nl", "sv", "no-Bokmål", "no-Nynorsk", "da", "is", "af"], size: 38278216, sha: "f3953e13b986071c11fc333ae6d9ca973fc0a67e9364fb5203e4ac7082e8d234" },
  { name: "pl-cs-sk", languages: ["pl", "cs", "sk"], size: 31813790, sha: "571550b959e5214de3d8426db75cf108eda63bb532795200c32f0838fbb91849" },
  { name: "ro-sq", languages: ["ro", "sq"], size: 36809390, sha: "3ded1e7a2330cf38ebabbf1521d90f91ab6f3c32fbf01be009910fc190546d91" },
  { name: "ta-te-kn-ml", languages: ["ta", "te", "kn", "ml"], size: 38749394, sha: "650a602c38c3472f0edc7aed79419fa059dc1b8887dc2e49e2333503add04853" },
  { name: "tg", languages: ["tg"], size: 36742404, sha: "33eaf337b15c98673606e8865be06aa5847c329aed16fd623ac80cdf46592785" },
  { name: "th-lo", languages: ["th", "lo"], size: 36804890, sha: "eb8454822468b5d6b84846cd51ad92b1714278d435cefb818f8b43de68916e5c" },
  { name: "tk", languages: ["tk"], size: 36778359, sha: "17c8a03f92f6a80f3d20536fea81b685b8fe801f7b2226c767cf0f27fb27c967" },
  { name: "tr-az", languages: ["tr", "az"], size: 31313514, sha: "84120b4649fa4d0d44888ef149d03cac9e4cdfd895d3dd17739f07cc63c85f67" },
  { name: "tt-ba", languages: ["tt", "ba"], size: 37754690, sha: "ef115fb5378a2dfed47504c39383fb64a57561fdc417044e1732a2959b7feb7c" },
  { name: "uz", languages: ["en", "uz-Latn", "uz-Latin-Russian", "uz-Cyrl"], size: 34192850, sha: "525696fb30a35ca5adb5615faec55553f451b9c2aa5401b33fa15bec2ae833b6" },
  { name: "vi", languages: ["vi"], size: 36794081, sha: "3181dd5e2382c447fb09e204b90dd43f5cf93d44dab32ee20bb2b162cee139bb" },
  { name: "yue", languages: ["yue"], size: 39728127, sha: "8e7cce5aed5c546930259bb7f0eb5073b72194c2a403775b5b30e00c32fec29e" },
  { name: "zh", languages: ["zh-Hans", "zh-Hant"], size: 37248441, sha: "5c381dab6ed388ac485c957835e3fe0d67edaebf00c98163b0666dabab478eea" },
];
const wasm = { name: "tinyasr.wasm", size: 885977, sha: "feaf674f85b66ff80243397f3c10f103d5eef92ffae277490601ea45af2eb0e7" };
const vad = { name: "vad.bin", size: 1936861, sha: "4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13" };
const lid = { name: "lid.bin", size: 3878012, sha: "3c5a84e8ef21c8245f07a9fe1f3ea2c0bf1366b2a2db7ecc26668d491ecf8e79" };

export const files: SpeechFile[] = [wasm, vad, lid, ...packs];
export function upstream(file: SpeechFile) {
  const path = file === wasm ? "web/tinyasr.wasm" : file === vad ? "models/silero_vad.onnx.gz"
    : file === lid ? "models/tinylid.bin.gz" : "models/" + file.name + ".tzf.gz";
  return "https://raw.githubusercontent.com/dkaraush/tinyasr/" + revision + "/" + path;
}

const codes = new Map<string, string>();
for (const pack of packs) {
  for (const language of pack.languages) {
    const key = language.toLowerCase().replace("_", "-");
    codes.set(key, language);
    if (!codes.has(key.split("-")[0])) codes.set(key.split("-")[0], language);
  }
}
const aliases = new Map(Object.entries({
  nb: "no-Bokmål", nn: "no-Nynorsk", ckb: "ku-Sorani", kmr: "ku-Kurmanji",
  "zh-tw": "zh-Hant", "zh-hk": "zh-Hant", "zh-mo": "zh-Hant", "zh-cn": "zh-Hans",
  "zh-hant": "zh-Hant", "sr-latn": "sr_latn", "ar-sy": "ar-Levantine", "ar-lb": "ar-Levantine",
}));

// Resolve locale tags from both DeepL and the browser to the exact decoder code.
export function speechLanguage(tag: string) {
  const key = tag.trim().replaceAll("_", "-").toLowerCase();
  const [base, subtag] = key.split("-", 2);
  const script = subtag?.length === 4 ? base + "-" + subtag : base;
  return aliases.get(key) ?? codes.get(key) ?? aliases.get(script) ?? codes.get(script)
    ?? aliases.get(base) ?? codes.get(base);
}

export const nativeCodes = [...new Set(packs.flatMap(pack => pack.languages.map(code => code.split(/[-_]/)[0])))]
  .filter(code => !["en", "ku", "no", "zh"].includes(code))
  .concat(["kmr", "ckb", "nb", "nn", "zh-Hans", "zh-Hant", "sr-Latn", "uz-Cyrl"]);

export function nativeName(code: string) {
  const locale = code.replace("_", "-");
  try {
    const name = new Intl.DisplayNames([locale], { type: "language" }).of(locale);
    if (name && name !== locale) return name.charAt(0).toLocaleUpperCase(locale) + name.slice(1);
  } catch { /* Model codes can include non-BCP-47 script names. */ }
  return code.toUpperCase();
}

export function speechPlan(tag: string, mode: SpeechMode, target: LearningLanguage = "en") {
  const native = speechLanguage(tag) ?? target;
  // Prefer one shared pack; otherwise fetch only the two selected decoders.
  const pack = packs.find(p => p.languages.includes(native) && p.languages.includes(target))
    ?? packs.find(p => p.languages.includes(native))!;
  const auto = mode === "auto" && native !== target;
  const models = [pack];
  if (auto && !pack.languages.includes(target)) {
    models.push(target === "en" ? packs.find(p => p.name === "en-ru-uk")!
      : packs.find(p => p.languages.includes(target))!);
  }
  return { native, target, mode: auto ? "auto" : "native", models,
    files: [wasm, vad, ...(auto ? [lid] : []), ...models] };
}

// A static speech catalog keeps Native language usable without a DeepL key.
// Keep regional DeepL choices (pt-BR, pt-PT etc.) and their original API codes.
const englishNative = { code: "en-US", name: "English (American)" };
export function nativeOptions(targets: {code: string; name: string}[] = [], study: LearningLanguage = "en") {
  const names = new Intl.DisplayNames(["en"], { type: "language" });
  const result: { code: string; name: string; speechOnly?: boolean }[] = [...targets];
  if (study !== "en" && !targets.some(item => /^en(?:-|$)/i.test(item.code))) result.push(englishNative);
  for (const code of nativeCodes) {
    if (targets.some(item => item.code.toLowerCase() === code.toLowerCase()
      || (code === "pt" && /^pt-/i.test(item.code)))) continue;
    // An empty list can mean a missing key or temporary outage. Only mark
    // speech-only choices when a working translation catalog was returned.
    result.push({ code, name: names.of(code) || nativeName(code), ...(targets.length ? { speechOnly: true } : {}) });
  }
  return result.filter(item => item.code.split("-")[0].toLowerCase() !== study)
    .sort((a, b) => a.name.localeCompare(b.name, "en"));
}

export function browserNative(acceptLanguage: string, study: LearningLanguage = "en") {
  const tags = acceptLanguage.split(",").map(token => {
    const [tag, q = "1"] = token.trim().split(/;\s*q=/i);
    return { tag: tag.toLowerCase(), quality: Number(q) };
  }).filter(item => item.quality > 0).sort((a, b) => b.quality - a.quality);
  for (const { tag } of tags) {
    const decoder = speechLanguage(tag);
    if (decoder === study) continue;
    if (decoder === "en") return englishNative.code;
    const found = nativeCodes.find(code => code.toLowerCase() === tag)
      ?? nativeCodes.find(code => speechLanguage(code) === decoder)
      ?? nativeCodes.find(code => code === tag.split("-")[0]);
    if (found) return found;
  }
  return "ru";
}
