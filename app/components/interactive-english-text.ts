"use client";

import {
  createContext,
  createElement,
  Fragment,
  useContext,
  useEffect,
  useEffectEvent,
  useRef,
  type ReactNode,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { observeTextSelection } from "../../public/selection-toolbar.js";
import {
  interactiveEnglishContext,
  readInteractiveSelection,
  segmentInteractiveEnglishText,
} from "../../lib/interactive-english-text.ts";

function isOwnSiteLink(href: string | undefined) {
  if (!href || typeof window === "undefined") return false;
  try {
    return new URL(href, window.location.href).origin === window.location.origin;
  } catch {
    return false;
  }
}

export type InteractiveEnglishTextProps = {
  text: string;
  markdown?: boolean;
  activeWordStart?: number;
  maxSelectionCharacters?: number;
  onPhraseClear?: () => void;
  onPhraseSelect?: (
    phrase: string,
    context: string,
    details: InteractiveTextSelectionDetails,
  ) => void;
  onWordActivate?: (
    word: string,
    context: string,
    details: InteractiveTextSelectionDetails,
  ) => void;
};

export type InteractiveTextSelectionAnchor = {
  left: number;
  top: number;
  right: number;
  bottom: number;
};

export type InteractiveTextSelectionDetails = {
  start: number;
  end: number;
  anchor: InteractiveTextSelectionAnchor;
};

const LONG_PRESS_MILLISECONDS = 450;
const SYNTHETIC_CLICK_SUPPRESSION_MILLISECONDS = 1_000;

type MarkdownAstNode = {
  type: string;
  value?: string;
  children?: MarkdownAstNode[];
  data?: {
    hName?: string;
    hProperties?: Record<string, string | number>;
  };
};

type InteractiveMarkdownState = { text: string };

function annotateInteractiveMarkdown(state: InteractiveMarkdownState) {
  return (tree: MarkdownAstNode) => {
    state.text = "";
    function visit(node: MarkdownAstNode) {
      if (node.type === "html") return;
      if (node.type === "text") {
        const value = node.value || "";
        const start = state.text.length;
        state.text += value;
        node.type = "interactiveText";
        delete node.value;
        node.children = [{ type: "text", value }];
        node.data = {
          hName: "span",
          hProperties: { "data-interactive-markdown-start": start },
        };
        return;
      }
      if (node.type === "inlineCode" || node.type === "code") {
        const value = node.value || "";
        const start = state.text.length;
        state.text += value;
        node.data = {
          ...node.data,
          hProperties: {
            ...node.data?.hProperties,
            "data-interactive-markdown-start": start,
          },
        };
        return;
      }
      if (node.type === "break") {
        state.text += "\n";
        return;
      }
      for (const child of node.children || []) visit(child);
    }
    visit(tree);
  };
}

// Stable component types keep the browser range alive when the toolbar opens.
const MarkdownText = createContext<(value: string, start: number) => ReactNode>(value => value);

function useMarkdownLeaf(
  tag: "span" | "code",
  props: Record<string, unknown>,
  children: ReactNode,
) {
  const interactiveText = useContext(MarkdownText);
  const rawStart = props["data-interactive-markdown-start"];
  const start = typeof rawStart === "number" ? rawStart : Number(rawStart);
  const safeProps = { ...props };
  delete safeProps["data-interactive-markdown-start"];
  const value = typeof children === "string" ? children : null;
  return createElement(
    tag,
    safeProps,
    value !== null && Number.isSafeInteger(start)
      ? interactiveText(value, start)
      : children,
  );
}

const markdownComponents: Components = {
  span: function MarkdownSpan({ node, children, ...props }) {
    void node;
    return useMarkdownLeaf("span", props, children);
  },
  code: function MarkdownCode({ node, children, ...props }) {
    void node;
    return useMarkdownLeaf("code", props, children);
  },
  // Stored text from other sites could make the model print a harmful link.
  a: ({ href, children }) => (
    isOwnSiteLink(href) ? createElement("a", { href }, children) : createElement("span", null, children)
  ),
};

type WordDrag = {
  pointerId: number;
  anchor: Text;
  x: number;
  y: number;
  moved: boolean;
};

// Pointer capture keeps the original word as the event target. Hit-test the
// other end independently so moving back over the anchor reverses the range.
function dragEndpoint(x: number, y: number) {
  const word = document.elementFromPoint(x, y)?.closest("[data-interactive-english-word]")?.firstChild;
  if (word instanceof Text) return { node: word, start: 0, end: word.length };

  // Keep normal character precision in punctuation and non-interactive text.
  const caret = document.caretPositionFromPoint?.(x, y);
  const range = caret ? null : document.caretRangeFromPoint?.(x, y);
  const node = caret?.offsetNode ?? range?.startContainer;
  const offset = caret?.offset ?? range?.startOffset;
  if (!node || offset === undefined) return null;
  // A pointer in the line spacing can still resolve to a caret inside a word.
  if (node instanceof Text && node.parentElement?.hasAttribute("data-interactive-english-word")) {
    return { node, start: 0, end: node.length };
  }
  return { node, start: offset, end: offset };
}

function suppressWordClick(container: HTMLElement, eventTime: number) {
  container.dataset.interactiveSuppressClickUntil = String(
    eventTime + SYNTHETIC_CLICK_SUPPRESSION_MILLISECONDS,
  );
}

function useWordDrag(reportSelection: (container: HTMLElement) => void) {
  const drag = useRef<WordDrag | null>(null);

  function startWordDrag(event: ReactPointerEvent<HTMLElement>) {
    if (event.pointerType !== "mouse" || event.button !== 0 || event.shiftKey || event.ctrlKey || event.metaKey) return;
    const word = (event.target as Element).closest("[data-interactive-english-word]");
    if (!(word?.firstChild instanceof Text)) return;
    event.preventDefault();
    window.getSelection()?.removeAllRanges();
    delete event.currentTarget.dataset.interactiveSuppressClickUntil;
    word.setPointerCapture(event.pointerId);
    drag.current = {
      pointerId: event.pointerId, anchor: word.firstChild,
      x: event.clientX, y: event.clientY, moved: false,
    };
  }

  function moveWordDrag(event: ReactPointerEvent<HTMLElement>) {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId || !(event.buttons & 1)) return;
    if (!current.moved && Math.hypot(event.clientX - current.x, event.clientY - current.y) < 3) return;
    current.moved = true;
    const { anchor } = current;
    const focus = dragEndpoint(event.clientX, event.clientY);
    const selection = window.getSelection();
    if (!focus || !event.currentTarget.contains(anchor) || !event.currentTarget.contains(focus.node)) {
      selection?.removeAllRanges();
      return;
    }
    const backwards = anchor.compareDocumentPosition(focus.node) & Node.DOCUMENT_POSITION_PRECEDING;
    selection?.setBaseAndExtent(
      anchor, backwards ? anchor.length : 0, focus.node, backwards ? focus.start : focus.end,
    );
  }

  function finishWordDrag(event: ReactPointerEvent<HTMLElement>) {
    const current = drag.current;
    if (current?.pointerId !== event.pointerId) return;
    drag.current = null;
    if (!current.moved) return;
    suppressWordClick(event.currentTarget, event.timeStamp);
    reportSelection(event.currentTarget);
  }

  function cancelWordDrag(event: ReactPointerEvent<HTMLElement>) {
    if (drag.current?.pointerId === event.pointerId) drag.current = null;
  }

  return {
    onPointerDown: startWordDrag,
    onPointerMove: moveWordDrag,
    onPointerUp: finishWordDrag,
    onLostPointerCapture: cancelWordDrag,
    onPointerCancel: cancelWordDrag,
  };
}

