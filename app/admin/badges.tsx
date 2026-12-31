"use client";

import { useEffect, useState, type FormEvent, type MouseEvent } from "react";
import { useTranslate } from "@/app/components/interface-language";
import { BottomSheet, Button, Field, Notice, PlusIcon, Spinner, TextInput } from "@/app/components/ui";
import { BadgeSheet, BadgeTile } from "@/app/progress/special-gallery";
import { SpecialBadgeArt } from "@/app/progress/special-art";
import { specialBadgeIds, specialBadges, type SpecialBadgeId } from "@/lib/progress/special-badges";
import type { OwnerBadgeCommand, OwnerGrant } from "@/lib/progress/special-store";
import type { Profile } from "@/lib/subscriptions/directory";
import { AdminConflict, requestAdmin } from "./request";

type Change = { action: "grant" } | { action: "revoke" | "reissue"; grant: OwnerGrant };
type Panel = "picker" | { badge: SpecialBadgeId; change?: Change };
type Outcome = "cancel" | "refresh" | "conflict";

function stamp(iso: string) {
  return new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" });
}

function AwardSheet({ change, profile, badge, count, close }: Readonly<{
  change: Change; profile: Profile; badge: SpecialBadgeId; count: number;
  close: (outcome: Outcome) => void;
}>) {
  const t = useTranslate();
  const [operationId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(false);
  const revoke = change.action === "revoke";
  const label = change.action === "grant" && count > 0 ? "again" : change.action;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = new FormData(event.currentTarget).get("reason");
    const reason = typeof input === "string" ? input.trim() : "";
    if (!reason || busy) return;
    const command: OwnerBadgeCommand = {
      operationId, reason, target: { id: profile.id, createdAt: profile.createdAt },
      ...(change.action === "grant" ? { action: "grant", badgeId: badge }
        : { action: change.action, grantId: change.grant.grantId }),
    };
    setBusy(true);
    try {
      await requestAdmin("badges", command);
      close("refresh");
    } catch (error) {
      if (error instanceof AdminConflict) return close("conflict");
      // A lost response may have followed a commit. Retry only the original command.
      setRetry(true);
      setBusy(false);
    }
  }

  function cancel() {
    if (!busy) close(retry ? "refresh" : "cancel");
  }
  return <BottomSheet open onClose={cancel} title={t("special.admin." + label)}
    subtitle={[profile.email || profile.name, profile.id].filter(Boolean).join(" · ")}>
    <form className="access-stack" onSubmit={submit}>
      <div className="access-actions member-award">
        <span className="member-badge"><SpecialBadgeArt id={badge} /></span>
        <div>
          <strong>{t("special." + badge)}</strong>
          <p className="access-note">{t("special.hint." + badge)}</p>
          {change.action !== "grant" && <p className="access-note">{stamp(change.grant.awardedAt)} · {change.grant.reason ?? t("special.admin.automatic")}</p>}
          <p>{t("special.admin.result", { count: count + (revoke ? -1 : 1) })}</p>
        </div>
      </div>
      <Field label={t("special.admin.reason")} htmlFor="award-reason">
        <TextInput id="award-reason" name="reason" required maxLength={240} pattern=".*\S.*" readOnly={busy || retry}
          defaultValue={change.action === "grant" ? t("special.admin.manual") : ""} />
      </Field>
      {retry && <Notice tone="danger">{t("special.admin.retry")}</Notice>}
      <div className="ui-sheet__actions member-award-actions">
        <Button onClick={cancel} disabled={busy}>{t("chat.cancel")}</Button>
        <Button loading={busy} type="submit" variant={revoke ? "danger" : "primary"}>
          {t(retry ? "repeat.retry" : "billing.apply")}
        </Button>
      </div>
    </form>
  </BottomSheet>;
}

function AwardHistory({ history, change }: Readonly<{
  history: OwnerGrant[]; change: (command: Change) => void;
}>) {
  const t = useTranslate();
  return <ol className="access-stack member-award-history">
    {history.map(grant => <li className="access-actions member-award" key={grant.grantId}>
      <div>
        <strong>{stamp(grant.awardedAt)}</strong>
        <p>{grant.reason ?? t("special.admin.automatic")}</p>
        {grant.source === "owner" && <small className="access-note">{grant.actor}</small>}
        {grant.revokedAt && <>
          <p>{t("special.admin.revoked")} · {stamp(grant.revokedAt)} · {grant.revokeReason}</p>
          <small className="access-note">{grant.revokedBy}</small>
        </>}
      </div>
      {!grant.revokedAt && <Button size="sm" quietDanger onClick={() => change({ action: "revoke", grant })}>
        {t("special.admin.revoke")}
      </Button>}
      {grant.revokedAt && !grant.replaced && <Button size="sm" onClick={() => change({ action: "reissue", grant })}>
        {t("special.admin.reissue")}
      </Button>}
    </li>)}
  </ol>;
}

