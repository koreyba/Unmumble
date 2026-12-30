"use client";

import { useState } from "react";
import { GuestSignInLink } from "@/app/components/default-account-widget";
import { useTranslate } from "@/app/components/interface-language";
import { SignedInSiteAccount } from "@/app/components/signed-in-site-account";
import { SiteNavigation } from "@/app/components/site-navigation";
import { Button, ButtonLink, InfoPopover, Notice, Skeleton } from "@/app/components/ui";
import { signInHref } from "@/lib/client-session";
import { STAR_BONUS, WEEK_BONUS } from "@/lib/progress/model";
import { Achievements, DailyGoal, Streak } from "./rewards";
import { ChatChallenge, Leaderboard, ReviewStats } from "./stats";
import { useProgress } from "./use-progress";
import { Spark } from "./art";
import "./progress.css";

function Experience({ total }: { total: number }) {
  const t = useTranslate();
  const [open, setOpen] = useState(false);
  return (
    <div className="progress-xp">
      <Spark />
      <strong>{total}</strong> {t("progress.total")}
      <InfoPopover label={t("progress.total")} title={t("progress.total")}
        open={open} onOpenChange={setOpen} align="end">
        {t("progress.xpHelp", { star: STAR_BONUS, bonus: WEEK_BONUS })}
      </InfoPopover>
    </div>
  );
}

export default function ProgressPage() {
  const t = useTranslate();
  const { snapshot, saving, save, error, refresh } = useProgress();
  const retry = (
    <Notice tone="danger" action={<Button onClick={refresh}>{t("repeat.retry")}</Button>}>
      {t(error === "load" ? "progress.loadError" : "progress.saveError")}
    </Notice>
  );
  return (
    <>
      <SiteNavigation active="progress" focus account={snapshot
        ? <SignedInSiteAccount progressActive />
        : snapshot === null ? <GuestSignInLink returnTo="/progress" /> : null} />
      <main className="page-shell progress-page">
        <div className="progress-heading">
          <h1>{t("progress.title")}</h1>
          {snapshot && <Experience total={snapshot.personal.xp} />}
        </div>
        {snapshot === null ? (
          <section className="progress-guest">
            <Spark />
            <p>{t("progress.description")}</p>
            <ButtonLink native variant="primary" href={signInHref("/progress")}>{t("auth.google")}</ButtonLink>
          </section>
        ) : !snapshot ? error === "load" ? retry : <Skeleton style={{ width: "100%", height: 224 }} /> : (
          <div className="progress-grid">
            <DailyGoal personal={snapshot.personal} saving={saving} onChange={snapshot.readOnly ? undefined : goal => save({ goal })} />
            <Streak personal={snapshot.personal} />
            {error === "goal" && retry}
            <Achievements personal={snapshot.personal} />
            {snapshot.personal.practice > 0 && <ReviewStats personal={snapshot.personal} />}
            {snapshot.personal.badges.some(b => b.id === "saved" && b.count > 0) && (
              <ChatChallenge chat={snapshot.personal.chat} messages={snapshot.personal.messages} />
            )}
            {!snapshot.readOnly && (
              <Leaderboard league={snapshot.league} saving={saving} onChange={joined => save({ joined })}>
                {error === "league" && retry}
              </Leaderboard>
            )}
          </div>
        )}
      </main>
    </>
  );
}
