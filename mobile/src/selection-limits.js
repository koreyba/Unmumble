// The built-in /api/translate route measures UTF-16 code units after whitespace cleanup.
const TRANSLATION_LIMIT = 500;
const PHRASE_LIMIT = 240;
const MEANING_LIMIT = 1000;

export function vocabularyLimitMessage(term, translation) {
  if (term.length > PHRASE_LIMIT) return `To save a phrase, select up to ${PHRASE_LIMIT} characters.`;
  if (translation.trim().replace(/\s+/g, " ").length > MEANING_LIMIT) {
    return `To save, shorten the translation to ${MEANING_LIMIT} characters.`;
  }
  return null;
}

// Yield on demand so closing a lookup stops a large selection between requests.
export function* pageTextChunks(text) {
  let offset = 0;
  while (text.length - offset > TRANSLATION_LIMIT) {
    const window = text.slice(offset, offset + TRANSLATION_LIMIT + 1);
    const sentenceEnd = Math.max(
      window.lastIndexOf(". "), window.lastIndexOf("? "), window.lastIndexOf("! "),
    );
    let size = sentenceEnd >= 0 ? sentenceEnd + 1 : window.lastIndexOf(" ");
    if (size <= 0) {
      size = TRANSLATION_LIMIT;
      if (/[\uD800-\uDBFF]/.test(window.charAt(size - 1))) size -= 1;
    }
    yield window.slice(0, size);
    offset += size;
    if (text[offset] === " ") offset += 1;
  }
  if (offset < text.length) yield text.slice(offset);
}
