import { useCallback, useEffect, useRef, useState } from "react";
import { audioStatus, invalidateAudio, markAudioPlayed, readAudio } from "@/lib/chat-audio/cache";
import { inspectModel } from "@/lib/chat-audio/model";

const margin = 160;

// Observe once. Leaving the viewport must not stop playback or lose a seek.
function whenNear(card: HTMLElement, read: () => void) {
  if (typeof IntersectionObserver === "function") {
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect();
        read();
      }
    }, { root: card.closest(".ai-chat-messages"), rootMargin: margin + "px 0px" });
    observer.observe(card);
    return () => observer.disconnect();
  }
  // Old WebViews may lack IntersectionObserver. Still skip offscreen history.
  function check() {
    const rect = card.getBoundingClientRect();
    if (!rect.height || rect.bottom < -margin || rect.top > innerHeight + margin) return;
    stop();
    read();
  }
  const frame = requestAnimationFrame(check);
  function stop() {
    cancelAnimationFrame(frame);
    window.removeEventListener("scroll", check, true);
    window.removeEventListener("resize", check);
  }
  window.addEventListener("scroll", check, true);
  window.addEventListener("resize", check);
  return stop;
}

// The PCM WAV and finalized Opus WebM both carry a duration. Keep the
// native controls hidden until the browser has actually published it.
function bindClip(player: HTMLAudioElement, clip: Blob, ready: () => void, fail: () => void, played?: () => void) {
  const url = URL.createObjectURL(clip);
  const timeout = setTimeout(fail, 10_000);
  function metadata() {
    if (!Number.isFinite(player.duration) || player.duration <= 0) return;
    clearTimeout(timeout);
    ready();
  }
  player.addEventListener("loadedmetadata", metadata);
  player.addEventListener("durationchange", metadata);
  player.addEventListener("error", fail);
  if (played) player.addEventListener("playing", played, { once: true });
  player.src = url;
  player.load();
  return () => {
    clearTimeout(timeout);
    player.removeEventListener("loadedmetadata", metadata);
    player.removeEventListener("durationchange", metadata);
    player.removeEventListener("error", fail);
    if (played) player.removeEventListener("playing", played);
    player.pause();
    player.removeAttribute("src");
    player.load();
    URL.revokeObjectURL(url);
  };
}

type Track = { saved: boolean; release: () => void };

export function usePassageTrack(accountId: string, clipKey: string, cached: boolean, generating: boolean) {
  const element = useRef<HTMLAudioElement>(null);
  const track = useRef<Track | null>(null);
  // A positive duration is the ready state, including during early playback.
  const [status, setStatus] = useState<"empty" | "loading" | "failed" | number>("empty");

  const load = useCallback((blob: Blob, restored = false) => {
    const player = element.current;
    if (!player) return false;
    track.current?.release();
    track.current = null;
    setStatus("loading");
    function fail() {
      track.current?.release();
      track.current = null;
      if (restored) invalidateAudio(accountId, clipKey, blob);
      // Restored decoder errors belong to the cached version, even if this
      // component remounts while the model check is still pending.
      setStatus(restored && audioStatus(clipKey) !== "available" ? "empty" : "failed");
    }
    const played = restored ? () => { void markAudioPlayed(accountId, clipKey, blob); } : undefined;
    try {
      const release = bindClip(player, blob, () => setStatus(player.duration), fail, played);
      track.current = { saved: restored, release };
      return true;
    } catch {
      fail();
      return false;
    }
  }, [accountId, clipKey]);

  useEffect(() => () => {
    track.current?.release();
    track.current = null;
  }, [clipKey]);
  useEffect(() => {
    const active = track.current;
    if (active) {
      // Keep newly generated WAVs even when compression or storage failed.
      // Once persisted, clearing the cache must also release their in-memory URL.
      if (cached) active.saved = true;
      else if (active.saved) {
        active.release();
        track.current = null;
        setStatus("empty");
      }
      return;
    }
    const card = element.current?.parentElement;
    if (!cached || generating || !card) return;
    let cancelled = false;
    const stop = whenNear(card, async () => {
      if (cancelled) return;
      const clip = await readAudio(accountId, clipKey);
      if (cancelled || track.current) return;
      if (!clip) {
        if (audioStatus(clipKey) === "available") setStatus("failed");
        void inspectModel();
        return;
      }
      load(clip, true);
    });
    return () => { cancelled = true; stop(); };
  }, [accountId, clipKey, cached, generating, load]);

  function seek(position: number, play: boolean) {
    const player = element.current;
    if (!player || !Number.isFinite(player.duration)) return;
    player.currentTime = position;
    // Keep the seek inside the user gesture. Even if playback is blocked,
    // the native controls can resume manually at the requested position.
    if (play && position < player.duration) void player.play().catch(() => {});
  }

  return {
    element, load, seek, duration: typeof status === "number" ? status : 0, failed: status === "failed",
    pending: status === "loading" || (cached && status === "empty" && !generating),
  };
}
