"use client";

import { useState } from "react";
import { useTranslate } from "@/app/components/interface-language";
import { SiteNavigation } from "@/app/components/site-navigation";
import { SignedInSiteAccount } from "@/app/components/signed-in-site-account";
import { SparkleIcon } from "@/app/components/ai-chat-icons";
import { BottomSheet, Button, CheckIcon, ChevronRightIcon, ChromeIcon, GlobeIcon, Notice, Spinner } from "@/app/components/ui";
import { AccessStatus, localTime, planName, useSubscription } from "@/app/components/subscription-panel";
import { allowances, includesPlan, paidPlans, type Plan } from "@/lib/subscriptions/plans";
import type { Subscription } from "@/lib/subscriptions/access";

// Illustrative monthly USD prices for the local preview. Never sent to a payment provider.
const prices = { free: 0, chrome: 1, core: 5, pro: 10 };
const icons = { chrome: ChromeIcon, core: GlobeIcon, pro: SparkleIcon };

function PlanPicker({ data, update, refresh }: {
  data: Subscription; update: (data: Subscription) => void; refresh: () => void;
}) {
  const t = useTranslate();
  const [selected, select] = useState<Plan | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const source = data.paid.find(row => row.provider === "mock");
  const current = source?.active ? source : null;
  const scheduled = current?.status === "canceling" ? "free" : current?.nextPlan;
  const blocked = current?.status === "grace" || data.paid.some(row => row.active && row.provider !== "mock");

  function choice(plan: Plan) {
    if (!data.mock) return null;
    const resume = current?.plan === plan && scheduled && !blocked;
    const covered = !current && includesPlan(data.plan, plan);
    const same = current?.plan === plan || (!current && data.plan === plan);
    const disabled = !resume && (same || blocked || covered || plan === scheduled || current?.status === "canceling");
    const label = resume ? t("billing.keep", { plan: planName(plan) }) : same ? t("billing.current")
      : plan === scheduled ? t("billing.next") : covered ? t("billing.included")
      : plan === "free" ? t("billing.stop") : t("billing.choose", { plan: planName(plan) });
    return <Button block={plan !== "free"} variant={disabled ? "soft" : plan === "core" || resume ? "primary" : "secondary"}
      disabled={disabled} onClick={() => select(plan)}>{label}</Button>;
  }

  async function confirm() {
    setBusy(true);
    try {
      const response = await fetch("/api/subscription/plan", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan: selected, revision: (source?.revision ?? 0) + 1 }),
      });
      if (!response.ok) throw new Error();
      update(await response.json() as Subscription);
    } catch {
      setError(true);
      refresh();
    } finally {
      setBusy(false);
      select(null);
      window.scrollTo({ top: 0 });
    }
  }

  function heading(plan: Plan) {
    return <>{planName(plan)}{!data.mock && plan === data.plan && <span className="access-note">{t("billing.current")}</span>}</>;
  }
  const features = {
    chrome: [t("billing.chrome")],
    core: [t("billing.everything", { plan: planName("chrome") }), t("billing.study"), t("billing.agent")],
    pro: [t("billing.everything", { plan: planName("core") }), t("billing.pro")],
  };
  const returning = selected && selected === current?.plan;
  const deferred = selected && current && !includesPlan(selected, current.plan);
  return <>
    <header className="page-header plans-header">
      <h1>{t(data.mock ? "billing.pick" : "billing.compare")}</h1>
      <p>{t("billing.base")}</p>
      <div aria-live="polite"><AccessStatus data={data} /></div>
    </header>
    {error && <Notice tone="danger">{t("billing.changeError")}</Notice>}
    <div className="plans-grid">
      {paidPlans.map(plan => {
        const Icon = icons[plan];
        const limits = allowances[plan];
        const benefits = [...features[plan],
          t("billing.charactersMonth", { count: limits.characters.toLocaleString() }),
          t("billing.examplesDay", { count: limits.youglish }),
          ...(limits.turns ? [t("billing.repliesMonth", { count: limits.turns })] : [])];
        return <article key={plan} className="plan-option" data-plan={plan}>
          <h2><span className="plan-symbol"><Icon /></span>{heading(plan)}</h2>
          <p className="plan-price"><strong>{`$${prices[plan]}`}</strong> {t("billing.month")}</p>
          {choice(plan)}
          <ul>{benefits.map(benefit => <li key={benefit}><CheckIcon />{benefit}</li>)}</ul>
        </article>;
      })}
    </div>
    <section className="plan-base">
      <div><h2>{heading("free")}</h2><p>{t("billing.free")} · {t("billing.examplesDay", { count: allowances.free.youglish })}</p></div>
      {choice("free")}
    </section>
    {selected && <BottomSheet open onClose={() => !busy && select(null)}
      title={selected === "free" ? t("billing.stop") : returning ? t("billing.keep", { plan: planName(selected) })
        : t("billing.choose", { plan: planName(selected) })}>
      <div className="access-stack">
        {selected !== "free" && <p className="plan-price"><strong>{`$${prices[selected]}`}</strong> {t("billing.month")}</p>}
        <p>{deferred ? t("billing.effective", { plan: planName(current.plan), date: localTime(current.until) })
          : returning ? t("billing.renew", { date: localTime(current.until) }) : t("billing.immediate")}</p>
        {data.gift && <AccessStatus data={data} />}
        <p className="access-note">{t("billing.noCharge")}</p>
        <div className="ui-sheet__actions">
          <Button disabled={busy} onClick={() => select(null)}>{t("chat.cancel")}</Button>
          <Button variant="primary" loading={busy} onClick={confirm}>{t("billing.apply")}</Button>
        </div>
      </div>
    </BottomSheet>}
  </>;
}

export default function PlansPage() {
  const t = useTranslate();
  const { data, failed, refresh, update } = useSubscription();
  return <>
    <SiteNavigation active="settings" focus account={<SignedInSiteAccount />} />
    <main className="page-shell plans-page">
      <a className="access-link access-back" href="/settings#subscription"><ChevronRightIcon />{t("nav.settings")}</a>
      {failed || data === null
        ? <Notice tone="warning" action={<Button onClick={refresh}>{t("repeat.retry")}</Button>}>{t("billing.error")}</Notice>
        : data ? <PlanPicker key={JSON.stringify([data.plan, data.paid, data.gift])} data={data} update={update} refresh={refresh} />
        : <Spinner />}
    </main>
  </>;
}
