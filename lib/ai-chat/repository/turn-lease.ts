// Crash recovery is independent from provider inactivity timeouts. Keep this
// lease generous relative to bounded output so ordinary active streams are not fenced.
export const AI_CHAT_PENDING_LEASE_MS = 5 * 60_000;

export function pendingTurnIsStale(leaseExpiresAt: string, referenceTime: string) {
  const expires = Date.parse(leaseExpiresAt);
  const reference = Date.parse(referenceTime);
  return Number.isFinite(expires)
    && Number.isFinite(reference)
    && expires <= reference;
}

export function attemptLeaseExpiresAt(timestamp: string) {
  const started = Date.parse(timestamp);
  return Number.isFinite(started)
    ? new Date(started + AI_CHAT_PENDING_LEASE_MS).toISOString()
    : timestamp;
}
