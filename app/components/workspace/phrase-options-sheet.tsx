import { useTranslate } from "@/app/components/interface-language";
import { BottomSheet, Button } from "@/app/components/ui";
import type { Phrase, PhraseStatus } from "./model";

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
  onChangeStatus,
  onRemove,
}: Readonly<{
  phrase: Phrase | null;
  focus?: boolean;
  busy: boolean;
  onClose: () => void;
  onChangeStatus: (id: string, status: PhraseStatus) => void;
  onRemove: (phrase: Phrase) => Promise<void> | void;
}>) {
  const t = useTranslate();
  const forward = phrase ? forwardActions[phrase.status] : undefined;

  return (
    <BottomSheet
      onClose={onClose}
      open={Boolean(phrase)}
      subtitle={phrase?.translation || phrase?.context || (focus ? phrase?.analysis?.ipa : undefined)}
      title={phrase?.text}
    >
      {phrase && (
        <div className="ui-sheet__actions">
          {forward && (
            <Button
              block
              disabled={busy}
              onClick={() => {
                onClose();
                onChangeStatus(phrase.id, forward.next);
              }}
              size="lg"
              variant="primary"
            >
              {t(forward.label)}
            </Button>
          )}
          <Button
            block
            disabled={busy}
            onClick={async () => {
              await onRemove(phrase);
              onClose();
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
