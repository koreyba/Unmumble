import { clientLanguage } from "@/lib/learning-language";
import { useTranslate } from "@/app/components/interface-language";
import { useEffect, useLayoutEffect, useRef } from "react";
import { CancelDownloadIcon, MicrophoneIcon, SendIcon, StopIcon, CloseIcon } from "@/app/components/ai-chat-icons";
import { CheckIcon, IconButton, Notice } from "@/app/components/ui";
import { DictationLanguage, useSpeechMode } from "../dictation-language";
import { useDictation } from "../use-dictation";
import { speechLanguage } from "@/lib/dictation/catalog";
import { MAX_SECONDS } from "@/lib/dictation/audio";
import { LOCAL_MAX_SECONDS } from "@/lib/dictation/local";
import type { ChatDraft, UpdateDraft } from "@/lib/dictation/draft";
import type { RefObject } from "react";

type Options = {
  currentDraft: ChatDraft;
  onDraftChange: UpdateDraft;
  onSend: (draft: ChatDraft) => void;
  dictationProvider: string | null;
  dictationLanguage?: string;
  generationConfigured: boolean;
  turnBusy: boolean;
  composerDialog: RefObject<HTMLDivElement | null>;
};

function recordingTime(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function useComposerVoice({
  currentDraft, onDraftChange, onSend, dictationProvider, dictationLanguage, generationConfigured, turnBusy, composerDialog,
}: Options) {
  const t = useTranslate();
  const { mode: preferredMode, choose } = useSpeechMode();
  const target = clientLanguage();
  const native = dictationLanguage && (speechLanguage(dictationLanguage) ?? target);
  const mode = native === target ? "native" : preferredMode;
  const tiny = dictationProvider === "TinyASR";
  const limit = tiny ? LOCAL_MAX_SECONDS : MAX_SECONDS;
  const voice = useDictation(
    (tiny ? Boolean(native) : Boolean(dictationProvider)) && generationConfigured && !turnBusy,
    currentDraft, onDraftChange, tiny && native ? { native, mode } : undefined,
  );
  const voiceAction = useRef<HTMLButtonElement>(null);
  const previousPhase = useRef(voice.phase);
  // A cached model can go straight from loading to microphone access.
  // Cancel that pending start too if another modal covers the recorder.
  const { active: dictating, cancel: cancelDictation } = voice;
  const canCapture = dictating || voice.phase === "loading";
  useEffect(() => {
    if (!canCapture) return;
    function handleFocus(event: FocusEvent) {
      if (!(event.target instanceof Element)) return;
      const modal = event.target.closest('[aria-modal="true"]');
      if (modal && modal !== composerDialog.current) cancelDictation();
    }
    document.addEventListener("focusin", handleFocus);
    return () => document.removeEventListener("focusin", handleFocus);
  }, [canCapture, cancelDictation, composerDialog]);

  // The microphone and stop buttons unmount during a session. Keep keyboard
  // focus in the editor unless the user has already moved to another control.
  useLayoutEffect(() => {
    const previous = previousPhase.current;
    previousPhase.current = voice.phase;
    if (previous === voice.phase || document.hidden) return;
    if (previous === "idle" || document.activeElement === document.body) {
      voiceAction.current?.focus({ preventScroll: true });
    }
  }, [voice.phase]);

  const modelReady = voice.phase === "ready";
  const downloading = voice.phase === "downloading";
  const waitingForModel = voice.preparing && !modelReady;
  const dictateLabel = tiny
    ? t("chat.dictateMinutes", { minutes: limit / 60 })
    : t("chat.dictate", { seconds: limit });
  const modelStatus = voice.preparing && voice.phase !== "loading" && (
    <div className="dictation-download" role="status" data-ready={modelReady || undefined}>
      {modelReady ? <><CheckIcon size={17} />{t("chat.voiceReady")}</> : downloading ? (
        <>
          {t("chat.voiceDownload", {
            loaded: Math.round(voice.progress.loaded / 1_000_000),
            total: Math.round(voice.progress.total / 1_000_000),
          })}
          <progress aria-label={t("chat.voiceLoading")} value={voice.progress.loaded} max={voice.progress.total} />
        </>
      ) : t("chat.voiceLoading")}
    </div>
  );
  const microphone = voice.available && !dictating && (
    <>
      {tiny && dictationLanguage && native !== target && (
        <DictationLanguage native={dictationLanguage} mode={mode} choose={choose} disabled={waitingForModel} />
      )}
      <IconButton
        key={waitingForModel ? "cancel" : "mic"}
        className={modelReady ? "dictation-mic-ready" : undefined}
        label={waitingForModel ? t(downloading ? "chat.cancelVoiceDownload" : "chat.cancelDictation") : dictateLabel}
        onClick={waitingForModel ? cancelDictation : modelReady ? voice.speak : voice.start}
        ref={voiceAction}
        pill
        variant="ghost"
      >
        {waitingForModel ? (
          <CancelDownloadIcon fraction={downloading ? voice.progress.loaded / voice.progress.total : undefined} />
        ) : <MicrophoneIcon />}
      </IconButton>
    </>
  );
  const recording = voice.phase === "recording";
  const pendingLabel = voice.phase === "permission" ? "chat.microphone" : "chat.transcribing";
  const controls = dictating && (
    <div className="ai-chat-dictation" data-live={tiny || undefined}>
      <IconButton label={t("chat.cancelDictation")} onClick={cancelDictation} pill ref={voiceAction} variant="ghost">
        <CloseIcon />
      </IconButton>
      <output>
        {recording ? (
          <>
            <strong>{t("chat.recording")}</strong>{" "}
            <time aria-live="off">{recordingTime(voice.seconds)} / {recordingTime(limit)}</time>
            {tiny ? (
              <small>{mode === "auto" && t("chat.voiceAuto") + " · "}{voice.language.toUpperCase() || (dictationLanguage?.toUpperCase() + " + " + target.toUpperCase())}</small>
            ) : <small>{t("chat.audioDestination", { provider: dictationProvider ?? "" })}</small>}
          </>
        ) : t(pendingLabel)}
      </output>
      {recording && (
        <>
          <IconButton label={t("chat.finishDictation")} onClick={() => voice.finish()} pill variant="danger">
            <StopIcon />
          </IconButton>
          <IconButton label={t("chat.sendDictation")} onClick={() => voice.finish(onSend)} pill variant="primary">
            <SendIcon />
          </IconButton>
        </>
      )}
    </div>
  );
  const voiceError = voice.error && (
    <Notice
      action={<IconButton label={t("chat.dismiss")} onClick={voice.dismiss} variant="ghost"><CloseIcon /></IconButton>}
      className="ai-chat-inline-error"
      tone="danger"
    >{t(voice.error)}</Notice>
  );

  return { preview: voice.preview, tiny, dictating, recording, controls, cancelDictation, microphone, modelStatus, voiceError };
}