export function BadgeOptions({ counts, current, pick }: Readonly<{
  counts?: ReadonlyMap<SpecialBadgeId, number>; current?: SpecialBadgeId; pick: (id: SpecialBadgeId) => void;
}>) {
  return <div className="special-gallery member-picker">
    {specialBadgeIds.map(id => (
      <BadgeTile picker key={id} id={id} count={counts?.get(id) ?? 0}
        current={current === id || undefined} onClick={() => pick(id)} />
    ))}
  </div>;
}

function BadgeControls({ profile, grants, initialBadge, panel, show, close, updating }: Readonly<{
  profile: Profile; grants: OwnerGrant[]; initialBadge?: SpecialBadgeId;
  panel?: Panel; show: (panel: Panel) => void; close: (outcome: Outcome) => void; updating: boolean;
}>) {
  const t = useTranslate();
  const counts = new Map<SpecialBadgeId, number>();
  for (const grant of grants) {
    if (!grant.revokedAt) counts.set(grant.badgeId, (counts.get(grant.badgeId) ?? 0) + 1);
  }
  // Pin the directory filter without hiding the rest of the learner's collection.
  const owned = [...counts];
  owned.sort(([a], [b]) => Number(b === initialBadge) - Number(a === initialBadge));

  function open(event: MouseEvent<HTMLButtonElement>, next: Panel) {
    event.currentTarget.focus({ preventScroll: true });
    show(next);
  }

  function pick(badge: SpecialBadgeId) {
    const revoked = !counts.has(badge) && grants.some(grant => grant.badgeId === badge);
    show(revoked ? { badge } : { badge, change: { action: "grant" } });
  }
  const cancel = () => close("cancel");
  const selected = panel === "picker" ? undefined : panel;
  return <>
    <Button size="sm" variant="primary" disabled={updating} onClick={event => open(event, "picker")}>
      <PlusIcon size={16} />{t("special.admin.add")}
    </Button>
    {owned.length > 0 && <div className="special-gallery member-collection" aria-busy={updating}>
      {owned.map(([id, count]) => (
        <BadgeTile key={id} id={id} count={count} disabled={updating} onClick={event => open(event, { badge: id })} />
      ))}
    </div>}
    {panel === "picker" && <BadgeSheet title={t("special.admin.add")} close={cancel}>
      <BadgeOptions counts={counts} pick={pick} />
    </BadgeSheet>}
    {selected && !selected.change && <BadgeSheet title={t("special." + selected.badge)} close={cancel}>
      <div className="access-stack">
        <div className="access-actions member-award">
          <span className="member-badge"><SpecialBadgeArt id={selected.badge} /></span>
          <div className="access-note">{t("special.hint." + selected.badge)}</div>
          {specialBadges[selected.badge].counted && <Button size="sm"
            onClick={() => show({ badge: selected.badge, change: { action: "grant" } })}>
            {t("special.admin.again")}
          </Button>}
        </div>
        <AwardHistory history={grants.filter(grant => grant.badgeId === selected.badge)}
          change={change => show({ badge: selected.badge, change })} />
      </div>
    </BadgeSheet>}
    {selected?.change && <AwardSheet profile={profile} badge={selected.badge} count={counts.get(selected.badge) ?? 0}
      change={selected.change} close={close} />}
  </>;
}

export function AccountBadges({ profile, initialBadge, refreshAccount }: Readonly<{
  profile: Profile; initialBadge?: SpecialBadgeId; refreshAccount: () => void;
}>) {
  const t = useTranslate();
  const [grants, setGrants] = useState<OwnerGrant[]>();
  const [panel, setPanel] = useState<Panel>();
  const [updating, setUpdating] = useState(false);
  const [failed, setFailed] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (panel) return;
    const controller = new AbortController();
    const target = { id: profile.id, createdAt: profile.createdAt };
    requestAdmin<{ grants: OwnerGrant[] }>("badges", { action: "detail", target }, controller.signal)
      .then(data => {
        if (controller.signal.aborted) return;
        setGrants(data.grants);
        setUpdating(false);
        setFailed(false);
      })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [profile, panel, attempt]);

  function close(outcome: Outcome) {
    setPanel(undefined);
    setUpdating(outcome !== "cancel");
    setConflict(outcome === "conflict");
    if (outcome === "conflict") refreshAccount();
  }

  return <section className="member-section" aria-labelledby="award-heading">
    <h2 id="award-heading">{t("special.title")}</h2>
    <div className="access-stack">
      {conflict && <Notice tone="danger">{t("special.admin.conflict")}</Notice>}
      {failed && <Notice tone="danger" action={<Button onClick={() => setAttempt(attempt + 1)}>{t("repeat.retry")}</Button>}>
        {t("special.admin.error")}
      </Notice>}
      {!failed && !grants && <Spinner />}
      {!failed && grants && <BadgeControls profile={profile} initialBadge={initialBadge} grants={grants}
        panel={panel} show={setPanel} close={close} updating={updating} />}
    </div>
  </section>;
}
