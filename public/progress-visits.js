// Shared by the app and the standalone trainer. The server confirms the day
// and deduplicates visits across devices. The local date only saves requests.
let session;

/** @param {string} accountId */
export function visitStorageKey(accountId) {
  return "unmumble.visit.v1:" + encodeURIComponent(accountId);
}

async function recordVisit(current) {
  const { accountId } = current;
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const today = new Date().toLocaleDateString("sv-SE", { timeZone });
  if (current.date === today) return;
  const key = visitStorageKey(accountId);
  try {
    if (localStorage.getItem(key) === today) {
      current.date = today;
      return;
    }
  } catch { /* Storage is optional. */ }

  const response = await fetch("/api/progress/visit", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ accountId, timeZone }),
    signal: AbortSignal.timeout(8000),
    keepalive: true,
  });
  if (!response.ok) return;
  const { date } = await response.json();
  if (session !== current || date !== today) return;
  current.date = date;
  try { localStorage.setItem(key, date); } catch { /* Keep the in-memory marker. */ }
}

function visitWhenVisible() {
  const current = session;
  if (!current || current.pending || document.visibilityState !== "visible") return;
  current.pending = recordVisit(current)
    .catch(() => { /* Retry on the next visit. */ })
    .finally(() => { current.pending = undefined; });
}

/** @param {string | null} accountId */
export function trackProgressVisits(accountId) {
  if (typeof document === "undefined") return;
  if (session?.accountId !== accountId) {
    document.removeEventListener("visibilitychange", visitWhenVisible);
    session = undefined;
    if (!accountId || accountId.startsWith("demo:")) return;
    session = { accountId };
    document.addEventListener("visibilitychange", visitWhenVisible);
  }
  visitWhenVisible();
}

// Only Progress waits before reading today's totals. The native bridge may
// continue an in-flight request after the page stops waiting.
export async function waitForProgressVisit() {
  if (!session?.pending) return;
  let timer;
  const deadline = new Promise(resolve => { timer = setTimeout(resolve, 2000); });
  await Promise.race([session.pending, deadline]);
  clearTimeout(timer);
}
