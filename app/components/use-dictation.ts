"use client";

import { studyFetch } from "@/lib/learning-language";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AI_CHAT_MESSAGE_MAX_CHARACTERS } from "@/lib/ai-chat/contracts";
import { encodeRecording, recordClip, supportsDictation } from "@/lib/dictation/recorder";
import { dictateLocally, supportsLocalSpeech, type LocalSpeech, type ModelProgress } from "@/lib/dictation/local";
import { SPOKEN_PREFIX, voiceId, type ChatDraft, type UpdateDraft } from "@/lib/dictation/draft";

type Phase = "downloading" | "preparing" | "ready" | "idle" | "loading" | "permission" | "recording" | "transcribing";
type SendDraft = (draft: ChatDraft) => void;

async function transcribe(clip: Blob, signal: AbortSignal) {
  const audio = await encodeRecording(clip);
  if (signal.aborted) return;
  const response = await studyFetch("/api/ai/dictation", {
    method: "POST", cache: "no-store", credentials: "same-origin", signal,
    headers: { "Content-Type": "application/json" }, body: JSON.stringify({ audio }),
  });
  if (signal.aborted) return;
  if (response.status === 429) return { error: "chat.limitReached" };
  if (!response.ok) throw new Error("Transcription failed");
  const { text, voiceMessageId } = await response.json() as { text?: unknown; voiceMessageId?: unknown };
  if (typeof text !== "string" || !text.trim()) throw new Error("Empty transcript");
  return { text: text.trim(), voiceMessageId: voiceId(voiceMessageId) };
}

export function useDictation(enabled: boolean, draft: ChatDraft, update: UpdateDraft, local?: LocalSpeech) {
  const isLocal = Boolean(local);
  const [progress, setProgress] = useState<ModelProgress>({ loaded: 0, total: 0 });
  const speak = useRef<(() => void) | null>(null);
  const sourceDraft = useRef(draft);
  const [partial, setPartial] = useState("");
  const [language, setLanguage] = useState("");
  const [supported, setSupported] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState("");
  const session = useRef<AbortController | null>(null);
  const finish = useRef<((send?: SendDraft) => void) | null>(null);

  const cancel = useCallback(() => {
    session.current?.abort();
    session.current = null;
    finish.current = null;
    speak.current = null;
    setPartial("");
    setPhase("idle");
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let disposed = false;
    void supportsDictation(isLocal).then(available => {
      if (!disposed) setSupported(available);
    });
    return () => { disposed = true; };
  }, [enabled, isLocal]);

  // An exercise or a recovered turn can change the draft outside the composer.
  // Never apply an older transcript to a replaced draft or a different chat.
  useLayoutEffect(() => () => {
    if (session.current) cancel();
  }, [cancel, enabled, local?.native, local?.mode]);

  const preparing = phase === "loading" || phase === "downloading" || phase === "preparing" || phase === "ready";
  const active = phase !== "idle" && !preparing;
  // The user can keep typing while the model downloads. Freeze the draft only
  // when capture starts and never apply audio to an externally replaced draft.
  useLayoutEffect(() => {
    if (active && session.current && sourceDraft.current.text !== draft.text) cancel();
    else sourceDraft.current = draft;
  }, [active, draft, cancel]);
  useEffect(() => {
    if (!active && !preparing) return;
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      cancel();
    }
    function hide() {
      // A download can continue in another tab. Capture always requires
      // a fresh tap afterwards, and leaving the page still releases everything.
      if (document.hidden && (!preparing || phase === "loading")) cancel();
    }
    document.addEventListener("keydown", escape, true);
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", cancel);
    return () => {
      document.removeEventListener("keydown", escape, true);
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", cancel);
    };
  }, [active, preparing, phase, cancel]);

  async function start() {
    if (!supported || !enabled || session.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    session.current = controller;
    setPhase(local ? "loading" : "permission");
    setLanguage(local?.mode === "native" ? local.native : "");
    setError("");
    setSeconds(0);
    let ticker: number | undefined;
    let deadline: number | undefined;
    // Only an explicit send applies to this recording. A timeout leaves a draft.
    let sendAfterStop: SendDraft | undefined;
    try {
      function onReady(stop: () => void) {
        finish.current = send => {
          finish.current = null;
          sendAfterStop = send;
          stop();
        };
        setPhase("recording");
        const started = performance.now();
        ticker = window.setInterval(() => setSeconds(Math.floor((performance.now() - started) / 1000)), 250);
      }
      function onProcessing() {
        window.clearInterval(ticker);
        finish.current = null;
        setPhase("transcribing");
      }
      let result: { text?: string; error?: string; voiceMessageId?: string } | undefined;
      if (local) {
        const text = await dictateLocally(local, signal, {
          onDownload: progress => { setProgress(progress); setPhase("downloading"); },
          onPreparing: () => setPhase("preparing"),
          onPrepared: begin => { speak.current = begin; setPhase("ready"); },
          onPermission: () => { speak.current = null; setPhase("permission"); }, onReady, onProcessing,
          onPartial: (text, lang) => { setPartial(text); setLanguage(lang); },
        });
        // The draft keeps this marker only while dictated text remains.
        // Reserve "dictation:" for paid server transcription receipts.
        result = { text, voiceMessageId: SPOKEN_PREFIX + crypto.randomUUID() };
      } else {
        const clip = await recordClip(signal, onReady);
        if (signal.aborted) return;
        onProcessing();
        deadline = window.setTimeout(() => {
          if (session.current !== controller) return;
          cancel();
          setError("chat.dictationFailed");
        }, 30_000);
        result = await transcribe(clip, signal);
      }
      if (signal.aborted || !result) return;
      if (result.error) return setError(result.error);
      if (!result.text) throw new Error("Empty transcript");
      const draft = sourceDraft.current;
      const prefix = draftPrefix(draft.text);
      const next = prefix + result.text;
      if (next.length > AI_CHAT_MESSAGE_MAX_CHARACTERS) return setError("chat.dictationFull");
      const voice = result.voiceMessageId
        ? [...(draft.voice ?? []), { id: result.voiceMessageId, start: prefix.length, end: next.length }]
        : draft.voice;
      update(next, voice);
      sendAfterStop?.({ text: next, voice });
    } catch (reason) {
      if (!signal.aborted) {
        setError(reason instanceof DOMException && reason.name === "NotAllowedError"
          ? "chat.microphoneDenied" : reason instanceof Error && reason.message === "download"
            ? "chat.voiceDownloadFailed" : "chat.dictationFailed");
      }
    } finally {
      window.clearInterval(ticker);
      window.clearTimeout(deadline);
      if (session.current === controller) {
        session.current = null;
        finish.current = null;
        speak.current = null;
        setPartial("");
        setPhase("idle");
      }
    }
  }

  function draftPrefix(text: string) {
    return text + (text && !/\s$/.test(text) ? " " : "");
  }
  return {
    active, available: supported && enabled && (!local || supportsLocalSpeech()), phase, seconds,
    preview: partial ? draftPrefix(draft.text) + partial : draft.text, language,
    preparing, progress, speak: () => speak.current?.(),
    start, finish: (send?: SendDraft) => finish.current?.(send), cancel, error, dismiss: () => setError(""),
  };
}
