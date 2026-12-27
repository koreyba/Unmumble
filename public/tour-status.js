// Shared by the React workspace and the standalone video player.
/** @typedef {"practice" | "trainer"} Tour */

/** @param {Tour} tour @param {string} accountId */
export async function needsTour(tour, accountId) {
  try {
    const response = await fetch(`/api/settings/${tour}-tour`, { cache: "no-store", signal: AbortSignal.timeout(5000) });
    if (!response.ok) return false;
    const data = await response.json();
    return data.accountId === accountId && data.status === "pending";
  } catch {
    // A settings outage should never prevent access to the page.
    return false;
  }
}

/** @param {Tour} tour @param {string} accountId @param {"skipped" | "completed"} status */
export async function saveResult(tour, accountId, status) {
  try {
    const response = await fetch(`/api/settings/${tour}-tour`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountId, status }),
      keepalive: true,
      signal: AbortSignal.timeout(5000),
    });
    return response.ok;
  } catch {
    return false;
  }
}
