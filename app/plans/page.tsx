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
const prices = { free: 0, chrome: 2, core: 8, pro: 13 };
const icons = { chrome: ChromeIcon, core: GlobeIcon, pro: SparkleIcon };

function PlanPicker({ data, update, refresh }: Readonly<{
  data: Subscription; update: (data: Subscription) => void; refresh: () => void;
}>) {
  const t = useTranslate();
  const canChoose = data.mock && data.defaultPlan !== "pro";
  const [selected, setSelected] = useState<Plan | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const source = data.paid.find(row => row.provider === "mock");
  const current = source?.active ? source : null;
  const scheduled = current?.status === "canceling" ? "free" : current?.nextPlan;
  const blocked = current?.status === "grace" || data.paid.some(row => row.active && row.provider !== "mock");

  function actionTitle(plan: Plan) {
    if (plan === "free") return t("billing.stop");
    const key = plan === current?.plan ? "billing.keep" : "billing.choose";
    return t(key, { plan: planName(plan) });
  }

  function disabledLabel(plan: Plan) {
    if (plan === scheduled) return t("billing.next");
    if (current?.plan === plan) return scheduled && !blocked ? null : t("billing.current");
    if (!current && data.plan === plan) return t("billing.current");
    if (!current && includesPlan(data.plan, plan)) return t("billing.included");
    return null;
  }

  function choice(plan: Plan) {
    if (!canChoose) return null;
    const label = disabledLabel(plan);
    const resume = current?.plan === plan && !label;
    const disabled = Boolean(label) || blocked || (current?.status === "canceling" && !resume);
    const variant = plan === "core" || resume ? "primary" : "secondary";
    return <Button block={plan !== "free"} variant={disabled ? "soft" : variant}
      disabled={disabled} onClick={() => setSelected(plan)}>{label ?? actionTitle(plan)}</Button>;
  }

  async function confirm() {
    setBusy(true);
    try {
      const response = await fetch("/api/subscription/plan", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan: selected, revision: (source?.revision ?? 0) + 1 }),
      });
      if (!response.ok) throw new Error("Could not change subscription");
      update(await response.json() as Subscription);
    } catch {
      setError(true);
      refresh();
    } finally {
      setBusy(false);
      setSelected(null);
      window.scrollTo({ top: 0 });
    }
  }

  function heading(plan: Plan) {
    return <>{planName(plan)}{!canChoose && plan === data.plan && <span className="access-note">{t("billing.current")}</span>}</>;
  }
  const features = {
    chrome: [t("billing.chrome")],
    core: [t("billing.everything", { plan: planName("chrome") }), t("billing.study"), t("billing.agent")],
    pro: [t("billing.everything", { plan: planName("core") }), t("billing.pro")],
  };
  function timing(plan: Plan) {
    if (!current) return t("billing.immediate");
    const date = localTime(current.until);
    if (plan === current.plan) return t("billing.renew", { date });
    if (!includesPlan(plan, current.plan)) return t("billing.effective", { plan: planName(current.plan), date });
    return t("billing.immediate");
  }
  return <>
    <header className="page-header plans-header">
      <h1>{t(canChoose ? "billing.pick" : "billing.compare")}</h1>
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
    {selected && <BottomSheet open onClose={() => !busy && setSelected(null)}
      title={actionTitle(selected)}>
      <div className="access-stack">
        {selected !== "free" && <p className="plan-price"><strong>{`$${prices[selected]}`}</strong> {t("billing.month")}</p>}
        <p>{timing(selected)}</p>
        {data.gift && <AccessStatus data={data} />}
        <p className="access-note">{t("billing.noCharge")}</p>
        <div className="ui-sheet__actions">
          <Button disabled={busy} onClick={() => setSelected(null)}>{t("chat.cancel")}</Button>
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
      {(failed || data === null) && <Notice tone="warning" action={<Button onClick={refresh}>{t("repeat.retry")}</Button>}>{t("billing.error")}</Notice>}
      {!failed && data === undefined && <Spinner />}
      {!failed && data && <PlanPicker key={JSON.stringify([data.plan, data.defaultPlan, data.paid, data.gift])} data={data} update={update} refresh={refresh} />}
    </main>
  </>;
}
