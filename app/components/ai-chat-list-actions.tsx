"use client";

import { useTranslate } from "@/app/components/interface-language";
import { useState, type FormEvent } from "react";
import { PencilIcon, TrashIcon } from "@/app/components/ai-chat-icons";
import { BottomSheet, Button, Field, Notice, TextInput } from "@/app/components/ui";
import { AI_CHAT_TITLE_MAX_CHARACTERS } from "@/lib/ai-chat/contracts";

export type ChatActionMode = "menu" | "rename" | "delete";

type ChatActionsSheetProps = Readonly<{
  chat: Readonly<{ id: string; title: string; messageCount: number }>;
  mode: ChatActionMode;
  busy: boolean;
  error: string;
  onModeChange: (mode: ChatActionMode) => void;
  onClose: () => void;
  onRename: (title: string) => void;
  onDelete: () => void;
}>;

/**
 * Row actions for one chat, shown in the shared bottom sheet so the same dialog
 * works on a phone and a desktop: pick an action, then rename inline or confirm
 * the delete. The sheet owns focus, Escape and scroll locking.
 */
export function ChatActionsSheet({
  chat,
  mode,
  busy,
  error,
  onModeChange,
  onClose,
  onRename,
  onDelete,
}: ChatActionsSheetProps) {
  const t = useTranslate();
  const [title, setTitle] = useState(chat.title);
  const trimmed = title.trim().replace(/\s+/gu, " ");
  const unchanged = trimmed === chat.title;
  const renameFormId = `ai-chat-rename-${chat.id}`;

  function submitRename(event: FormEvent) {
    event.preventDefault();
    if (!trimmed || busy) return;
    if (unchanged) {
      onClose();
      return;
    }
    onRename(trimmed);
  }

  const errorNotice = error ? <Notice tone="danger">{t(error)}</Notice> : null;

  if (mode === "rename") {
    return (
      <BottomSheet
        footer={(
          <div className="ui-sheet__actions ai-chat-sheet-actions">
            <Button disabled={busy} onClick={() => onModeChange("menu")}>{t("chat.cancel")}</Button>
            <Button
              disabled={!trimmed}
              form={renameFormId}
              loading={busy}
              type="submit"
              variant="primary"
            >{t("chat.saveName")}</Button>
          </div>
        )}
        onClose={onClose}
        open
        title={t("chat.renameChat")}
      >
        <form className="ai-chat-sheet-form" id={renameFormId} onSubmit={submitRename}>
          <Field
            hint={t("chat.nameLimit", { count: AI_CHAT_TITLE_MAX_CHARACTERS })}
            htmlFor={`${renameFormId}-title`}
            label={t("chat.name")}
          >
            <TextInput
              autoComplete="off"
              autoFocus
              id={`${renameFormId}-title`}
              maxLength={AI_CHAT_TITLE_MAX_CHARACTERS}
              onChange={(event) => setTitle(event.target.value)}
              onFocus={(event) => event.currentTarget.select()}
              value={title}
            />
          </Field>
          {errorNotice}
        </form>
      </BottomSheet>
    );
  }

  if (mode === "delete") {
    return (
      <BottomSheet
        footer={(
          <div className="ui-sheet__actions ai-chat-sheet-actions">
            <Button disabled={busy} onClick={() => onModeChange("menu")}>{t("chat.keep")}</Button>
            <Button
              icon={<TrashIcon />}
              loading={busy}
              onClick={onDelete}
              variant="danger"
            >{t("chat.delete")}</Button>
          </div>
        )}
        onClose={onClose}
        open
        subtitle={(
          <>
            <strong className="ai-chat-sheet-chat-name">{chat.title}</strong> {t(chat.messageCount === 1 ? "chat.deleteCount" : "chat.deleteWarning", { count: chat.messageCount })}
          </>
        )}
        title={t("chat.confirmDelete")}
      >
        {errorNotice}
      </BottomSheet>
    );
  }

  return (
    <BottomSheet onClose={onClose} open subtitle={t("chat.actions")} title={chat.title}>
      <div className="ai-chat-sheet-menu">
        <Button
          block
          icon={<PencilIcon />}
          onClick={() => {
            setTitle(chat.title);
            onModeChange("rename");
          }}
        >{t("chat.rename")}</Button>
        <Button block icon={<TrashIcon />} onClick={() => onModeChange("delete")} quietDanger>
          {t("chat.delete")}
        </Button>
      </div>
    </BottomSheet>
  );
}
