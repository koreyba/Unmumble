"use client";

import { useTranslate } from "@/app/components/interface-language";
import { use } from "react";
import { isFocusView, type ViewPageProps } from "@/app/components/focus-view";
import { GuestPreview } from "@/app/components/guest-preview";
import { saveReturnTo } from "@/lib/pending-save";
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
    pendingSaveItem, viewer, videos, progress, loading, busy, error, notice,
    canUndo, selectVideo, removeVideo, undoRemove,
  } = useSavedVideos(focus);
  const returnTo = pendingSaveItem ? saveReturnTo(pendingSaveItem) : "/videos";

  return (
    <>
      <SiteNavigation
        active="videos"
        focus={focus}
        account={!viewer ? (
          <GuestSignInLink returnTo={returnTo} />
        ) : (
          <SignedInSiteAccount />
        )}
      />
      <main className="page-shell videos-shell">
        <header className="page-header">
          {!focus && <p className="eyebrow">{t("videos.longForm")}</p>}
          <h1>{t("nav.videos")}</h1>
          {!focus && <p>{t("videos.description")}</p>}
        </header>

        <div className="page-notices">
          {viewer?.videosLocked && <Notice>
            {viewer.subscriptionsVisible ? <a href="/settings#subscription">{t("billing.videosLocked")}</a> : t("billing.unavailable")}
          </Notice>}
          {error && <Notice tone="danger">{t(error)}</Notice>}
          {notice && (
            <Notice
              action={canUndo ? <Button loading={busy} onClick={() => void undoRemove()} size="sm" variant="ghost">{t("library.undo")}</Button> : undefined}
              tone="success"
            >
              {t(notice)}
            </Notice>
          )}
        </div>

        <section aria-labelledby="continue-watching-heading" className="saved-videos-section">
          <div className="section-heading">
            <h2 id="continue-watching-heading">{t("videos.continueWatching")}</h2>
            {!viewer && !loading && <span className="preview-label">{t("preview.label")}</span>}
            {viewer && (focus
              ? videos.length > 0 && <span>{videos.length}</span>
              : <p>{t(videos.length === 1 ? "videos.watchedOne" : "videos.watched", { count: videos.length })}</p>)}
          </div>

          {!viewer && !loading ? (
            <GuestPreview tab="videos" pending={pendingSaveItem} returnTo={returnTo} />
          ) : (
            <SavedVideoGrid
              viewerId={viewer?.id}
              locked={viewer?.videosLocked}
              focus={focus}
              videos={videos}
              progress={progress}
              loading={loading}
              busy={busy}
              onSelect={selectVideo}
              onRemove={removeVideo}
            />
          )}
        </section>
      </main>
    </>
  );
}
