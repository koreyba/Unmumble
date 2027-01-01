import { useTranslate } from "@/app/components/interface-language";
import { Notice } from "@/app/components/ui";
import type { Phrase } from "./model";
import { UNDO_MS } from "./use-swipe-removal";

type Props = {
  tourSaveFailed?: boolean;
  error: string;
  speechFailed: boolean;
  pending: Phrase[];
  handleUndoRemoval: () => void;
  notice: string;
  libraryChange: Phrase | null;
  undoLibraryChange: () => void;
};

export function WorkspaceNotices({
  tourSaveFailed, error, speechFailed, pending, handleUndoRemoval, notice, libraryChange, undoLibraryChange,
}: Props) {
  const t = useTranslate();
  return (
    <div className="workspace-notices">
      {tourSaveFailed && <Notice tone="warning">{t("tour.saveFailed")}</Notice>}
      {error && <Notice tone="danger">{t(error)}</Notice>}
      {speechFailed && <Notice className="phrase-speech-error" tone="warning">{t("phrase.speechError")}</Notice>}
      {pending.length > 0 && (
        <Notice
          className="practice-undo"
          tone="success"
          action={
            <button
              type="button"
              onClick={() => handleUndoRemoval()}
              onPointerUp={event => {
                // A tap immediately after a swipe can end without a synthesized click.
                if (event.pointerType !== "touch" || !event.isPrimary) return;
                const hit = document.elementFromPoint(event.clientX, event.clientY);
                if (event.currentTarget.contains(hit)) handleUndoRemoval();
              }}
            >
              {t("library.undo")}
            </button>
          }
        >
          {pending.length === 1 ? t("practice.removed") : t("vocabulary.removedMany", { count: pending.length })}
          <span aria-hidden="true" key={pending.length} style={{ animationDuration: `${UNDO_MS}ms` }} />
        </Notice>
      )}
      {libraryChange && (
        <Notice
          key={libraryChange.id}
          className="practice-undo"
          tone="success"
          action={<button type="button" onClick={undoLibraryChange}>{t("library.undo")}</button>}
        >
          {t(libraryChange.status === "pick" ? "library.added" : "library.removed")}
          <span aria-hidden="true" style={{ animationDuration: `${UNDO_MS}ms` }} />
        </Notice>
      )}
      {notice && <Notice tone="success">{t(notice)}</Notice>}
    </div>
  );
}
