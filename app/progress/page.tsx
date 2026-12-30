"use client";

import { useEffect, useRef } from "react";
import { GuestSignInLink } from "@/app/components/default-account-widget";
import { useTranslate } from "@/app/components/interface-language";
import { SignedInSiteAccount } from "@/app/components/signed-in-site-account";
import { SiteNavigation } from "@/app/components/site-navigation";
import { Button, ButtonLink, Notice, Skeleton } from "@/app/components/ui";
import { signInHref } from "@/lib/client-session";
import { Achievements, DailyGoal, Experience, Streak } from "./rewards";
import { ChatChallenge, Leaderboard, ReviewStats } from "./stats";
import { useProgress } from "./use-progress";
import { Spark } from "./art";
import "./progress.css";
import "./motion.css";

export default function ProgressPage() {
  const t = useTranslate();
  const { snapshot, saving, save, error, refresh } = useProgress();
  const warning = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error) warning.current?.scrollIntoView({ block: "nearest" });
  }, [error]);
  const retry = (
    <div className="progress-error" ref={warning}>
      <Notice tone="danger" action={<Button disabled={saving} onClick={refresh}>{t("repeat.retry")}</Button>}>
        {t(error === "load" ? "progress.loadError" : "progress.saveError")}
      </Notice>
    </div>
  );
  return (
    <>
      <SiteNavigation active="progress" focus account={snapshot
        ? <SignedInSiteAccount progressActive />
        : snapshot === null ? <GuestSignInLink returnTo="/progress" /> : null} />
      <main className="page-shell progress-page">
        <div className="progress-heading">
          <h1>{t("progress.title")}</h1>
          {snapshot && <Experience total={snapshot.personal.xp} newStars={snapshot.newStars} />}
        </div>
        {snapshot === null ? (
          <section className="progress-guest">
            <Spark />
            <p>{t("progress.description")}</p>
            <ButtonLink native variant="primary" href={signInHref("/progress")}>{t("auth.google")}</ButtonLink>
          </section>
        ) : !snapshot ? error === "load" ? retry : <Skeleton style={{ width: "100%", height: 224 }} /> : (
          <div className="progress-grid" key={snapshot.accountId}>
            <DailyGoal feedback={snapshot.feedback} personal={snapshot.personal} saving={saving} onChange={snapshot.readOnly ? undefined : goal => save({ goal })} />
            {error === "goal" && retry}
            <Streak personal={snapshot.personal} newVisit={snapshot.feedback?.newVisit} />
            <Achievements personal={snapshot.personal} newStars={snapshot.newStars} />
            {snapshot.personal.practice > 0 && <ReviewStats personal={snapshot.personal} />}
            {snapshot.personal.badges.some(b => b.id === "saved" && b.count > 0) && (
              <ChatChallenge chat={snapshot.personal.chat} messages={snapshot.personal.messages} />
            )}
            {!snapshot.readOnly && (
              <Leaderboard league={snapshot.league} ready={snapshot.personal.ready} saving={saving} onChange={joined => save({ joined })}>
                {error === "league" && retry}
              </Leaderboard>
            )}
          </div>
        )}
      </main>
    </>
  );
}
