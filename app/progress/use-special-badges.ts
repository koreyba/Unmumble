import { useCallback, useEffect, useRef, useState } from "react";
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
    const count = same.length - same.findIndex(grant => grant.grantId === award.grantId);
    return count === award.count ? award : { ...award, count };
  });
  return { ...current, grants: next.grants, pending };
}

// The parent is keyed by account. Only a completed Progress visit can claim badges.
// A goal or league change leaves the collection and any open sheet alone.
export function useSpecialBadges(accountId: string | undefined, visit: number) {
  const [data, setData] = useState<Collection>();
  const [paused, setPaused] = useState(false);
  const [failed, setFailed] = useState(false);
  const request = useRef<(verified?: boolean) => void>(undefined);
  const refresh = useCallback(() => request.current?.(), []);

  useEffect(() => {
    if (!accountId || accountId.startsWith("demo:")) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number;
    let loading = false;
    let waitingForSession = false;
    let revisit = false;

    async function load() {
      if (!accountId || waitingForSession || document.visibilityState !== "visible") return;
      loading = true;
      try {
        const next = await claim(accountId, signal);
        if (signal.aborted) return;
        const now = Date.now();
        setData(current => reconcile(current, next, now));
        setFailed(false);
        if (!waitingForSession && !revisit) setPaused(false);
      } catch {
        // A temporary outage must not discard an active lease or close the sheet.
        // Auth failures return undefined from claim and clear the collection above.
        if (!signal.aborted) setFailed(true);
      } finally {
        loading = false;
        if (revisit && !signal.aborted) {
          revisit = false;
          void load();
        }
      }
    }

    // One claim can reserve the whole queue. Never cancel it just to start
    // another on focus, re-connection, or a concurrent return from the background.
    function schedule(verified = false) {
      if (verified) waitingForSession = false;
      if (waitingForSession || document.visibilityState !== "visible") return;
      if (loading) {
        // A grant or account switch can postdate the in-flight snapshot.
        // Coalesce all such signals into one follow-up read.
        revisit = true;
        return;
      }
      window.clearTimeout(timer);
      if (verified) void load();
      else timer = window.setTimeout(load, 100);
    }
    function pause() {
      window.clearTimeout(timer);
      waitingForSession = true;
      setPaused(true);
    }
    function restore(event: PageTransitionEvent) {
      if (event.persisted) refresh();
    }
    request.current = schedule;
    document.addEventListener("visibilitychange", pause);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    window.addEventListener("pageshow", restore);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      request.current = undefined;
      document.removeEventListener("visibilitychange", pause);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
      window.removeEventListener("pageshow", restore);
    };
  }, [accountId, refresh]);

  useEffect(() => { request.current?.(true); }, [accountId, visit]);

  return { data, failed: failed && !data, paused, reload: refresh };
}
