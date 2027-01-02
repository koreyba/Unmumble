import { learningLanguage } from "../learning-context.ts";
import { DICTATION_PREFIX, SPOKEN_PREFIX } from "../dictation/draft.ts";

export type ChatMessage = { content: string; clientMessageId: string };

// Keep contractions and compounds intact. Include non-English letters, marks
// and digits in a token so a partial English substring cannot score.
const TOKEN = /[\p{L}\p{M}\p{N}_]+(?:['-][\p{L}\p{M}\p{N}_]+)*/gu;
const ENGLISH_WORD = /^[a-z]+(?:['-][a-z]+)*$/;
const GERMAN_WORD = /^[a-zäöüß]+(?:['-][a-zäöüß]+)*$/u;
function wordPattern() {
  return learningLanguage() === "de" ? GERMAN_WORD : ENGLISH_WORD;
}
const PRINTABLE_ASCII = /^[\x20-\x7E]*$/u;
const LINK_OR_EMAIL = /@|:\/\/|www\.|[\p{L}\d-]\.[a-z]{2,}\b/iu;

function normalize(text: string) {
  if (PRINTABLE_ASCII.test(text)) return text.toLowerCase();
  return text.normalize("NFC").toLowerCase().replace(/[‘’ʼ]/gu, "'").replace(/[‐‑]/gu, "-");
}

type Branch = { next?: Map<string, Branch>; term?: string };

// Shared prefixes let us check all saved expressions in one pass per message.
function vocabulary(cards: { text: string }[], available?: Set<string>) {
  const pattern = wordPattern();
  const root: Branch = {};
  for (const card of cards) {
    const words = normalize(card.text.trim()).split(/\s+/u);
    if (!words.every(word => available ? available.has(word) : pattern.test(word))) continue;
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

function messageText(content: string) {
  return normalize(content).replace(/\S+/gu, part => LINK_OR_EMAIL.test(part) ? "." : part);
}

function* matches(root: Branch, text: string) {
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
  return (content: string) => matches(saved, messageText(content));
}

// For one new turn, build branches only for terms whose words all appear.
// The same matcher still enforces word order, punctuation and boundaries.
export function matchChatMessage(cards: { text: string }[], content: string) {
  const text = messageText(content);
  const pattern = wordPattern();
  const available = new Set<string>();
  for (const [word] of text.matchAll(TOKEN)) {
    if (pattern.test(word)) available.add(word);
  }
  return matches(available.size ? vocabulary(cards, available) : {}, text);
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
