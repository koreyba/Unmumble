import { useTranslate } from "../interface-language";
import { Button, CheckIcon } from "../ui";

export type FeedbackProps = { busy: boolean; onSubmit: (answer: string) => void };

export function AnswerPreview({ answer, busy, onSubmit }: Readonly<FeedbackProps & {answer: string}>) {
  const t = useTranslate();
  return (
    <div className="exercise-answer">
      <strong>{t("exercise.preview")}</strong>
      <div dir="auto">{answer}</div>
      <Button disabled={busy} onClick={() => onSubmit(answer)} variant="primary">
        {t("exercise.submit")}
      </Button>
    </div>
  );
}

export function ExerciseFooter({ pending, onCheck, preview, review, setReview, privacy, matching, busy, onSubmit }: Readonly<FeedbackProps & {
  pending: string[];
  onCheck: () => void;
  preview: string;
  review: boolean;
  setReview: (value: boolean) => void;
  privacy: boolean;
  matching?: boolean;
}>) {
  const t = useTranslate();
  if (!pending.length && !preview && !privacy && !matching) return null;
  return (
    <>
      <div className="exercise-footer">
        {privacy && <small>{t("exercise.privacy")}</small>}
        {matching && <small>{t("exercise.drag")}</small>}
        {pending.length > 0 ? <Button variant="soft" size="sm" icon={<CheckIcon size={15} />}
          disabled={pending.some(value => !value.trim())} onClick={onCheck}>
          {t("exercise.check")}
        </Button> : !review && preview && <Button variant="ghost" size="sm" onClick={() => setReview(true)}>
          {t("exercise.review")}
        </Button>}
      </div>
      {review && preview && <AnswerPreview answer={preview} busy={busy} onSubmit={answer => {
        setReview(false);
        onSubmit(answer);
      }} />}
    </>
  );
}
