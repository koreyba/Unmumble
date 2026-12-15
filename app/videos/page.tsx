"use client";

import { useTranslate } from "@/app/components/interface-language";
import { use } from "react";
import { isFocusView, type ViewPageProps } from "@/app/components/focus-view";
import { GuestSignInLink } from "@/app/components/default-account-widget";
import { SignedInSiteAccount } from "@/app/components/signed-in-site-account";
import { SiteNavigation } from "@/app/components/site-navigation";
import { SavedVideoGrid } from "@/app/components/saved-video-grid";
import { useSavedVideos } from "@/app/components/use-saved-videos";
import { Button, Notice } from "@/app/components/ui";

export default function VideosPage({ searchParams }: ViewPageProps) {
  const t = useTranslate();
  const focus = isFocusView(use(searchParams).view);
  const {
    mode, viewer, videos, progress, loading, busy, error, notice,
    canUndo, selectVideo, removeVideo, undoRemove,
  } = useSavedVideos(focus);

  return (
    <>
      <SiteNavigation
        active="videos"
        focus={focus}
        account={mode === "guest" || !viewer ? (
          <GuestSignInLink returnTo="/videos" />
        ) : (
          <SignedInSiteAccount />
        )}
      />
      <main className="page-shell videos-shell">
        <header className="page-header">
          {!focus && <p className="eyebrow">{t("Long-form listening")}</p>}
          <h1>{t("Videos")}</h1>
          {!focus && <p>{t("Continue a YouGlish video with the trainer's captions and learning controls. Signed-in resume syncs with your account.")}</p>}
        </header>

        <div className="page-notices">
          {!focus && mode === "guest" && <Notice>{t("Guest mode: viewing history and resume position stay only in this browser.")}</Notice>}
          {error && <Notice tone="danger">{t(error)}</Notice>}
          {notice && (
            <Notice
              action={canUndo ? <Button loading={busy} onClick={() => void undoRemove()} size="sm" variant="ghost">{t("Undo")}</Button> : undefined}
              tone="success"
            >
              {t(notice)}
            </Notice>
          )}
        </div>

        <section aria-labelledby="continue-watching-heading" className="saved-videos-section">
          <div className="section-heading">
            <h2 id="continue-watching-heading">{t("Continue watching")}</h2>
            {focus
              ? videos.length > 0 && <span>{videos.length}</span>
              : <p>{videos.length} {t("watched")} {videos.length === 1 ? "video" : "videos"}</p>}
          </div>

          <SavedVideoGrid
            focus={focus}
            videos={videos}
            progress={progress}
            loading={loading}
            busy={busy}
            onSelect={selectVideo}
            onRemove={removeVideo}
          />
        </section>
        {focus && !loading && videos.length > 0 && mode === "guest" && (
          <p className="video-history-note">{t("Watch history is saved in this browser.")}</p>
        )}
      </main>
    </>
  );
}
