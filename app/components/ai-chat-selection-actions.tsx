"use client";

import { clientLanguage, studyFetch } from "@/lib/learning-language";
import { useTranslate } from "@/app/components/interface-language";
import { type CSSProperties, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { listenHref } from "@/app/components/focus-view";
import { renderSelectionToolbar } from "@/public/selection-toolbar.js";
import {
  classifyInteractiveSelection,
  isSingleInteractiveEnglishWord,
} from "@/lib/interactive-english-text";
import {
  canAddChatSelection,
  canTranslateChatSelection,
  chatPhrasePayload,
  chatTranslationPayload,
  chatVocabularyStatusLabel,
  type ChatTextSelection,
} from "@/lib/ai-chat/selection";

type ApiError = { error?: string | { code?: string } };

type PhraseResponse = {
  status: string;
  translationPending?: boolean;
};

async function postJson<T>(url: string, payload: object, signal?: AbortSignal) {
  const response = await studyFetch(url, {
    method: "POST",
    cache: "no-store",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });
  const body = await response.json().catch(() => ({})) as T & ApiError;
  if (!response.ok) {
    const message = typeof body.error === "string"
      ? body.error
      : "The request could not be completed.";
    throw new Error(message);
  }
  return body;
}

export function ChatSelectionActions({
  selection,
  onDismiss,
}: Readonly<{
  selection: ChatTextSelection;
  onDismiss: () => void;
}>) {
  const identity = `${selection.messageId}\u0000${selection.text}\u0000${selection.context}`;
  return (
    <ChatSelectionActionPanel
      key={identity}
      onDismiss={onDismiss}
      selection={selection}
    />
  );
}

function ChatSelectionActionPanel({
  selection,
  onDismiss,
}: Readonly<{
  selection: ChatTextSelection;
  onDismiss: () => void;
}>) {
  const t = useTranslate();
  const [translation, setTranslation] = useState("");
  const [translationError, setTranslationError] = useState("");
  const [translating, setTranslating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState("");
  const [saveError, setSaveError] = useState("");
  const translationController = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const toolbar = useRef<HTMLDivElement>(null);

  const composition = useMemo(
    () => classifyInteractiveSelection(selection.text),
    [selection.text],
  );
  const selectionLabel = composition === "mixed"
    ? "Mixed text"
    : isSingleInteractiveEnglishWord(selection.text)
      ? "Word"
      : composition === "latin"
        ? "Selected phrase"
        : "Selected text";
  const canTranslate = canTranslateChatSelection(selection);
  const canAdd = canAddChatSelection(selection);
  const placeAbove = typeof window !== "undefined" && selection.anchor.top > window.innerHeight - selection.anchor.bottom;
  const style = {
    "--ai-chat-selection-x": `${(selection.anchor.left + selection.anchor.right) / 2}px`,
    "--ai-chat-selection-y": `${placeAbove ? selection.anchor.top : selection.anchor.bottom}px`,
  } as CSSProperties;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      translationController.current?.abort();
    };
  }, []);

  useEffect(() => {
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape" && !saving) onDismiss();
    }
    function dismissOutside(event: PointerEvent) {
      if (!saving && !toolbar.current?.parentElement?.contains(event.target as Node)) onDismiss();
    }
    document.addEventListener("keydown", closeOnEscape);
    document.addEventListener("pointerdown", dismissOutside);
    return () => {
      document.removeEventListener("keydown", closeOnEscape);
      document.removeEventListener("pointerdown", dismissOutside);
    };
  }, [onDismiss, saving]);

  async function translate() {
    if (!canTranslate || translating) return;
    const snapshot = selection;
    translationController.current?.abort();
    const controller = new AbortController();
    translationController.current = controller;
    setTranslating(true);
    setTranslationError("");
    setSaveMessage("");
    setSaveError("");
    try {
      const result = await postJson<{ translation?: string }>(
        "/api/translate",
        chatTranslationPayload(snapshot),
        controller.signal,
      );
      if (!mounted.current) return;
      setTranslation(result.translation?.trim() || "");
      if (!result.translation?.trim()) setTranslationError("DeepL returned an empty translation.");
    } catch (error) {
      if (controller.signal.aborted || !mounted.current) return;
      setTranslationError(error instanceof Error ? error.message : "Could not translate this selection.");
    } finally {
      if (mounted.current && translationController.current === controller) {
        translationController.current = null;
        setTranslating(false);
      }
    }
  }

  async function addToLearning() {
    if (!canAdd || saving) return;
    const snapshot = selection;
    setSaving(true);
    setSaveMessage("");
    setSaveError("");
    try {
      const result = await postJson<PhraseResponse>(
        "/api/phrases",
        chatPhrasePayload(snapshot, translation),
      );
      if (!mounted.current) return;
      const category = t(chatVocabularyStatusLabel(result.status));
      setSaveMessage(t(result.translationPending ? "chat.savedPending" : "chat.saved", { category }));
    } catch (error) {
      if (!mounted.current) return;
      setSaveError(error instanceof Error ? error.message : "Could not save this selection.");
    } finally {
      if (mounted.current) setSaving(false);
    }
  }

  const addLimitMessage = !canAdd
    ? "Select 240 characters or fewer to add this text. You can still translate up to 500."
    : "";

  // The static trainer owns the same controls. Refresh their handlers and
  // disabled states after each commit without replacing the focused button.
  useLayoutEffect(() => {
    if (!toolbar.current) return;
    renderSelectionToolbar(toolbar.current, {
      t, canTranslate, canAdd, translating, saving,
      getText: () => selection.text,
      translate,
      listen: text => window.location.assign(listenHref(text, clientLanguage())),
      add: addToLearning,
      addDescriptionId: addLimitMessage ? "ai-chat-add-limit" : "",
      close: onDismiss,
    });
  });

  return (
    <aside
      aria-label={t("chat.selection")}
      aria-describedby="ai-chat-selection-preview"
      className={`ai-chat-selection-actions ${placeAbove ? "above" : "below"}`}
      role="toolbar"
      style={style}
    >
      <div className="ui-visually-hidden" id="ai-chat-selection-preview">
        <span>{t(selectionLabel)}</span>
        <blockquote>{selection.text}</blockquote>
      </div>
      <div ref={toolbar} />
      {composition === "mixed" && (
        <p className="ai-chat-selection-note">{t("chat.mixed")}</p>
      )}
      {translation && (
        <p className="ai-chat-selection-translation" role="status">
          <span>DeepL</span>
          <strong>{translation}</strong>
        </p>
      )}
      {translationError && <p className="ai-chat-selection-error" role="alert">{t(translationError)}</p>}
      {addLimitMessage && <p className="ai-chat-selection-note" id="ai-chat-add-limit">{t(addLimitMessage)}</p>}
      {saveError && <p className="ai-chat-selection-error" role="alert">{t(saveError)}</p>}
      {saveMessage && <p className="ai-chat-selection-status" role="status">{saveMessage}</p>}
    </aside>
  );
}
