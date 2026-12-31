const email = " WHERE instr(lower(email), lower(?)) > 0 OR ";
const maxPatternBytes = 50;

// SQLite lower() only folds ASCII. Match single-code-point case pairs in
// international names and escape the GLOB operators in the search term.
function literal(char: string) {
  if (char === "*" || char === "?" || char === "[") return "[" + char + "]";
  const lower = char.toLowerCase(), upper = char.toUpperCase();
  if (upper === "Σ") return "[σςΣ]";
  return lower !== upper && [...lower].length === 1 && [...upper].length === 1
    ? "[" + lower + upper + "]" : char;
}

export function directoryFilter(search: string) {
  if (!search) return { where: "", parameters: [] };
  if (/^[ -~]+$/.test(search)) {
    return { where: email + "instr(lower(display_name), lower(?)) > 0", parameters: [search, search] };
  }
  const parts = Array.from(search, literal);
  const pattern = "*" + parts.join("") + "*";
  if (new TextEncoder().encode(pattern).length <= maxPatternBytes) {
    return { where: email + "display_name GLOB ?", parameters: [search, pattern] };
  }

  // D1 limits GLOB patterns in bytes. Check both ends cheaply (each is at
  // most 42 bytes), then compare contiguous characters only on candidates.
  const prefix = "*" + parts.slice(0, 4).join("") + "*";
  const suffix = "*" + parts.slice(-4).join("") + "*";
  return {
    where: email + `(display_name GLOB ? AND display_name GLOB ? AND EXISTS (
      WITH RECURSIVE starts(pos, last) AS (
        SELECT 1, length(display_name) - ? + 1
        UNION ALL SELECT pos + 1, last FROM starts WHERE pos < last
      )
      SELECT 1 FROM starts WHERE pos <= last AND NOT EXISTS (
        SELECT 1 FROM json_each(?) part
        WHERE substr(display_name, pos + part.key, 1) NOT GLOB part.value
      )
    ))`,
    parameters: [search, prefix, suffix, parts.length, JSON.stringify(parts)],
  };
}
