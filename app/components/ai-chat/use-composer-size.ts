import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import type { RefObject } from "react";

export function revealTrailingCaret(input: HTMLTextAreaElement | null) {
  if (input && input === document.activeElement && input.selectionStart === input.value.length) {
    input.scrollTop = input.scrollHeight;
  }
}

type TextareaRef = RefObject<HTMLTextAreaElement | null>;

export function useComposerSize(
  compactComposerRef: TextareaRef, expandedComposerRef: TextareaRef,
  preview: string, dictating: boolean, tiny: boolean,
) {
  // The expand control only earns its space once the draft wraps onto a second line.
  const [multiline, setMultiline] = useState(false);
  const resizeComposer = useCallback(() => {
    const input = compactComposerRef.current;
    if (!input || !input.clientWidth) return;
    // Measure against the single row. CSS caps the result for the available screen.
    input.style.height = "auto";
    const height = input.scrollHeight;
    setMultiline(height > input.clientHeight);
    input.style.height = `${height}px`;
    revealTrailingCaret(input);
  }, [compactComposerRef]);

  useLayoutEffect(() => {
    resizeComposer();
    if (tiny && dictating) {
      const input = expandedComposerRef.current ?? compactComposerRef.current;
      if (input) input.scrollTop = input.scrollHeight;
    }
  }, [resizeComposer, preview, dictating, tiny, expandedComposerRef, compactComposerRef]);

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
      if (event?.type === "resize") revealTrailingCaret(expandedComposerRef.current ?? compactComposerRef.current);
    };
    fitViewport();
    viewport.addEventListener("resize", fitViewport);
    viewport.addEventListener("scroll", fitViewport);
    return () => {
      viewport.removeEventListener("resize", fitViewport);
      viewport.removeEventListener("scroll", fitViewport);
      reset();
    };
  }, [compactComposerRef, expandedComposerRef]);

  return multiline;
}
