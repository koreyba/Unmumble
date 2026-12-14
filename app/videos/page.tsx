"use client";

import { use } from "react";
import { viewHref, type ViewPageProps } from "@/app/components/focus-view";
import { GuestSignInLink } from "@/app/components/default-account-widget";
import { SignedInSiteAccount } from "@/app/components/signed-in-site-account";
import { SiteNavigation } from "@/app/components/site-navigation";
import { SavedVideoGrid } from "@/app/components/saved-video-grid";
import { useSavedVideos } from "@/app/components/use-saved-videos";
import { Button, Notice } from "@/app/components/ui";

export default function VideosPage({ searchParams }: ViewPageProps) {
  const focus = use(searchParams).view === "focus";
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
          <GuestSignInLink returnTo={viewHref("/videos", focus)} />
        ) : (
          <SignedInSiteAccount user={viewer} focus={focus} />
        )}
      />
      <main className="page-shell videos-shell">
        <header className="page-header">
          {!focus && <p className="eyebrow">Long-form listening</p>}
          <h1>Videos</h1>
          {!focus && <p>Continue a YouGlish video with the trainer&apos;s captions and learning controls. Signed-in resume syncs with your account.</p>}
        </header>

        <div className="page-notices">
          {!focus && mode === "guest" && <Notice>Guest mode: viewing history and resume position stay only in this browser.</Notice>}
          {error && <Notice tone="danger">{error}</Notice>}
          {notice && (
            <Notice
              action={canUndo ? <Button loading={busy} onClick={() => void undoRemove()} size="sm" variant="ghost">Undo</Button> : undefined}
              tone="success"
            >
              {notice}
            </Notice>
          )}
        </div>

        <section aria-labelledby="continue-watching-heading" className="saved-videos-section">
          <div className="section-heading">
            <h2 id="continue-watching-heading">Continue watching</h2>
            {focus
              ? videos.length > 0 && <span>{videos.length}</span>
              : <p>{videos.length} watched {videos.length === 1 ? "video" : "videos"}</p>}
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
          <p className="video-history-note">Watch history is saved in this browser.</p>
        )}
      </main>
    </>
  );
}
