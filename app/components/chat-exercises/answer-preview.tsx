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
