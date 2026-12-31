"use client";

import { useTranslate } from "@/app/components/interface-language";
import type { FormEvent, ReactNode } from "react";
import { ExpandIcon, SendIcon, StopIcon, CloseIcon } from "@/app/components/ai-chat-icons";
import { Button, IconButton, Notice } from "@/app/components/ui";
import { editDraft, type ChatDraft, type UpdateDraft } from "@/lib/dictation/draft";
import { ExercisePicker } from "./chat-exercises/picker";
import { AI_CHAT_MESSAGE_MAX_CHARACTERS } from "@/lib/ai-chat/contracts";
import {
  handleComposerKeyDown,
  handleExpandedComposerKeyDown,
  sendShortcutLabel,
  useComposerEditor,
} from "./ai-chat/use-composer-editor";
import { useComposerVoice } from "./ai-chat/use-composer-voice";
import { useComposerSize } from "./ai-chat/use-composer-size";

type AiChatComposerProps = Readonly<{
  cancelling: boolean;
  chatId: string;
  hasExercise: boolean;
  dictationProvider: string | null;
  dictationLanguage?: string;
  draft: ChatDraft;
  generationConfigured: boolean;
  jumpToLatest: ReactNode;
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

export function AiChatComposer({
  cancelling,
  chatId,
  hasExercise,
  dictationProvider,
  dictationLanguage,
  draft: currentDraft,
  generationConfigured,
  jumpToLatest,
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
  const draft = currentDraft.text;
  const {
    compactComposer, expandedComposer, composerDialog, changeText, expanded, openExpanded, closeExpanded,
  } = useComposerEditor(currentDraft, onDraftChange, onExpand);
  const {
    preview, tiny, dictating, recording, controls, cancelDictation, microphone, modelStatus, voiceError,
  } = useComposerVoice({
    currentDraft, onDraftChange, dictationProvider, dictationLanguage, generationConfigured, turnBusy, composerDialog,
  });
  const multiline = useComposerSize(compactComposer, expandedComposer, preview, dictating, tiny);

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
    closeExpanded();
    void onSend();
  }

  const showExpand = Boolean(draft) && multiline;
  // Only read while the dialog is open, so it never renders during server rendering.
  const sendShortcut = expanded ? sendShortcutLabel() : "Ctrl+Enter";

  return (
    <>
      <div className="ai-chat-composer-region">
        <div className="ai-chat-composer-notices">
          {!expanded && modelStatus}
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
            hasExercise={hasExercise}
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
              placeholder={t(tiny && recording ? "chat.voiceListening" : "chat.placeholder")}
              ref={compactComposer}
              rows={1}
              value={preview}
            />
          </label>
          {showExpand && (
            <IconButton
              aria-expanded={expanded}
              aria-haspopup="dialog"
              className="ai-chat-composer-expand"
              label={t("chat.expand")}
              onClick={openExpanded}
              variant="ghost"
            >
              <ExpandIcon />
            </IconButton>
          )}
          {jumpToLatest}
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
                closeExpanded();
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
              placeholder={t(tiny && recording ? "chat.voiceListening" : "chat.expandedHint")}
              readOnly={dictating}
              ref={expandedComposer}
              value={preview}
            />
            <footer>
              {voiceError}
              {modelStatus}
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
