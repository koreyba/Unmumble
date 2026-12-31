import { useState } from "react";
import { useTranslate } from "@/app/components/interface-language";
import { reviewAccountHeaders } from "@/lib/vocabulary/review-request";
import type { BoardPatch, ReviewTransport } from "./review-action-types";

export function useReviewSetting({
  accountId, request, mutatingRef, enabled, onBoardPatch, onStart, onError,
}: ReviewTransport & { enabled: boolean; onBoardPatch: BoardPatch; onStart: () => void; onError: () => void }) {
  const t = useTranslate();
  const [autoMoveError, setAutoMoveError] = useState(false);
  const [savingAutoMove, setSavingAutoMove] = useState(false);

  async function changeAutoMove(autoMoveToLearned: boolean) {
    if (!enabled || mutatingRef.current) return;
    mutatingRef.current = true;
    setSavingAutoMove(true);
    onStart();
    setAutoMoveError(false);
    const showSetting = (value: boolean) => onBoardPatch((current) => ({ ...current, autoMoveToLearned: value }));
    showSetting(autoMoveToLearned);
    try {
      await request(
        "/api/practice-memory/settings",
        {
          method: "PUT",
          headers: { "Content-Type": "application/json", ...(accountId && reviewAccountHeaders(accountId)) },
          body: JSON.stringify({ autoMoveToLearned }),
        },
        t("repeat.autoMoveError"),
      );
      showSetting(autoMoveToLearned);
    } catch {
      showSetting(!autoMoveToLearned);
      // The switch snaps back, so say why right next to it, even if the popover was closed meanwhile.
      setAutoMoveError(true);
      onError();
    } finally {
      mutatingRef.current = false;
      setSavingAutoMove(false);
    }
  }

  return { savingAutoMove, autoMoveError, changeAutoMove, clearError: () => setAutoMoveError(false) };
}
