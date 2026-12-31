"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useTranslate } from "@/app/components/interface-language";
import { AccessStatus, localTime, planName, Usage } from "@/app/components/subscription-panel";
import { BottomSheet, Button, Field, Notice, SelectInput, Spinner, TextInput } from "@/app/components/ui";
import type { Subscription } from "@/lib/subscriptions/access";
import type { AiCost, AiCosts } from "@/lib/subscriptions/ai-costs";
import type { DictationUsage } from "@/lib/dictation/usage";
import type { Profile } from "@/lib/subscriptions/directory";
import type { SpecialBadgeId } from "@/lib/progress/special-badges";
import { day, includesPlan, paidPlans, type Metric, type PaidPlan } from "@/lib/subscriptions/plans";
import { AccountBadges } from "./badges";
import { requestAdmin } from "./request";

type Account = Subscription & {
  profile: Profile;
  aiCosts: AiCosts;
  voiceUsage: DictationUsage | null;
  target: { id: string; createdAt: string };
  history: { id: number; actor: string; at: number; action: string; details: string; reason: string }[];
};
type TestEvent = { action: string; plan?: PaidPlan };
type Change = { action: "grant" | "revoke" } | { action: "limit"; metric: Metric } | { action: "simulate"; event: TestEvent };

export function Identity({ profile, heading }: Readonly<{ profile: Profile; heading?: boolean }>) {
  const name = profile.name || profile.email || profile.id;
  const initials = name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join("").toUpperCase();
  return <div className="member-identity">
    <span className="member-avatar" aria-hidden="true">{initials}</span>
    <div>{heading ? <h1>{name}</h1> : <strong>{name}</strong>}
      {name !== profile.email && <small>{profile.email}</small>}
    </div>
  </div>;
}

function testPlans(source: Account["paid"][number] | undefined) {
  if (!source) return paidPlans.map(plan => ({ action: "start", plan }));
  if (source.status !== "active") return [];
  return paidPlans.filter(plan => plan !== source.plan && plan !== source.nextPlan)
    .map(plan => ({ action: includesPlan(plan, source.plan) ? "upgrade" : "downgrade", plan }));
}

function testEvents(account: Account) {
  const source = account.paid.find(row => row.provider === "mock" && row.active);
  const events: TestEvent[] = testPlans(source);
  if (source) {
    if (source.status === "active") events.push({ action: "cancel" }, { action: "fail" });
    if (source.status !== "canceling") events.push({ action: "renew" });
    if (source.status === "canceling" || (source.status === "active" && source.nextPlan)) events.push({ action: "resume" });
    events.push({ action: "expire" }, { action: "refund" });
  }
  return events;
}

function eventLabel(t: ReturnType<typeof useTranslate>, event: TestEvent) {
  return t("billing.test." + event.action) + (event.plan ? " · " + planName(event.plan) : "");
}

function historyLabel(t: ReturnType<typeof useTranslate>, item: Account["history"][number]) {
  const info = JSON.parse(item.details);
  if (item.action === "simulate") return eventLabel(t, info);
  if (item.action === "grant") return [t("billing.gift"), planName(info.plan),
    info.until ? localTime(info.until) : t("billing.forever")].join(" · ");
  if (item.action === "revoke") return t("billing.revoke");
  const limit = info.limit === null ? t("billing.restore") : t("billing.custom") + " · " + info.limit;
  const label = item.action === "reset" ? t("billing.reset") : limit;
  return label + " · " + t("billing." + info.metric);
}

