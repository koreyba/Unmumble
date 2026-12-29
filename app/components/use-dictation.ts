"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AI_CHAT_MESSAGE_MAX_CHARACTERS } from "@/lib/ai-chat/contracts";
import { encodeRecording, recordClip, supportsDictation } from "@/lib/dictation/recorder";
import { voiceId, type ChatDraft, type UpdateDraft } from "@/lib/dictation/draft";

type Phase = "idle" | "permission" | "recording" | "transcribing";

async function transcribe(clip: Blob, signal: AbortSignal) {
  const audio = await encodeRecording(clip);
  if (signal.aborted) return;
  const response = await fetch("/api/ai/dictation", {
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

export function useDictation(enabled: boolean, draft: ChatDraft, update: UpdateDraft) {
  const [supported, setSupported] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState("");
  const session = useRef<AbortController | null>(null);
  const finish = useRef<(() => void) | null>(null);

  const cancel = useCallback(() => {
    session.current?.abort();
    session.current = null;
    finish.current = null;
    setPhase("idle");
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let disposed = false;
    void supportsDictation().then(available => {
      if (!disposed) setSupported(available);
    });
    return () => { disposed = true; };
  }, [enabled]);

  // An exercise or a recovered turn can change the draft outside the composer.
  // Never apply an older transcript to a replaced draft or a different chat.
  useLayoutEffect(() => () => {
    if (session.current) cancel();
  }, [cancel, enabled, draft.text]);

  const active = phase !== "idle";
  useEffect(() => {
    if (!active) return;
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      cancel();
    }
    function hide() {
      if (document.hidden) cancel();
    }
    document.addEventListener("keydown", escape, true);
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", cancel);
    return () => {
      document.removeEventListener("keydown", escape, true);
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", cancel);
    };
  }, [active, cancel]);

  async function start() {
    if (!supported || !enabled || session.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    session.current = controller;
    setPhase("permission");
    setError("");
    setSeconds(0);
    let ticker: number | undefined;
    let deadline: number | undefined;
    try {
      const clip = await recordClip(signal, stop => {
        finish.current = stop;
        setPhase("recording");
        const started = performance.now();
        ticker = window.setInterval(() => setSeconds(Math.floor((performance.now() - started) / 1000)), 250);
      });
      window.clearInterval(ticker);
      if (signal.aborted) return;
      finish.current = null;
      setPhase("transcribing");
      deadline = window.setTimeout(() => {
        if (session.current !== controller) return;
        cancel();
        setError("chat.dictationFailed");
      }, 30_000);
      const result = await transcribe(clip, signal);
      if (signal.aborted || !result) return;
      if (result.error) return setError(result.error);
      const prefix = draft.text + (draft.text && !/\s$/.test(draft.text) ? " " : "");
      const next = prefix + result.text;
      if (next.length > AI_CHAT_MESSAGE_MAX_CHARACTERS) return setError("chat.dictationFull");
      update(next, result.voiceMessageId
        ? [...(draft.voice ?? []), { id: result.voiceMessageId, start: prefix.length, end: next.length }]
        : draft.voice);
    } catch (reason) {
      if (!signal.aborted) {
        setError(reason instanceof DOMException && reason.name === "NotAllowedError"
          ? "chat.microphoneDenied" : "chat.dictationFailed");
      }
    } finally {
      window.clearInterval(ticker);
      window.clearTimeout(deadline);
      if (session.current === controller) {
        session.current = null;
        finish.current = null;
        setPhase("idle");
      }
    }
  }

  return {
    active, available: supported && enabled, phase, seconds,
    start, finish: () => finish.current?.(), cancel, error, dismiss: () => setError(""),
  };
}
