import { useCallback, useEffect, useState } from "react";
import { SPECIAL_BADGE_LEASE_MS, isSpecialBadgeId, specialBadgeIds, type SpecialCollection } from "@/lib/progress/special-badges";

const endpoint = "/api/progress/badges";
const headers = { "Content-Type": "application/json" };

type Collection = SpecialCollection & { expires: number };

async function claim(accountId: string, signal: AbortSignal): Promise<Collection | undefined> {
  const expires = Date.now() + SPECIAL_BADGE_LEASE_MS;
  const response = await fetch(endpoint, {
    method: "POST", headers, signal, cache: "no-store",
    body: JSON.stringify({
      action: "claim", accountId, supported: specialBadgeIds,
    }),
  });
  // An older server may still be serving an updated mobile client.
  if ([401, 403, 404, 405, 409].includes(response.status)) return;
  if (!response.ok) throw new Error("Badge collection unavailable");
  const { grants, pending, leaseId } = await response.json() as SpecialCollection;
  if (!Array.isArray(grants) || !Array.isArray(pending)) return;
  return {
    expires, leaseId,
    grants: grants.filter(grant => isSpecialBadgeId(grant.badgeId)).sort((a, b) => b.awardedAt.localeCompare(a.awardedAt)),
    pending: pending.filter(grant => isSpecialBadgeId(grant.badgeId)),
  };
}

export async function acknowledge(accountId: string, leaseId: string, grantId: string) {
  // A lost response is safe to retry. An unconfirmed reveal remains eligible for redelivery.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch(endpoint, {
        method: "POST", headers, keepalive: true,
        body: JSON.stringify({ action: "ack", accountId, leaseId, grantId }),
      });
      if (response.status < 500) return response.status;
    } catch { /* Offline. */ }
  }
}

function reconcile(current: Collection | undefined, next: Collection | undefined, now: number) {
  // A quick return from the background refreshes ownership, but our own lease
  // still reserves the active reveals. Never retain a withdrawn award.
  if (!next || next.pending.length || !current?.pending.length || current.expires <= now) return next;
  if (!current.pending.every(award => next.grants.some(grant => grant.grantId === award.grantId))) return next;
  // A correction to an earlier grant can lower the count of an active award.
  const pending = current.pending.map(award => {
    const same = next.grants.filter(grant => grant.badgeId === award.badgeId);
    return { ...award, count: same.length - same.findIndex(grant => grant.grantId === award.grantId) };
  });
  return { ...current, grants: next.grants, pending };
}

// The parent is keyed by account. Only a completed Progress visit can claim badges.
// A goal or league change leaves the collection and any open sheet alone.
export function useSpecialBadges(accountId: string | undefined, visit: number) {
  const [data, setData] = useState<Collection>();
  const [paused, setPaused] = useState(false);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const reload = useCallback(() => setRetry(value => value + 1), []);
  useEffect(() => {
    if (!accountId || accountId.startsWith("demo:") || document.visibilityState !== "visible") return;
    const controller = new AbortController();
    const { signal } = controller;
    // Wait for the next verified session and collection before resuming the queue.
    function pause() {
      controller.abort();
      setPaused(true);
    }
    document.addEventListener("visibilitychange", pause);
    void claim(accountId, signal).then(next => {
      if (signal.aborted) return;
      const now = Date.now();
      setData(current => reconcile(current, next, now));
      setFailed(false);
      setPaused(false);
    }).catch(() => {
      if (signal.aborted) return;
      setData(undefined);
      setFailed(true);
    });
    return () => {
      controller.abort();
      document.removeEventListener("visibilitychange", pause);
    };
  }, [accountId, visit, retry]);

  return { data, failed, paused, reload };
}
