/** A seek or replay has one target. Replacing it cancels the previous deadline. */
export function createCaptionWait(
  expired: (id: string) => void,
  { clock = window, controlledTimeoutMs = 20_000 } = {},
) {
  let targetId = "";
  let timer: number | undefined;

  function clear() {
    clock.clearTimeout(timer);
    timer = undefined;
    targetId = "";
  }

  function start(id: string, { controlled = false } = {}) {
    clear();
    targetId = id;
    timer = clock.setTimeout(() => {
      timer = undefined;
      targetId = "";
      expired(id);
    }, controlled ? controlledTimeoutMs : 500);
  }

  return { start, clear, get targetId() { return targetId; } };
}
