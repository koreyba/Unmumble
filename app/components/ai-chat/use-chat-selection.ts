import { useEffect, useState } from "react";
import { isSameChatSelection, type ChatTextSelection } from "@/lib/ai-chat/selection";
import type { RefObject } from "react";

export function dockedSelection() {
  return window.matchMedia("(max-width: 760px), (pointer: coarse)").matches;
}

// The toolbar takes space from the transcript when it opens or shows a translation.
// Only move the log enough to keep the selected line and its native handles visible.
function revealSelection(log: HTMLElement) {
  const selection = window.getSelection();
  const range = selection?.rangeCount && !selection.isCollapsed && log.contains(selection.anchorNode)
    ? selection.getRangeAt(0)
    : log.querySelector('[data-interactive-english-word][aria-expanded="true"]');
  if (!range) return;
  const rect = range.getBoundingClientRect();
  const bounds = log.getBoundingClientRect();
  const overflow = rect.bottom + 28 - bounds.bottom;
  if (overflow > 0 && rect.top >= bounds.top) log.scrollTop += overflow;
}

export function useChatSelection(messageList: RefObject<HTMLDivElement | null>) {
  const [selection, setSelection] = useState<ChatTextSelection | null>(null);

  useEffect(() => {
    const dismiss = () => { if (!dockedSelection()) setSelection(null); };
    window.addEventListener("resize", dismiss);
    return () => window.removeEventListener("resize", dismiss);
  }, []);

  useEffect(() => {
    const log = messageList.current;
    if (!log || !selection || !dockedSelection()) return;
    const observer = new ResizeObserver(() => revealSelection(log));
    observer.observe(log);
    return () => observer.disconnect();
  }, [messageList, selection]);

  function chooseText(
    messageId: string,
    text: string,
    context: string,
    anchor: ChatTextSelection["anchor"],
    wordStart?: number,
  ) {
    const next = { messageId, text, context, anchor, wordStart };
    setSelection((current) => {
      if (!current || !isSameChatSelection(current, next)) return next;
      const samePosition = current.wordStart === wordStart
        && current.anchor.left === anchor.left && current.anchor.top === anchor.top;
      return samePosition ? current : next;
    });
  }

  function dismissSelection() {
    const range = window.getSelection();
    const message = range?.anchorNode?.parentElement?.closest<HTMLElement>("[data-chat-message-id]");
    if (message && message.dataset.chatMessageId === selection?.messageId) range?.removeAllRanges();
    setSelection(null);
  }

  return { selection, setSelection, chooseText, dismissSelection };
}
