import { type UIEvent as ReactUIEvent, useEffect, useEffectEvent, useLayoutEffect } from "react";
import type { ChatTextSelection } from "@/lib/ai-chat/selection";
import type { Dispatch, RefObject, SetStateAction } from "react";
import type { AiChatUiMessage } from "@/lib/ai-chat/client";
import { dockedSelection } from "./use-chat-selection";

type Options = {
  messages: readonly AiChatUiMessage[];
  status: string;
  selection: ChatTextSelection | null;
  setSelection: (value: null) => void;
  messageList: RefObject<HTMLDivElement | null>;
  following: "reply" | "bottom" | null;
  setFollowing: Dispatch<SetStateAction<"reply" | "bottom" | null>>;
};

export function useChatScroll({ messages, status, selection, setSelection, messageList: messageListRef, following, setFollowing }: Options) {
  // Scrolling the page as well as the log can push the composer behind the keyboard.
  function scrollToLatest(behavior: ScrollBehavior) {
    const log = messageListRef.current;
    if (log) log.scrollTo({ top: log.scrollHeight, behavior });
  }

  // Scrolling into the follow zone must not move an exercise out from under a pointer.
  const followIncoming = useEffectEvent(() => {
    // A docked toolbar needs to keep the selection in view, even near the bottom.
    if (selection && dockedSelection()) return;
    const log = messageListRef.current;
    if (!following || !log) return;
    const latest = log.lastElementChild;
    if (following === "reply" && latest instanceof HTMLElement && latest.classList.contains("assistant")) {
      // The browser clamps short answers to the bottom. Stop at the first line
      // of a long reply, even if it arrives in one update or the keyboard opens.
      log.scrollTop = latest.offsetTop - parseFloat(getComputedStyle(log).paddingTop);
      if (log.scrollHeight - log.clientHeight - log.scrollTop > 1) setFollowing(null);
    } else {
      scrollToLatest("auto");
    }
  });
  useLayoutEffect(() => { followIncoming(); }, [messages, status]);

  // A growing draft or the on-screen keyboard can shrink the log without a new message.
  useEffect(() => {
    const log = messageListRef.current;
    if (!log) return;
    const observer = new ResizeObserver(() => followIncoming());
    observer.observe(log);
    return () => observer.disconnect();
  }, [messageListRef]);

  function handleMessageScroll(event: ReactUIEvent<HTMLDivElement>) {
    const element = event.currentTarget;
    const atBottom = element.scrollHeight - element.scrollTop - element.clientHeight <= 1;
    setFollowing(current => atBottom ? current ?? "bottom" : null);
    if (selection && !dockedSelection()) setSelection(null);
  }

  function jumpToBottom() {
    setFollowing("bottom");
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    scrollToLatest(reduceMotion ? "auto" : "smooth");
  }

  return { handleMessageScroll, jumpToBottom };
}
