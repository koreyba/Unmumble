export function cleanSingleLine(value: string) {
  return value.normalize("NFKC").trim().replace(/\s+/gu, " ");
}

export function truncateCharacters(value: string, maximum: number) {
  return [...value].slice(0, maximum).join("");
}
