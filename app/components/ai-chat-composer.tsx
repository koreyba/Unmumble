"use client";

import { useTranslate } from "@/app/components/interface-language";
import {
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { ExpandIcon, MicrophoneIcon, SendIcon, StopIcon, CloseIcon } from "@/app/components/ai-chat-icons";
import { Button, IconButton, Notice } from "@/app/components/ui";
import { useDictation } from "./use-dictation";
import { MAX_SECONDS } from "@/lib/dictation/audio";
import { editDraft, type ChatDraft, type UpdateDraft } from "@/lib/dictation/draft";
import { ExercisePicker } from "./chat-exercises/picker";
import { AI_CHAT_MESSAGE_MAX_CHARACTERS } from "@/lib/ai-chat/contracts";
import {
  readComposerSelection,
  restoreComposerSelection,
  type ComposerSelection,
} from "@/lib/ai-chat/composer-selection";

type AiChatComposerProps = Readonly<{
  cancelling: boolean;
  chatId: string;
  dictationProvider: string | null;
  draft: ChatDraft;
  generationConfigured: boolean;
  onDraftChange: UpdateDraft;
  onExpand: () => void;
  onRetryRecoverable: () => void;
  onSend: () => void | Promise<void>;
  onStop: () => void;
  showRecoverableOutbound: boolean;
  turnBusy: boolean;
  turnControlError: string;
  turnRecoveryNotice: string;
}>;

/** The expanded editor sends with the platform's own modifier: ⌘ on Apple devices, Ctrl elsewhere. */
function sendShortcutLabel() {
  if (typeof navigator === "undefined") return "Ctrl+Enter";
  const platform = (navigator as Navigator & { userAgentData?: { platform?: string } })
    .userAgentData?.platform || navigator.platform || "";
  return /mac|iphone|ipad|ipod/iu.test(platform) ? "⌘+Enter" : "Ctrl+Enter";
}

// Shrinking a focused textarea can leave the last lines below its scroll position.
function revealTrailingCaret(input: HTMLTextAreaElement | null) {
  if (input && input === document.activeElement && input.selectionStart === input.value.length) {
    input.scrollTop = input.scrollHeight;
  }
}

export function AiChatComposer({
  cancelling,
  chatId,
  dictationProvider,
  draft: currentDraft,
  generationConfigured,
  onDraftChange,
  onExpand,
  onRetryRecoverable,
  onSend,
  onStop,
  showRecoverableOutbound,
  turnBusy,
  turnControlError,
  turnRecoveryNotice,
}: AiChatComposerProps) {
  const t = useTranslate();
  const [expanded, setExpanded] = useState(false);
  const draft = currentDraft.text;
  const voice = useDictation(Boolean(dictationProvider) && generationConfigured && !turnBusy, currentDraft, onDraftChange);
  // The expand control only earns its space once the draft wraps onto a second line.
  const [multiline, setMultiline] = useState(false);
  const compactComposer = useRef<HTMLTextAreaElement | null>(null);
  const expandedComposer = useRef<HTMLTextAreaElement | null>(null);
  const composerSelection = useRef<ComposerSelection | null>(null);
  const composerHasExpanded = useRef(false);
  const composerDialog = useRef<HTMLDivElement | null>(null);
  const voiceAction = useRef<HTMLButtonElement>(null);
  const previousPhase = useRef(voice.phase);
  const beforeEdit = useRef<ComposerSelection | null>(null);

  // Capture paste, cut and deletion as well as typing in either editor.
  useLayoutEffect(() => {
    const input = expanded ? expandedComposer.current : compactComposer.current;
    if (!input || !currentDraft.voice) return;
    const capture = () => { beforeEdit.current = readComposerSelection(input); };
    input.addEventListener("beforeinput", capture);
    return () => {
      input.removeEventListener("beforeinput", capture);
      beforeEdit.current = null;
    };
  }, [expanded, currentDraft.voice]);

  function changeText(input: HTMLTextAreaElement) {
    const selection = beforeEdit.current;
    beforeEdit.current = null;
    const changed = editDraft(currentDraft, input.value, selection ? {
      start: Math.min(selection.start, input.selectionStart), end: selection.end,
    } : undefined);
    onDraftChange(changed.text, changed.voice);
  }

  // Other modals (including the page-level feedback form) cover the recorder.
  const { active: dictating, cancel: cancelDictation } = voice;
  useEffect(() => {
    if (!dictating) return;
    function handleFocus(event: FocusEvent) {
      if (!(event.target instanceof Element)) return;
      const modal = event.target.closest('[aria-modal="true"]');
      if (modal && modal !== composerDialog.current) cancelDictation();
    }
    document.addEventListener("focusin", handleFocus);
    return () => document.removeEventListener("focusin", handleFocus);
  }, [dictating, cancelDictation]);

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

  const resizeComposer = useCallback(() => {
    const input = compactComposer.current;
    if (!input || !input.clientWidth) return;
    // Measure against the single row. CSS caps the result for the available screen.
    input.style.height = "auto";
    const height = input.scrollHeight;
    setMultiline(height > input.clientHeight);
    input.style.height = `${height}px`;
    revealTrailingCaret(input);
  }, []);

  useLayoutEffect(resizeComposer, [resizeComposer, draft, dictating]);

  useEffect(() => {
    window.addEventListener("resize", resizeComposer);
    return () => window.removeEventListener("resize", resizeComposer);
  }, [resizeComposer]);

  // Some mobile browsers pan and shrink only the visual viewport when the keyboard opens.
  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const { style } = document.body;
    function reset() {
      style.removeProperty("--chat-viewport-top");
      style.removeProperty("--chat-viewport-height");
      style.removeProperty("--chat-short-screen-lines");
    }
    const fitViewport = (event?: Event) => {
      // Let the browser handle pinch zoom without reflowing the chat.
      if (viewport.scale !== 1) return reset();
      style.setProperty("--chat-viewport-top", `${viewport.offsetTop}px`);
      style.setProperty("--chat-viewport-height", `${viewport.height}px`);
      if (viewport.height <= 560) {
        style.setProperty("--chat-short-screen-lines", viewport.height <= 400 ? "2" : "4");
      } else {
        style.removeProperty("--chat-short-screen-lines");
      }
      if (event?.type === "resize") revealTrailingCaret(expandedComposer.current ?? compactComposer.current);
    };
    fitViewport();
    viewport.addEventListener("resize", fitViewport);
    viewport.addEventListener("scroll", fitViewport);
    return () => {
      viewport.removeEventListener("resize", fitViewport);
      viewport.removeEventListener("scroll", fitViewport);
      reset();
    };
  }, []);

  useEffect(() => {
    if (!expanded) {
      if (!composerHasExpanded.current) return;
      const frame = window.requestAnimationFrame(() => {
        restoreComposerSelection(compactComposer.current, composerSelection.current);
        revealTrailingCaret(compactComposer.current);
      });
      return () => window.cancelAnimationFrame(frame);
    }
    composerHasExpanded.current = true;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const frame = window.requestAnimationFrame(() => {
      restoreComposerSelection(expandedComposer.current, composerSelection.current);
    });

    function handleDialogKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented) return;
      if (event.key === "Escape") {
        event.preventDefault();
        composerSelection.current = readComposerSelection(expandedComposer.current);
        setExpanded(false);
        return;
      }
      if (event.key !== "Tab") return;
      const dialog = composerDialog.current;
      if (!dialog) return;
      const focusable = [...dialog.querySelectorAll<HTMLElement>(
        'button:not(:disabled), textarea:not(:disabled), [href], [tabindex]:not([tabindex="-1"])',
      )];
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", handleDialogKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener("keydown", handleDialogKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [expanded]);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (dictating) return;
    void onSend();
    // A mouse click on Send moves focus onto a button that is replaced while the reply
    // streams; hand it back to the field. Touch keeps the keyboard state the user chose.
    if (!window.matchMedia("(pointer: coarse)").matches) {
      compactComposer.current?.focus({ preventScroll: true });
    }
  }

  function submitExpanded(event: FormEvent) {
    event.preventDefault();
    if (dictating || !draft.trim() || turnBusy || !generationConfigured) return;
    composerSelection.current = readComposerSelection(expandedComposer.current);
    setExpanded(false);
    void onSend();
  }

  function handleComposerKeyDown(event: ReactKeyboardEvent<HTMLTextAreaElement>) {
    if (
      event.key !== "Enter"
      || event.shiftKey
      || event.nativeEvent.isComposing
      || window.matchMedia("(pointer: coarse)").matches
    ) return;
    event.preventDefault();
    event.currentTarget.form?.requestSubmit();
  }

  function handleExpandedComposerKeyDown(event: ReactKeyboardEvent<HTMLTextAreaElement>) {
    if (
      event.key !== "Enter"
      || (!event.metaKey && !event.ctrlKey)
      || event.nativeEvent.isComposing
    ) return;
    event.preventDefault();
    event.currentTarget.form?.requestSubmit();
  }

  const showExpand = Boolean(draft) && multiline;
  // Only read while the dialog is open, so it never renders during server rendering.
  const sendShortcut = expanded ? sendShortcutLabel() : "Ctrl+Enter";

  const microphone = voice.available && !dictating && (
    <IconButton
      label={t("chat.dictate", { provider: dictationProvider ?? "", seconds: MAX_SECONDS })}
      onClick={voice.start}
      ref={voiceAction}
      pill
      variant="ghost"
    ><MicrophoneIcon /></IconButton>
  );
  const recording = voice.phase === "recording";
  const pendingLabel = voice.phase === "permission" ? "chat.microphone" : "chat.transcribing";
  const controls = dictating && (
    <div className="ai-chat-dictation">
      <IconButton label={t("chat.cancelDictation")} onClick={cancelDictation} pill ref={voiceAction} variant="ghost">
        <CloseIcon />
      </IconButton>
      <output>
        {recording ? (
          <>
            <strong>{t("chat.recording")}</strong>{" "}
            <time aria-live="off">0:{String(voice.seconds).padStart(2, "0")} / 0:{MAX_SECONDS}</time>
            <small>{t("chat.audioDestination", { provider: dictationProvider ?? "" })}</small>
          </>
        ) : t(pendingLabel)}
      </output>
      {recording && (
        <IconButton label={t("chat.finishDictation")} onClick={voice.finish} pill variant="danger">
          <StopIcon />
        </IconButton>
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

  return (
    <>
      <div className="ai-chat-composer-region">
        <div className="ai-chat-composer-notices">
          {!expanded && voiceError}
          {!generationConfigured && (
            <Notice className="ai-chat-inline-error" role="status" tone="warning">
              {t("chat.unavailable")}
            </Notice>
          )}
          {turnControlError && (
            <Notice className="ai-chat-inline-error" tone="danger">{t(turnControlError)}</Notice>
          )}
          {turnRecoveryNotice && (
            <Notice className="ai-chat-inline-notice" tone="info">{t(turnRecoveryNotice)}</Notice>
          )}
          {showRecoverableOutbound && (
            <Notice
              action={(
                <Button
                  disabled={dictating || turnBusy || !generationConfigured}
                  onClick={onRetryRecoverable}
                >{t("chat.retryMessage")}</Button>
              )}
              className="ai-chat-outbound-recovery"
              tone="danger"
            >
              {t("chat.previousMessage")}
            </Notice>
          )}
        </div>
        <form className="ai-chat-composer" onSubmit={submit}>
          {!expanded && controls}
          <ExercisePicker
            disabled={dictating || turnBusy || !generationConfigured}
            draft={draft}
            insert={value => {
              onDraftChange(value, editDraft(currentDraft, value, { start: 0, end: 0 }).voice);
              window.requestAnimationFrame(() => {
                compactComposer.current?.focus({ preventScroll: true });
                compactComposer.current?.setSelectionRange(value.length, value.length);
              });
            }}
          />
          <label className={`ai-chat-composer-field ${draft ? "has-draft" : ""}`}>
            <span className="ai-chat-visually-hidden">{t("chat.request")}</span>
            <textarea
              disabled={!generationConfigured || dictating}
              id={`ai-chat-message-${chatId}`}
              maxLength={AI_CHAT_MESSAGE_MAX_CHARACTERS}
              onChange={(event) => changeText(event.currentTarget)}
              onKeyDown={handleComposerKeyDown}
              placeholder={t("chat.placeholder")}
              ref={compactComposer}
              rows={1}
              value={draft}
            />
          </label>
          {showExpand && (
            <IconButton
              aria-expanded={expanded}
              aria-haspopup="dialog"
              className="ai-chat-composer-expand"
              label={t("chat.expand")}
              onClick={() => {
                composerSelection.current = readComposerSelection(compactComposer.current);
                onExpand();
                setExpanded(true);
              }}
              variant="ghost"
            >
              <ExpandIcon />
            </IconButton>
          )}
          {turnBusy ? (
            <IconButton
              className="ai-chat-stop"
              disabled={cancelling}
              label={cancelling ? t("chat.stoppingResponse") : t("chat.stop")}
              loading={cancelling}
              onClick={onStop}
              pill
              variant="danger"
            >
              <StopIcon />
            </IconButton>
          ) : (
            <div className="ai-chat-composer-actions">
              {!expanded && microphone}
              <IconButton
                className="ai-chat-send"
                disabled={dictating || !draft.trim() || !generationConfigured}
                label={t("chat.send")}
                pill
                type="submit"
                variant="primary"
              >
                <SendIcon />
              </IconButton>
            </div>
          )}
        </form>
        <p className="ai-chat-composer-hint">{t("chat.keyboardHint")}</p>
      </div>

      {expanded && (
        <div
          aria-labelledby={`ai-chat-composer-dialog-title-${chatId}`}
          aria-modal="true"
          className="ai-chat-composer-dialog"
          ref={composerDialog}
          role="dialog"
        >
          <header>
            <div>
              <span>{t("chat.practice")}</span>
              <h2 id={`ai-chat-composer-dialog-title-${chatId}`}>{t("chat.compose")}</h2>
            </div>
            <IconButton
              label={t("chat.closeExpanded")}
              onClick={() => {
                cancelDictation();
                composerSelection.current = readComposerSelection(expandedComposer.current);
                setExpanded(false);
              }}
            >
              <CloseIcon />
            </IconButton>
          </header>
          <form className="ai-chat-composer-dialog-editor" onSubmit={submitExpanded}>
            <label className="ai-chat-visually-hidden" htmlFor={`ai-chat-expanded-message-${chatId}`}>
              {t("chat.expandedRequest")}
            </label>
            <textarea
              id={`ai-chat-expanded-message-${chatId}`}
              maxLength={AI_CHAT_MESSAGE_MAX_CHARACTERS}
              onChange={(event) => changeText(event.currentTarget)}
              onKeyDown={handleExpandedComposerKeyDown}
              placeholder={t("chat.expandedHint")}
              readOnly={dictating}
              ref={expandedComposer}
              value={draft}
            />
            <footer>
              {voiceError}
              {controls}
              <span>{draft.length.toLocaleString()} / 4,000</span>
              <span>{sendShortcut} {t("chat.sendHint")}</span>
              <div className="ai-chat-composer-actions">
                {microphone}
                <Button
                  aria-keyshortcuts="Control+Enter Meta+Enter"
                  collapse
                  icon={<SendIcon />}
                  disabled={dictating || !draft.trim() || turnBusy || !generationConfigured}
                  size="lg"
                  title={t("chat.sendShortcut", { shortcut: sendShortcut })}
                  type="submit"
                  variant="primary"
                >
                  {t("chat.send")}
                </Button>
              </div>
            </footer>
          </form>
        </div>
      )}
    </>
  );
}
