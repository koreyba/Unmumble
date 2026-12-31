import { useState } from "react";

export function useReviewDetails(onReveal?: () => void) {
  const [revealedIds, setRevealedIds] = useState<Set<string>>(() => new Set());
  const [contextOpenIds, setContextOpenIds] = useState<Set<string>>(() => new Set());
  const [openHelpId, setOpenHelpId] = useState<string | null>(null);

  function toggleId(setter: typeof setRevealedIds, phraseId: string) {
    setter((current) => {
      const next = new Set(current);
      if (next.has(phraseId)) next.delete(phraseId);
      else next.add(phraseId);
      return next;
    });
  }

  function toggleReveal(phraseId: string) {
    if (!revealedIds.has(phraseId)) onReveal?.();
    toggleId(setRevealedIds, phraseId);
  }

  function toggleContext(phraseId: string) {
    toggleId(setContextOpenIds, phraseId);
  }

  function hideDetails(phraseId: string) {
    setRevealedIds((current) => {
      const next = new Set(current);
      next.delete(phraseId);
      return next;
    });
    setContextOpenIds((current) => {
      const next = new Set(current);
      next.delete(phraseId);
      return next;
    });
    if (openHelpId === phraseId) setOpenHelpId(null);
  }

  return { revealedIds, contextOpenIds, openHelpId, setOpenHelpId, toggleReveal, toggleContext, hideDetails };
}
