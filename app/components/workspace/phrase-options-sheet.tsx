import { useTranslate } from "@/app/components/interface-language";
import { BottomSheet, Button } from "@/app/components/ui";
import type { Phrase, PhraseStatus } from "./model";

export function LibraryRemovalSheet({ phrase, onClose, onConfirm }: Readonly<{
  phrase: Phrase;
  onClose: () => void;
  onConfirm: () => void;
}>) {
  const t = useTranslate();
  return (
    <BottomSheet
      open
      onClose={onClose}
      title={t("library.confirmRemoval", { phrase: phrase.text })}
      subtitle={t("library.removalHint", {
        status: t(phrase.status === "learnt" ? "practice.learned" : "practice.learning"),
        queue: t("practice.toLearn"),
      })}
    >
      <div className="ui-sheet__actions library-removal">
        <Button size="lg" onClick={onClose}>{t("chat.cancel")}</Button>
        <Button size="lg" variant="danger" onClick={onConfirm}>{t("videos.remove")}</Button>
      </div>
    </BottomSheet>
  );
}

const forwardActions: Partial<Record<PhraseStatus, { label: string; next: PhraseStatus }>> = {
  to_learn: { label: "phrase.startLearning", next: "learning_now" },
  learning_now: { label: "phrase.markLearned", next: "learnt" },
  learnt: { label: "phrase.again", next: "learning_now" },
};

/** Row actions on touch screens and in the minimal Practice view. */
export function PhraseOptionsSheet({
  phrase,
  focus,
  busy,
  onClose,
  onEdit,
  onChangeStatus,
  onRemove,
}: Readonly<{
  phrase: Phrase | null;
  focus?: boolean;
  busy: boolean;
  onClose: () => void;
  onEdit: (phrase: Phrase) => void;
  onChangeStatus: (id: string, status: PhraseStatus) => void;
  onRemove: (phrase: Phrase) => Promise<void> | void;
}>) {
  const t = useTranslate();
  const forward = phrase ? forwardActions[phrase.status] : undefined;
  const alternate = phrase?.status === "to_learn"
    ? forwardActions.learning_now
    : { label: "phrase.backToLearn", next: "to_learn" as const };

  return (
    <BottomSheet
      data-tour="options-sheet"
      onClose={onClose}
      open={Boolean(phrase)}
      subtitle={phrase?.translation || phrase?.context || (focus ? phrase?.analysis?.ipa : undefined)}
      title={phrase?.text}
    >
      {phrase && (
        <div className="ui-sheet__actions">
          {[forward, alternate].map((action, index) => action && (
            <Button
              key={action.next}
              block
              disabled={busy}
              onClick={() => {
                onClose();
                onChangeStatus(phrase.id, action.next);
              }}
              size="lg"
              variant={index === 0 ? "primary" : "soft"}
            >
              {t(action.label)}
            </Button>
          ))}
          <Button data-tour="phrase-edit" block disabled={busy} onClick={() => { onClose(); onEdit(phrase); }} size="lg">
            {t("phrase.edit")}
          </Button>
          <Button
            block
            disabled={busy}
            onClick={() => {
              onClose();
              void onRemove(phrase);
            }}
            size="lg"
            variant="danger"
          >
            {focus ? t("phrase.removePractice") : t("phrase.removeLibrary")}
          </Button>
          <Button block onClick={onClose} size="lg">{t("chat.cancel")}</Button>
        </div>
      )}
    </BottomSheet>
  );
}
