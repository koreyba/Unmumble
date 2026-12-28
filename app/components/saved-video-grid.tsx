"use client";

import { useTranslate } from "@/app/components/interface-language";
import { useState, type CSSProperties } from "react";
import { BottomSheet, Button, ButtonLink, Card, EmptyState, IconButton, ListSkeleton, MoreIcon, PlayIcon } from "@/app/components/ui";
import type { SavedVideo } from "@/app/components/use-saved-videos";
import type { YouTubeProgressEntry } from "@/lib/youtube-progress";
import { youtubeThumbnailUrl } from "@/lib/youtube-player";

function formatProgress(secondsValue: number) {
  const seconds = Math.max(0, Math.floor(Number(secondsValue) || 0));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainder = seconds % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`
    : `${minutes}:${String(remainder).padStart(2, "0")}`;
}

type VideoGridProps = {
  viewerId?: string;
  locked?: boolean;
  videos: SavedVideo[];
  progress: Record<string, YouTubeProgressEntry>;
  loading: boolean;
  busy: boolean;
  onSelect: (video: SavedVideo) => void;
  onRemove: (video: SavedVideo) => Promise<void>;
  focus?: boolean;
};

function thumbnail(videoId: string, viewerId?: string) {
  // A background image also contacts YouTube. Keep the local play button
  // available when online examples haven't been enabled in the trainer.
  const bridge = (globalThis as { Capacitor?: { isNativePlatform(): boolean } }).Capacitor;
  if (bridge?.isNativePlatform()) {
    try {
      const key = "unmumble.mediaConsent.v1:" + encodeURIComponent(viewerId || "anonymous");
      if (localStorage.getItem(key) !== "allow") return undefined;
    } catch { return undefined; }
  }
  return { backgroundImage: `url(${youtubeThumbnailUrl(videoId)})` };
}

export function SavedVideoGrid({ viewerId, locked, focus, videos, progress, loading, busy, onSelect, onRemove }: Readonly<VideoGridProps>) {
  const t = useTranslate();
  if (loading) return <ListSkeleton label={t("videos.loading")} rows={2} />;
  if (focus) {
    return <WatchHistory viewerId={viewerId} locked={locked} videos={videos} progress={progress} busy={busy} onSelect={onSelect} onRemove={onRemove} />;
  }
  if (videos.length === 0) {
    return (
      <EmptyState
        action={<ButtonLink href="/practice" variant="primary">{t("videos.practice")}</ButtonLink>}
        description={t("videos.howToStart")}
        title={t("videos.empty")}
      />
    );
  }
  return (
    <div className="video-grid">
      {videos.map((video, index) => {
        const savedProgress = progress[video.videoId]?.seconds || 0;
        return (
          <Card as="article" className="video-card ui-rise" interactive key={video.id} style={{ "--ui-index": Math.min(index, 6) } as CSSProperties}>
            <button
              aria-label={t("videos.continueTitle", { title: video.originQuery || t("videos.untitled") })}
              className="video-thumbnail"
              disabled={locked}
              onClick={() => onSelect(video)}
              style={thumbnail(video.videoId, viewerId)}
              type="button"
            >
              <span aria-hidden="true" className="video-thumbnail__play"><PlayIcon size={22} /></span>
            </button>
            <div className="video-card-body">
              <h3>{video.originQuery || t("videos.untitled")}</h3>
              {video.originCaption && <p>{video.originCaption}</p>}
              <div className="video-card-meta">
                <span>{savedProgress > 0 ? `${t("videos.resumeAt")} ${formatProgress(savedProgress)}` : t("videos.notStarted")}</span>
                <span>{t("videos.lastOpened")} {new Date(video.updatedAt).toLocaleDateString()}</span>
              </div>
              <div className="video-card-actions">
                <Button disabled={locked} onClick={() => onSelect(video)} variant="primary">{t("videos.continue")}</Button>
                <Button disabled={busy} onClick={() => void onRemove(video)} quietDanger>{t("videos.remove")}</Button>
              </div>
            </div>
          </Card>
        );
      })}
    </div>
  );
}

function WatchHistory({ viewerId, locked, videos, progress, busy, onSelect, onRemove }: Readonly<Omit<VideoGridProps, "loading" | "focus">>) {
  const t = useTranslate();
  const [menuId, setMenuId] = useState<string | null>(null);
  const selected = videos.find(video => video.id === menuId);

  if (!videos.length) {
    return (
      <EmptyState
        icon={<PlayIcon size={34} />}
        title={t("videos.titleHint")}
        description={t("videos.intro")}
        action={<ButtonLink native href="/practice" variant="primary">{t("videos.practice")}</ButtonLink>}
      />
    );
  }
  return (
    <div className="watch-history">
      {videos.map(video => {
        const seconds = progress[video.videoId]?.seconds ?? 0;
        const title = video.originQuery || t("videos.untitled");
        return (
          <article key={video.id}>
            <button type="button" className="watch-item" disabled={locked} onClick={() => onSelect(video)} aria-label={t("videos.continueTitle", { title })}>
              <span className="watch-frame" style={thumbnail(video.videoId, viewerId)}>
                <span><PlayIcon size={20} /></span>
              </span>
              <span className="watch-copy">
                <strong>{title}</strong>
                {video.originCaption && video.originCaption !== title && <span>{video.originCaption}</span>}
                <small>
                  {seconds > 0 && <b>{t("videos.resumeAt")} {formatProgress(seconds)}</b>}
                  <time dateTime={video.updatedAt}>
                    {new Date(video.updatedAt).toLocaleDateString("en", { day: "numeric", month: "short", year: "numeric" })}
                  </time>
                </small>
              </span>
            </button>
            <IconButton
              aria-haspopup="dialog"
              label={t("videos.options", { title })}
              onClick={() => setMenuId(video.id)}
              variant="ghost"
              pill
            >
              <MoreIcon size={22} />
            </IconButton>
          </article>
        );
      })}
      <BottomSheet open={Boolean(selected)} onClose={() => setMenuId(null)} title={selected?.originQuery || t("videos.untitled")} subtitle={selected?.originCaption}>
        {selected && (
          <div className="ui-sheet__actions">
            <Button block variant="primary" disabled={locked} onClick={() => onSelect(selected)}>{t("videos.continueWatching")}</Button>
            <Button block variant="danger" disabled={busy} onClick={() => {
              setMenuId(null);
              void onRemove(selected);
            }}>{t("videos.removeHistory")}</Button>
            <Button block onClick={() => setMenuId(null)}>{t("chat.cancel")}</Button>
          </div>
        )}
      </BottomSheet>
    </div>
  );
}
