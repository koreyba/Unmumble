import { useTranslate } from "@/app/components/interface-language";
import { BottomSheet, Button } from "@/app/components/ui";
import type { Phrase, PhraseStatus } from "./model";

const forwardActions: Partial<Record<PhraseStatus, { label: string; next: PhraseStatus }>> = {
  to_learn: { label: "Move to Learning Now", next: "learning_now" },
  learning_now: { label: "Mark as Learned", next: "learnt" },
  learnt: { label: "Learn Again", next: "learning_now" },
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
            {focus ? t("Remove from Practice") : t("Remove from Library")}
          </Button>
          <Button block onClick={onClose} size="lg">{t("Cancel")}</Button>
        </div>
      )}
    </BottomSheet>
  );
}
