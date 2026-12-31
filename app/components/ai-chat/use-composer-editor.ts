import {
  type KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { editDraft, type ChatDraft, type UpdateDraft } from "@/lib/dictation/draft";
import {
  readComposerSelection,
  restoreComposerSelection,
  type ComposerSelection,
} from "@/lib/ai-chat/composer-selection";
import { revealTrailingCaret } from "./use-composer-size";

/** The expanded editor sends with the platform's own modifier: ⌘ on Apple devices, Ctrl elsewhere. */
export function sendShortcutLabel() {
  if (typeof navigator === "undefined") return "Ctrl+Enter";
  const platform = (navigator as Navigator & { userAgentData?: { platform?: string } })
    .userAgentData?.platform || navigator.platform || "";
  return /mac|iphone|ipad|ipod/iu.test(platform) ? "⌘+Enter" : "Ctrl+Enter";
}

export function useComposerEditor(currentDraft: ChatDraft, onDraftChange: UpdateDraft, onExpand: () => void) {
  const [expanded, setExpanded] = useState(false);
  const compactComposer = useRef<HTMLTextAreaElement | null>(null);
  const expandedComposer = useRef<HTMLTextAreaElement | null>(null);
  const composerSelection = useRef<ComposerSelection | null>(null);
  const composerHasExpanded = useRef(false);
  const composerDialog = useRef<HTMLDivElement | null>(null);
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

  function openExpanded() {
    composerSelection.current = readComposerSelection(compactComposer.current);
    onExpand();
    setExpanded(true);
  }

  const closeExpanded = useCallback(() => {
    composerSelection.current = readComposerSelection(expandedComposer.current);
    setExpanded(false);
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
        closeExpanded();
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
  }, [expanded, closeExpanded]);

  return { compactComposer, expandedComposer, composerDialog, changeText, expanded, openExpanded, closeExpanded };
}

export function handleComposerKeyDown(event: ReactKeyboardEvent<HTMLTextAreaElement>) {
  if (
    event.key !== "Enter"
    || event.shiftKey
    || event.nativeEvent.isComposing
    || window.matchMedia("(pointer: coarse)").matches
  ) return;
  event.preventDefault();
  event.currentTarget.form?.requestSubmit();
}

export function handleExpandedComposerKeyDown(event: ReactKeyboardEvent<HTMLTextAreaElement>) {
  if (
    event.key !== "Enter"
    || (!event.metaKey && !event.ctrlKey)
    || event.nativeEvent.isComposing
  ) return;
  event.preventDefault();
  event.currentTarget.form?.requestSubmit();
}
