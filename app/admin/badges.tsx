"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useTranslate } from "@/app/components/interface-language";
import { BottomSheet, Button, Field, Notice, SelectInput, Spinner, TextInput } from "@/app/components/ui";
import { SpecialBadgeArt } from "@/app/progress/special-art";
import { specialBadgeIds, specialBadges, type SpecialBadgeId } from "@/lib/progress/special-badges";
import type { OwnerBadgeCommand, OwnerGrant } from "@/lib/progress/special-store";
import type { Profile } from "@/lib/subscriptions/directory";
import { AdminConflict, requestAdmin } from "./request";

type Change = { action: "grant" } | { action: "revoke" | "reissue"; grant: OwnerGrant };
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
      <div>
        <strong>{t("special." + badge)}</strong>
        {change.action !== "grant" && <p className="access-note">{stamp(change.grant.awardedAt)} · {change.grant.reason ?? t("special.admin.automatic")}</p>}
        <p>{t("special.admin.result", { count: count + (revoke ? -1 : 1) })}</p>
      </div>
      <Field label={t("special.admin.reason")} htmlFor="award-reason">
        <TextInput id="award-reason" name="reason" required maxLength={240} pattern=".*\S.*" readOnly={busy || retry} />
      </Field>
      {retry && <Notice tone="danger">{t("special.admin.retry")}</Notice>}
      <div className="ui-sheet__actions">
        <Button onClick={cancel} disabled={busy}>{t("chat.cancel")}</Button>
        <Button loading={busy} type="submit" variant={revoke ? "danger" : "primary"}>
          {t(retry ? "repeat.retry" : "billing.apply")}
        </Button>
      </div>
    </form>
  </BottomSheet>;
}

export function AccountBadges({ profile, initialBadge, refreshAccount }: Readonly<{
  profile: Profile; initialBadge?: SpecialBadgeId; refreshAccount: () => void;
}>) {
  const t = useTranslate();
  const [badge, setBadge] = useState<SpecialBadgeId>(initialBadge ?? "betaTester");
  const [grants, setGrants] = useState<OwnerGrant[]>();
  const [change, setChange] = useState<Change>();
  const [failed, setFailed] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (change) return;
    const controller = new AbortController();
    const target = { id: profile.id, createdAt: profile.createdAt };
    requestAdmin<{ grants: OwnerGrant[] }>("badges", { action: "detail", target }, controller.signal)
      .then(data => {
        if (controller.signal.aborted) return;
        setGrants(data.grants);
        setFailed(false);
      })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [profile, change, attempt]);

  const counts = new Map<SpecialBadgeId, number>();
  for (const grant of grants ?? []) {
    if (!grant.revokedAt) counts.set(grant.badgeId, (counts.get(grant.badgeId) ?? 0) + 1);
  }
  const count = counts.get(badge) ?? 0;
  const history = grants?.filter(grant => grant.badgeId === badge) ?? [];
  const canGrant = specialBadges[badge].counted || !history.length;
  function close(outcome: Outcome) {
    setChange(undefined);
    if (outcome !== "cancel") setGrants(undefined);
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
      {!failed && grants && <>
        <div className="access-actions member-award">
          <span className="member-badge"><SpecialBadgeArt id={badge} /></span>
          <SelectInput value={badge} aria-label={t("special.admin.badge")}
            onChange={event => setBadge(event.target.value as SpecialBadgeId)}>
            {specialBadgeIds.map(id => <option value={id} key={id}>
              {t("special." + id)}{counts.has(id) && (specialBadges[id].counted ? " ×" + counts.get(id) : " ✓")}
            </option>)}
          </SelectInput>
          <Button size="sm" variant="primary" disabled={!canGrant} onClick={() => setChange({ action: "grant" })}>
            {t(count && canGrant ? "special.admin.again" : "special.admin.grant")}
          </Button>
        </div>
        {!!history.length && <ol className="access-stack">
          {history.map(grant => <li className="access-actions member-award" key={grant.grantId}>
            <div>
              <strong>{stamp(grant.awardedAt)}</strong>
              <p className="access-note">{grant.source === "automatic" ? t("special.admin.automatic")
                : [grant.actor, grant.reason].join(" · ")}</p>
              {grant.revokedAt && <p className="access-note">
                {[t("special.admin.revoked"), stamp(grant.revokedAt), grant.revokedBy, grant.revokeReason].join(" · ")}
              </p>}
            </div>
            {grant.revokedAt ? !grant.replaced &&
              <Button size="sm" onClick={() => setChange({ action: "reissue", grant })}>{t("special.admin.reissue")}</Button>
              : <Button size="sm" quietDanger onClick={() => setChange({ action: "revoke", grant })}>{t("special.admin.revoke")}</Button>}
          </li>)}
        </ol>}
      </>}
    </div>
    {change && <AwardSheet profile={profile} badge={badge} count={count} change={change} close={close} />}
  </section>;
}
