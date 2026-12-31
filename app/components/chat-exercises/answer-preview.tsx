import { useTranslate } from "../interface-language";
import { Button } from "../ui";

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

export function Review({ preview, review, setReview, privacy, matching, busy, onSubmit }: Readonly<FeedbackProps & {
  preview: string;
  review: boolean;
  setReview: (value: boolean) => void;
  privacy: boolean;
  matching?: boolean;
}>) {
  const t = useTranslate();
  if (!preview && !privacy && !matching) return null;
  return (
    <>
      <div className="exercise-footer">
        {privacy && <small>{t("exercise.privacy")}</small>}
        {matching && <small>{t("exercise.drag")}</small>}
        {!review && preview && <Button variant="ghost" size="sm" onClick={() => setReview(true)}>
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
