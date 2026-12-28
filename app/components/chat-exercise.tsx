"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslate } from "./interface-language";
import { Button } from "./ui";
import { mountExercise, type ExerciseState } from "@/lib/ai-chat/exercise/browser";
import { parseTemplate } from "@/lib/ai-chat/exercise/templates/model";
import { AnswerPreview, type FeedbackProps } from "./chat-exercises/answer-preview";
import { TemplateSession } from "./chat-exercises/session";

type ExerciseProps = FeedbackProps & { source: string };

function ExerciseSurface({ source, busy, onSubmit }: Readonly<ExerciseProps>) {
  const t = useTranslate();
  const host = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<ExerciseState>({ status: "loading" });
  useEffect(() => mountExercise(host.current!, source, setState), [source]);
  const answer = state.answer;
  return (
    <>
      {state.status === "loading" && <span role="status">{t("exercise.loading")}</span>}
      {state.status === "failed" && <p role="alert">{t("exercise.error")}</p>}
      {state.status === "ready" && <small>{t("exercise.privacy")}</small>}
      <div ref={host} className="exercise-surface" />
      {answer && (
        <AnswerPreview answer={answer} busy={busy} onSubmit={text => {
          setState({ status: "ready" });
          onSubmit(text);
        }} />
      )}
    </>
  );
}

export function ChatExercise({ active, open, ...props }: Readonly<ExerciseProps & {
  active: boolean;
  open: () => void;
}>) {
  const t = useTranslate();
  const [attempt, setAttempt] = useState(0);
  const { source } = props;
  const structured = source.startsWith("{") || source.startsWith("[");
  const task = useMemo(() => active && structured ? parseTemplate(source) : null, [active, structured, source]);
  return (
    <section className="chat-exercise" aria-label={t("exercise.title")}>
      <div className="exercise-heading">
        <strong>{t(task ? "exercise." + task.template : "exercise.title")}</strong>
        <Button size="sm" variant="ghost" onClick={active ? () => setAttempt(n => n + 1) : open}>
          {t(active ? "exercise.reset" : "exercise.open")}
        </Button>
      </div>
      {active && !structured && <ExerciseSurface key={attempt} {...props} />}
      {active && structured && (task
        ? <TemplateSession key={attempt} task={task} busy={props.busy} onSubmit={props.onSubmit} />
        : <p role="alert">{t("exercise.error")}</p>)}
    </section>
  );
}
