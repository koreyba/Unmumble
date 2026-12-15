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
  videos: SavedVideo[];
  progress: Record<string, YouTubeProgressEntry>;
  loading: boolean;
  busy: boolean;
  onSelect: (video: SavedVideo) => void;
  onRemove: (video: SavedVideo) => Promise<void>;
  focus?: boolean;
};

export function SavedVideoGrid({ focus, videos, progress, loading, busy, onSelect, onRemove }: VideoGridProps) {
  const t = useTranslate();
  if (loading) return <ListSkeleton label={t("Loading videos")} rows={2} />;
  if (focus) {
    return <WatchHistory videos={videos} progress={progress} busy={busy} onSelect={onSelect} onRemove={onRemove} />;
  }
  if (videos.length === 0) {
    return (
      <EmptyState
        action={<ButtonLink href="/practice" variant="primary">{t("Open Practice")}</ButtonLink>}
        description={t("Choose Watch full video on a YouGlish result to add the first one.")}
        title={t("No videos watched yet")}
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
              aria-label={`Continue ${video.originQuery || "YouTube video"}`}
              className="video-thumbnail"
              onClick={() => onSelect(video)}
              style={{ backgroundImage: `url(${youtubeThumbnailUrl(video.videoId)})` }}
              type="button"
            >
              <span aria-hidden="true" className="video-thumbnail__play"><PlayIcon size={22} /></span>
            </button>
            <div className="video-card-body">
              <h3>{video.originQuery || "YouTube video"}</h3>
              {video.originCaption && <p>{video.originCaption}</p>}
              <div className="video-card-meta">
                <span>{savedProgress > 0 ? `Resume at ${formatProgress(savedProgress)}` : t("Not started")}</span>
                <span>{t("Last opened")} {new Date(video.updatedAt).toLocaleDateString()}</span>
              </div>
              <div className="video-card-actions">
                <Button onClick={() => onSelect(video)} variant="primary">{t("Continue")}</Button>
                <Button disabled={busy} onClick={() => void onRemove(video)} quietDanger>{t("Remove")}</Button>
              </div>
            </div>
          </Card>
        );
      })}
    </div>
  );
}

function WatchHistory({ videos, progress, busy, onSelect, onRemove }: Omit<VideoGridProps, "loading" | "focus">) {
  const t = useTranslate();
  const [menuId, setMenuId] = useState<string | null>(null);
  const selected = videos.find(video => video.id === menuId);

  if (!videos.length) {
    return (
      <EmptyState
        icon={<PlayIcon size={34} />}
        title={t("Pick up where you left off")}
        description={t("Open a full video in Practice and it’ll appear here with your place saved.")}
        action={<ButtonLink native href="/practice" variant="primary">{t("Open Practice")}</ButtonLink>}
      />
    );
  }
  return (
    <div className="watch-history">
      {videos.map(video => {
        const seconds = progress[video.videoId]?.seconds ?? 0;
        const title = video.originQuery || "YouTube video";
        return (
          <article key={video.id}>
            <button type="button" className="watch-item" onClick={() => onSelect(video)} aria-label={`Continue ${title}`}>
              <span className="watch-frame" style={{ backgroundImage: `url(${youtubeThumbnailUrl(video.videoId)})` }}>
                <span><PlayIcon size={20} /></span>
              </span>
              <span className="watch-copy">
                <strong>{title}</strong>
                {video.originCaption && video.originCaption !== title && <span>{video.originCaption}</span>}
                <small>
                  {seconds > 0 && <b>{t("Resume at")} {formatProgress(seconds)}</b>}
                  <time dateTime={video.updatedAt}>
                    {new Date(video.updatedAt).toLocaleDateString("en", { day: "numeric", month: "short", year: "numeric" })}
                  </time>
                </small>
              </span>
            </button>
            <IconButton
              aria-haspopup="dialog"
              label={`Options for ${title}`}
              onClick={() => setMenuId(video.id)}
              variant="ghost"
              pill
            >
              <MoreIcon size={22} />
            </IconButton>
          </article>
        );
      })}
      <BottomSheet open={Boolean(selected)} onClose={() => setMenuId(null)} title={selected?.originQuery || "YouTube video"} subtitle={selected?.originCaption}>
        {selected && (
          <div className="ui-sheet__actions">
            <Button block variant="primary" onClick={() => onSelect(selected)}>{t("Continue watching")}</Button>
            <Button block variant="danger" disabled={busy} onClick={() => {
              setMenuId(null);
              void onRemove(selected);
            }}>{t("Remove from history")}</Button>
            <Button block onClick={() => setMenuId(null)}>{t("Cancel")}</Button>
          </div>
        )}
      </BottomSheet>
    </div>
  );
}
