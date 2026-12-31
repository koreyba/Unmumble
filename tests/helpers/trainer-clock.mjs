/** Drive browser timers independently of the provider's playback position. */
export function trainerClock(window) {
  let now = 0;
  let sequence = 0;
  const timers = new Map();
  window.setTimeout = (run, delay, ...args) => {
    const id = ++sequence;
    timers.set(id, { at: now + Math.max(0, Number(delay) || 0), run: () => run(...args) });
    return id;
  };
  window.clearTimeout = id => timers.delete(id);
  const started = Date.now();
  window.Date.now = () => started + now;
  return milliseconds => {
    const end = now + milliseconds;
    for (;;) {
      const first = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
      if (!first || first[1].at > end) break;
      const [id, timer] = first;
      timers.delete(id);
      now = timer.at;
      timer.run();
    }
    now = end;
  };
}
