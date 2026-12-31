export function startInitialActivityDeadline(
  abortSignal: AbortSignal | undefined,
  firstChunkMs: number,
  scheduleTimeout = setTimeout,
  clearScheduledTimeout = clearTimeout,
) {
  const initialActivityController = new AbortController();
  const generationAbortSignal = abortSignal
    ? AbortSignal.any([abortSignal, initialActivityController.signal])
    : initialActivityController.signal;
  let initialActivityTimer: ReturnType<typeof setTimeout> | null = generationAbortSignal.aborted
    ? null
    : scheduleTimeout(() => {
        initialActivityController.abort(
          new DOMException("The provider did not start responding in time.", "TimeoutError"),
        );
      }, firstChunkMs);
  const clearInitialActivityTimeout = () => {
    if (initialActivityTimer === null) return;
    clearScheduledTimeout(initialActivityTimer);
    initialActivityTimer = null;
  };
  return { generationAbortSignal, clearInitialActivityTimeout };
}