function useSelectionSurface(
  markdown: boolean, capture: (surface: HTMLElement) => boolean, clear?: () => void,
) {
  const surface = useRef<HTMLElement>(null);
  const captureNative = useEffectEvent(capture);
  const clearNative = useEffectEvent(() => clear?.());
  useEffect(() => {
    const element = surface.current;
    if (!element) return;
    return observeTextSelection(element, {
      touchOnly: true,
      capture: () => captureNative(element),
      clear: () => clearNative(),
    });
  }, [markdown]);
  return surface;
}

export function InteractiveEnglishText({
  text,
  markdown = false,
  activeWordStart,
  maxSelectionCharacters = 500,
  onPhraseClear,
  onPhraseSelect,
  onWordActivate,
}: InteractiveEnglishTextProps) {
  const markdownState: InteractiveMarkdownState = { text: "" };
  const contentText = () => markdown ? markdownState.text : text;

  function selectedPhrase(container: Node | null) {
    const selection = window.getSelection();
    const phrase = container
      ? readInteractiveSelection(container, selection, maxSelectionCharacters)
      : "";
    if (!container || !selection || !phrase) return null;

    const range = selection.getRangeAt(0);
    const prefix = range.cloneRange();
    prefix.selectNodeContents(container);
    prefix.setEnd(range.startContainer, range.startOffset);
    const start = prefix.toString().length;
    const rect = typeof range.getBoundingClientRect === "function"
      ? range.getBoundingClientRect()
      : (container as Element).getBoundingClientRect?.();
    return {
      phrase,
      start,
      end: start + range.toString().length,
      anchor: {
        left: rect?.left || 0,
        top: rect?.top || 0,
        right: rect?.right || 0,
        bottom: rect?.bottom || 0,
      },
    };
  }

  function reportSelection(container: HTMLElement) {
    const selection = selectedPhrase(container);
    if (!selection) return false;
    onPhraseSelect?.(
      selection.phrase,
      interactiveEnglishContext(contentText(), selection.start, selection.end),
      { start: selection.start, end: selection.end, anchor: selection.anchor },
    );
    return true;
  }

  function selectionFingerprint(container: HTMLElement) {
    const selection = selectedPhrase(container);
    return selection ? `${selection.start}:${selection.end}:${selection.phrase}` : "";
  }

  function reportChangedSelection(container: HTMLElement, previousFingerprint: string) {
    const currentFingerprint = selectionFingerprint(container);
    return currentFingerprint !== previousFingerprint && reportSelection(container);
  }

  function reportWord(word: string, start: number, end: number, element: HTMLElement) {
    const rect = element.getBoundingClientRect();
    onWordActivate?.(
      word,
      interactiveEnglishContext(contentText(), start, end),
      {
        start,
        end,
        anchor: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
      },
    );
  }

  function moveWordFocus(event: ReactKeyboardEvent<HTMLSpanElement>) {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return false;
    const words = [...(event.currentTarget.parentElement?.querySelectorAll<HTMLElement>(
      "[data-interactive-english-word]",
    ) || [])];
    const currentIndex = words.indexOf(event.currentTarget);
    if (currentIndex < 0 || words.length === 0) return false;
    const nextIndex = event.key === "Home"
      ? 0
      : event.key === "End"
        ? words.length - 1
        : Math.max(0, Math.min(
            words.length - 1,
            currentIndex + (event.key === "ArrowRight" ? 1 : -1),
          ));
    event.preventDefault();
    event.currentTarget.tabIndex = -1;
    words[nextIndex].tabIndex = 0;
    words[nextIndex].focus();
    return true;
  }

  function finishTouch(container: HTMLElement, eventTime: number) {
    const startedAtValue = container.dataset.interactiveTouchStartedAt;
    const startedAt = Number(startedAtValue || 0);
    const previousFingerprint = container.dataset.interactiveTouchSelection || "";
    const held = startedAtValue !== undefined
      && eventTime - startedAt >= LONG_PRESS_MILLISECONDS;
    delete container.dataset.interactiveTouchStartedAt;
    delete container.dataset.interactiveTouchSelection;
    const current = selectionFingerprint(container);
    if (held || (current && current !== previousFingerprint)) suppressWordClick(container, eventTime);
  }

  function finishMouse(container: HTMLElement, eventTime: number) {
    const previousFingerprint = container.dataset.interactiveMouseSelection || "";
    delete container.dataset.interactiveMouseSelection;
    if (reportChangedSelection(container, previousFingerprint)) {
      suppressWordClick(container, eventTime);
    }
  }

  let wordIndex = 0;

  function interactiveText(value: string, baseOffset = 0): ReactNode {
    if (!onWordActivate) return value;
    return segmentInteractiveEnglishText(value).map((segment) => {
      if (segment.kind !== "word") {
        return createElement(Fragment, { key: `${baseOffset + segment.start}:${baseOffset + segment.end}` }, segment.text);
      }
      const currentWordIndex = wordIndex;
      wordIndex += 1;
      const start = baseOffset + segment.start;
      const end = baseOffset + segment.end;
      return createElement("span", {
        "aria-label": `Actions for word ${segment.text}`,
        "aria-expanded": activeWordStart === start,
        "data-interactive-english-word": "",
        key: `${start}:${end}`,
        onClick: (event: ReactMouseEvent<HTMLSpanElement>) => {
          const container = event.currentTarget.closest<HTMLElement>(".interactive-english-text");
          const suppressUntil = Number(container?.dataset.interactiveSuppressClickUntil || 0);
          if (event.timeStamp < suppressUntil) {
            event.preventDefault();
            return;
          }
          window.getSelection()?.removeAllRanges();
          reportWord(segment.text, start, end, event.currentTarget);
        },
        onKeyDown: (event: ReactKeyboardEvent<HTMLSpanElement>) => {
          if (moveWordFocus(event)) return;
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          window.getSelection()?.removeAllRanges();
          reportWord(segment.text, start, end, event.currentTarget);
        },
        role: "button",
        tabIndex: currentWordIndex === 0 ? 0 : -1,
      }, segment.text);
    });
  }

  const wordDrag = useWordDrag(reportSelection);
  const surface = useSelectionSurface(markdown, reportSelection, onPhraseClear);
  const surfaceChildren = markdown
    ? createElement(MarkdownText.Provider, { value: interactiveText }, createElement(Markdown, {
        components: markdownComponents,
        // An image URL from a model could send learner data to another site.
        disallowedElements: ["img"],
        remarkPlugins: [remarkGfm, [annotateInteractiveMarkdown, markdownState]],
        skipHtml: true,
      }, text))
    : interactiveText(text);

  return createElement(
    markdown ? "div" : "span",
    {
      className: "interactive-english-text ui-selection-text",
      ref: surface,
      ...wordDrag,
      onKeyUp: (event: ReactKeyboardEvent<HTMLElement>) => reportSelection(event.currentTarget),
      onMouseDown: (event: ReactMouseEvent<HTMLElement>) => {
        event.currentTarget.dataset.interactiveMouseSelection = selectionFingerprint(event.currentTarget);
        event.currentTarget.dataset.interactiveSuppressClickUntil = String(event.timeStamp);
      },
      onMouseUp: (event: ReactMouseEvent<HTMLElement>) => {
        finishMouse(event.currentTarget, event.timeStamp);
      },
      onTouchCancel: (event: { currentTarget: HTMLElement }) => {
        delete event.currentTarget.dataset.interactiveTouchStartedAt;
        delete event.currentTarget.dataset.interactiveTouchSelection;
      },
      onTouchEnd: (event: { currentTarget: HTMLElement; timeStamp: number }) => {
        finishTouch(event.currentTarget, event.timeStamp);
      },
      onTouchStart: (event: { currentTarget: HTMLElement; timeStamp: number }) => {
        event.currentTarget.dataset.interactiveTouchStartedAt = String(event.timeStamp);
        event.currentTarget.dataset.interactiveTouchSelection = selectionFingerprint(event.currentTarget);
        event.currentTarget.dataset.interactiveSuppressClickUntil = String(event.timeStamp);
      },
    },
    surfaceChildren,
  );
}