function localDate(value: number) {
  return new Date(value - new Date(value).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function initialTerm(gift: Account["gift"]) {
  if (!gift) return "30";
  return gift.until === null ? "forever" : "custom";
}

function textField(fields: FormData, name: string) {
  const value = fields.get(name);
  return typeof value === "string" ? value.trim() : "";
}

function giftEnd(term: string, fields: FormData, gift: Account["gift"]) {
  if (term === "forever") return null;
  if (term === "custom") return Date.parse(textField(fields, "until"));
  return Math.max(Date.now(), gift?.until ?? 0) + Number(term) * day;
}

function changeTitle(t: ReturnType<typeof useTranslate>, change: Change) {
  if (change.action === "simulate") return eventLabel(t, change.event);
  if (change.action === "limit") return t("billing." + change.metric);
  return t("billing." + change.action);
}

function changeParams(change: Change, account: Account, fields: FormData, term: string, operation: string) {
  switch (change.action) {
    case "grant": {
      const until = giftEnd(term, fields, account.gift);
      if (until !== null && (!Number.isFinite(until) || until <= Date.now())) return null;
      return { action: "grant", until, plan: textField(fields, "plan") };
    }
    case "limit": {
      if (operation === "reset") return { action: "reset", metric: change.metric, period: account.usage[change.metric].resetAt };
      if (operation === "restore") return { ...change, limit: null };
      const value = textField(fields, "limit");
      return value ? { ...change, limit: Number(value) } : null;
    }
    case "simulate": {
      const source = account.paid.find(row => row.provider === "mock");
      return { ...change, event: { ...change.event, revision: (source?.revision ?? 0) + 1 } };
    }
    case "revoke":
      return change;
  }
}

function ChangeSheet({ change, account, close, save }: Readonly<{
  change: Change; account: Account; close: () => void; save: (account: Account) => void;
}>) {
  const t = useTranslate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [operation, setOperation] = useState<string>(change.action);
  const [openedAt] = useState(Date.now);
  const [resetId] = useState(() => crypto.randomUUID());
  const [term, setTerm] = useState<string>(() => initialTerm(account.gift));
  const title = changeTitle(t, change);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const reason = textField(fields, "reason");
    const params = changeParams(change, account, fields, term, operation);
    if (!reason || !params) return setError(true);
    setBusy(true);
    try {
      save(await requestAdmin<Account>("subscriptions", {
        ...params, target: account.target, reason, operationId: operation === "reset" ? resetId : undefined,
      }));
    } catch { setError(true); }
    finally { setBusy(false); }
  }
  return <BottomSheet open onClose={() => !busy && close()} title={title} subtitle={account.profile.email}>
    <form className="access-stack" onSubmit={submit}>
      {change.action === "grant" && <>
        <Field label={t("billing.title")} htmlFor="plan">
          <SelectInput name="plan" id="plan" defaultValue={account.gift?.plan ?? "pro"}>
            {paidPlans.map(plan => <option value={plan} key={plan}>{planName(plan)}</option>)}
          </SelectInput>
        </Field>
        <Field label={t("billing.duration")} htmlFor="duration" hint={t("billing.independent")}>
          <SelectInput id="duration" value={term} onChange={event => setTerm(event.target.value)}>
            {[7, 30, 90].map(days => <option key={days} value={days}>{t("billing.days", { count: days })}</option>)}
            <option value="custom">{t("billing.until")}</option>
            <option value="forever">{t("billing.forever")}</option>
          </SelectInput>
        </Field>
        {term === "custom" && <Field label={t("billing.until")} htmlFor="until">
          <TextInput id="until" name="until" type="datetime-local" required min={localDate(openedAt + 60000)}
            defaultValue={localDate(account.gift?.until ?? openedAt + 30 * day)} />
        </Field>}
      </>}
      {change.action === "limit" && <>
        <Field label={t("billing.action")} htmlFor="operation">
          <SelectInput id="operation" value={operation} onChange={event => { setError(false); setOperation(event.target.value); }}>
            <option value="limit">{t("billing.limit")}</option>
            {account.usage[change.metric].override !== null && <option value="restore">{t("billing.restore")}</option>}
            <option value="reset">{t("billing.reset")}</option>
          </SelectInput>
        </Field>
        {operation === "limit" && <Field label={t("billing.custom")} htmlFor="limit">
          <TextInput type="number" id="limit" name="limit" min={0} max={100000000} required defaultValue={account.usage[change.metric].limit} />
        </Field>}
      </>}
      <Field label={t("billing.reason")} htmlFor="reason">
        <TextInput name="reason" id="reason" required maxLength={240} pattern=".*\S.*"
          defaultValue={change.action === "simulate" ? t("billing.simulate") : ""} />
      </Field>
      {error && <Notice tone="danger">{t(operation === "reset" ? "billing.resetError" : "billing.changeError")}</Notice>}
      <div className="ui-sheet__actions">
        <Button onClick={close} disabled={busy}>{t("chat.cancel")}</Button>
        <Button loading={busy} type="submit" variant={change.action === "revoke" ? "danger" : "primary"}>{t("billing.apply")}</Button>
      </div>
    </form>
  </BottomSheet>;
}

const dollars = new Intl.NumberFormat("en-US", {
  style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 8,
});

export function costAmount(cost: AiCost) {
  if (cost.usd === null) return "—";
  if (cost.usd > 0 && cost.usd < 1e-8) return "<" + dollars.format(1e-8);
  return dollars.format(cost.usd);
}

function AiSpending({ costs }: Readonly<{ costs: AiCosts }>) {
  const t = useTranslate();
  return <section className="member-section member-spending">
    <h2>{t("billing.aiCost")}</h2>
    <div className="access-stack">
      <dl>
        {(["month", "history"] as const).map(period => {
          const cost = costs[period];
          return <div key={period}>
            <dt>{t(period === "month" ? "billing.costMonth" : "billing.costHistory")}</dt>
            <dd>
              <strong>{costAmount(cost)}</strong>
              <small className="access-note">{cost.attempts
                ? t("billing.costCoverage", { reported: cost.reported, attempts: cost.attempts })
                : t("billing.noAttempts")}</small>
            </dd>
          </div>;
        })}
      </dl>
      <p className="access-note">{t("billing.costNote")}</p>
    </div>
  </section>;
}

function audioDuration(seconds: number) {
  const tenths = Math.round(seconds * 10);
  const whole = Math.floor(tenths / 10) % 60;
  const fraction = tenths % 10;
  return Math.floor(tenths / 600) + ":" + String(whole).padStart(2, "0") + (fraction ? "." + fraction : "");
}

function VoiceSpending({ usage }: Readonly<{ usage: DictationUsage | null }>) {
  const t = useTranslate();
  const rows = [
    [t("billing.voiceMessages"), (period) => period.messages.toLocaleString()],
    [t("billing.voiceCharacters"), (period) => period.characters.toLocaleString()],
    [t("billing.voiceClips"), (period) => period.clips.toLocaleString()],
    [t("billing.voiceDuration"), (period) => audioDuration(period.seconds)],
    [t("billing.voiceCost"), (period) => dollars.format(period.estimatedUsd)],
  ] satisfies [string, (period: DictationUsage["month"]) => string][];
  return <section className="member-section">
    <h2 id="voice-heading">{t("billing.voiceInput")}</h2>
    {!usage ? <p className="access-note">{t("billing.voiceUnavailable")}</p> :
      <div className="access-stack">
        <table className="member-voice" aria-labelledby="voice-heading">
          <thead><tr>
            <td />
            <th scope="col">{t("billing.costMonth")}</th>
            <th scope="col">{t("billing.voiceHistory")}</th>
          </tr></thead>
          <tbody>{rows.map(([label, format]) => <tr key={label}>
            <th scope="row">{label}</th>
            <td>{format(usage.month)}</td>
            <td>{format(usage.history)}</td>
          </tr>)}</tbody>
        </table>
        <p className="access-note">{t("billing.voiceNote")}</p>
      </div>}
  </section>;
}

export function AccountView({ id, initialBadge }: Readonly<{ id: string; initialBadge?: SpecialBadgeId }>) {
  const t = useTranslate();
  const [account, setAccount] = useState<Account>();
  const [change, setChange] = useState<Change>();
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (change) return;
    const controller = new AbortController();
    const refresh = () => setAttempt(value => value + 1);
    window.addEventListener("focus", refresh);
    requestAdmin<Account>("subscriptions", { action: "detail", id }, controller.signal)
      .then(data => { if (!controller.signal.aborted) { setAccount(data); setFailed(false); } })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => {
      controller.abort();
      window.removeEventListener("focus", refresh);
    };
  }, [id, attempt, change]);
  if (failed) return <Notice tone="danger" action={<Button onClick={() => setAttempt(attempt + 1)}>{t("repeat.retry")}</Button>}>{t("billing.error")}</Notice>;
  if (!account) return <Spinner />;
  return <>
    <header className="page-header member-header">
      <Identity profile={account.profile} heading />
      <span className="access-note">{t("billing.joined")} · {localTime(Date.parse(account.profile.createdAt))}</span>
    </header>
    <section className="member-section">
      <h2>{t("billing.title")}</h2>
      <div className="access-stack">
        <strong className="member-current">{planName(account.plan)}</strong>
        <AccessStatus data={account} compact />
        <div className="access-actions">
          <Button size="sm" variant="primary" onClick={() => setChange({ action: "grant" })}>{t("billing.grant")}</Button>
          {account.gift && <Button size="sm" quietDanger onClick={() => setChange({ action: "revoke" })}>{t("billing.revoke")}</Button>}
        </div>
      </div>
    </section>
    <section className="member-section">
      <h2>{t("billing.usage")}</h2>
      <Usage data={account} onEdit={metric => setChange({ action: "limit", metric })} />
    </section>
    <AccountBadges key={account.target.createdAt} profile={account.profile} initialBadge={initialBadge}
      refreshAccount={() => setAttempt(value => value + 1)} />
    <AiSpending costs={account.aiCosts} />
    <VoiceSpending usage={account.voiceUsage} />
    {account.mock && <details className="member-simulation">
      <summary>{t("billing.simulate")}</summary>
      <div className="access-actions">{testEvents(account).map(event =>
        <Button size="sm" key={event.action + event.plan} onClick={() => setChange({ action: "simulate", event })}>
          {eventLabel(t, event)}
        </Button>)}</div>
    </details>}
    <section className="member-section">
      <h2>{t("repeat.history")}</h2>
      <ol className="access-stack">
        {!account.history.length && <li className="access-note">{t("billing.noHistory")}</li>}
        {account.history.map(item => <li key={item.id}>
          <strong>{historyLabel(t, item)}</strong>
          <p>{item.reason}</p>
          <small className="access-note">{localTime(item.at)} · {item.actor}</small>
        </li>)}
      </ol>
    </section>
    {change && <ChangeSheet account={account} change={change} close={() => setChange(undefined)}
      save={updated => { setAccount(updated); setChange(undefined); }} />}
  </>;
}
