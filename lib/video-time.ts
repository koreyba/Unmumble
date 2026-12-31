/** A missing restore anchor is different from a measured start at zero seconds. */
export function parseVideoTime(value: unknown) {
  if (value === null || value === undefined
      || (typeof value === "string" && !value.trim())) return null;
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds >= 0 && seconds <= 604_800 ? seconds : null;
}
