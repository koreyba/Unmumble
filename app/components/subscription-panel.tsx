"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslate } from "./interface-language";
import { ArrowUpRightIcon, Button, ButtonLink, IconButton, Notice, SettingsIcon } from "./ui";
import { metrics, type Metric, type Plan } from "@/lib/subscriptions/plans";
import type { Subscription } from "@/lib/subscriptions/access";

type Access = Omit<Subscription, "mock">;
export const planName = (plan: Plan) => plan[0].toUpperCase() + plan.slice(1);
export const localTime = (time: number) => new Date(time).toLocaleString(undefined, {
  dateStyle: "medium", timeStyle: "short",
});

export function LockedFeature({ visible, message }: Readonly<{
  visible?: boolean; message: "billing.studyLocked" | "billing.chatLocked";
}>) {
  const t = useTranslate();
  return visible ? <a href="/settings#subscription">{t(message)}</a> : t("billing.unavailable");
}

const statusLabel = { grace: "billing.grace", canceling: "billing.end", active: "billing.renew", revoked: "billing.expired" };

export function AccessStatus({ data, compact }: Readonly<{ data: Access; compact?: boolean }>) {
  const t = useTranslate();
  const { gift } = data;
  const paid = data.paid.filter(source => source.active || data.defaultPlan !== "pro");
  return <div className="access-status">
    {data.defaultPlan === "pro" && <p>{planName(data.defaultPlan)} · {t("billing.source.default")}</p>}
    {data.mode !== "enforce" && <p>{t("billing.preview")}</p>}
    {gift && <p>{t("billing.gift")} · {planName(gift.plan)} · {gift.until === null
      ? t("billing.forever") : t("billing.end", { date: localTime(gift.until) })}</p>}
    {paid.map(source => <p key={source.sourceKey}>
      {(!compact || gift || paid.length > 1 || !source.active || source.plan !== data.plan) && <>{planName(source.plan)} · </>}{!source.active ? t("billing.expired")
        : t(statusLabel[source.status],
          { date: localTime(source.until) })}
      {source.nextPlan && source.active && <> · {t("billing.next")} {planName(source.nextPlan)}</>}
    </p>)}
  </div>;
}

export function Usage({ data, onEdit }: Readonly<{ data: Access; onEdit?: (key: Metric) => void }>) {
  const t = useTranslate();
  return <div className="access-usage">
    {metrics.map(key => {
      const row = data.usage[key];
      if (!onEdit && !row.limit && !row.used && row.override === null) return null;
      const id = "metric-" + key;
      return <div className="access-usage__row" key={key}>
        <div className="subscription-meter">
          <div><span id={id}>{t("billing." + key)}</span><strong>{row.used.toLocaleString()} / {row.limit.toLocaleString()}</strong></div>
          {row.limit > 0 && <progress aria-labelledby={id} value={Math.min(row.used, row.limit)} max={row.limit} />}
          <small>{row.override !== null && <>{t("billing.custom")} · </>}{t("billing.resetAt", { date: localTime(row.resetAt) })}</small>
        </div>
        {onEdit && <IconButton label={t("billing.action") + " · " + t("billing." + key)}
          onClick={() => onEdit(key)}><SettingsIcon /></IconButton>}
      </div>;
    })}
  </div>;
}

export function useSubscription() {
  const [data, setData] = useState<Subscription | null>();
  const [failed, setFailed] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const update = useCallback((value: Subscription | null) => {
    pending.current?.abort();
    setFailed(false);
    setData(value);
  }, []);
  const refresh = useCallback(async () => {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    try {
      const response = await fetch("/api/subscription", { cache: "no-store", signal: controller.signal });
      if (response.status === 404 && !controller.signal.aborted) return update(null);
      if (!response.ok) throw new Error("Could not load subscription");
      const value = await response.json() as Subscription;
      if (!controller.signal.aborted) update(value);
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    }
  }, [update]);

  useEffect(() => {
    const initial = window.setTimeout(refresh, 0);
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", refresh);
    return () => {
      window.clearTimeout(initial);
      pending.current?.abort();
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pageshow", refresh);
    };
  }, [refresh]);
  return { data, failed, refresh, update };
}

// The URL fragment is resolved before the asynchronous plan request completes.
function revealSubscription(section: HTMLElement | null) {
  if (section && window.location.hash === "#subscription" && window.scrollY === 0) {
    section.scrollIntoView({ block: "start" });
  }
}

export function SubscriptionPanel({ nested = false }: Readonly<{ nested?: boolean }>) {
  const t = useTranslate();
  const { data, failed, refresh } = useSubscription();
  const Heading = nested ? "h3" : "h2";
  if (failed) return (
    <div id="subscription" ref={revealSubscription}>
      <Notice tone="warning" action={<Button onClick={refresh}>{t("repeat.retry")}</Button>}>{t("billing.error")}</Notice>
    </div>
  );
  if (!data) return null;
  const native = (globalThis as { Capacitor?: { isNativePlatform(): boolean } }).Capacitor?.isNativePlatform();
  return <section className="settings-line settings-subscription" id="subscription" ref={revealSubscription}>
    <div><Heading>{t("billing.title")}</Heading><p>{planName(data.plan)}</p></div>
    <div className="access-stack">
      <AccessStatus data={data} compact />
      {!native && <ButtonLink native variant="primary" href="/plans">{t("billing.compare")} <ArrowUpRightIcon /></ButtonLink>}
      <Usage data={data} />
    </div>
  </section>;
}
