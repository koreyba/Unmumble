import { DICTATION_PREFIX, SPOKEN_PREFIX } from "../dictation/draft.ts";

export type ChatMessage = { content: string; clientMessageId: string };

// Keep contractions and compounds intact. Include non-English letters, marks
// and digits in a token so a partial English substring cannot score.
const TOKEN = /[\p{L}\p{M}\p{N}_]+(?:['-][\p{L}\p{M}\p{N}_]+)*/gu;
const ENGLISH_WORD = /^[a-z]+(?:['-][a-z]+)*$/;
const LINK_OR_EMAIL = /@|:\/\/|www\.|[\p{L}\d-]\.[a-z]{2,}\b/iu;

function normalize(text: string) {
  return text.normalize("NFC").toLowerCase().replace(/[‘’ʼ]/gu, "'").replace(/[‐‑]/gu, "-");
}

type Branch = { next?: Map<string, Branch>; term?: string };

// Shared prefixes let us check all saved expressions in one pass per message.
function vocabulary(cards: { text: string }[]) {
  const root: Branch = {};
  for (const card of cards) {
    const words = normalize(card.text.trim()).split(/\s+/u);
    if (!words.every(word => ENGLISH_WORD.test(word))) continue;
    let node = root;
    for (const word of words) {
      node.next ??= new Map();
      let child = node.next.get(word);
      if (!child) {
        child = {};
        node.next.set(word, child);
      }
      node = child;
    }
    node.term = words.join(" ");
  }
  return root;
}

function* matches(root: Branch, content: string) {
  const text = normalize(content).replace(/\S+/gu, part => LINK_OR_EMAIL.test(part) ? "." : part);
  let active: Branch[] = [];
  let end = 0;
  for (const { 0: word, index } of text.matchAll(TOKEN)) {
    // Punctuation, links and sentence breaks cannot bridge two parts of a phrase.
    if (!/^\s+$/u.test(text.slice(end, index))) active = [];
    active.push(root);
    const next: Branch[] = [];
    for (const node of active) {
      const child = node.next?.get(word);
      if (child?.term) yield child.term;
      if (child?.next) next.push(child);
    }
    active = next;
    end = index + word.length;
  }
}

export function matchVocabulary(cards: { text: string }[]) {
  const saved = vocabulary(cards);
  return (content: string) => matches(saved, content);
}

export function chatPractice(cards: { text: string }[], messages: ChatMessage[]) {
  const match = matchVocabulary(cards);
  const used = new Set<string>();
  const withVoice = new Set<string>();
  for (const { content, clientMessageId } of messages) {
    // Voice can be mixed with typing. The marker applies to the whole message.
    const voice = clientMessageId.startsWith(SPOKEN_PREFIX) || clientMessageId.startsWith(DICTATION_PREFIX);
    for (const term of match(content)) {
      used.add(term);
      if (voice) withVoice.add(term);
    }
  }
  return { words: used.size, withVoice: withVoice.size };
}
