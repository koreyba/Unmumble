/** Resolve regional tags to a shipped catalog. Only a registered code can become a path. */
export function matchCatalog(tag: string, codes: readonly string[]) {
  const lower = tag.trim().replaceAll("_", "-").toLowerCase();
  const base = lower.split("-")[0];
  return codes.find(code => code.toLowerCase() === lower)
    ?? codes.find(code => code === base)
    ?? codes.find(code => code.split("-")[0] === base);
}
