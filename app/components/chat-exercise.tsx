"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslate } from "./interface-language";
import { Button, Card } from "./ui";
import { ExerciseIcon, RetryIcon } from "./ai-chat-icons";
import { mountExercise, type ExerciseState } from "@/lib/ai-chat/exercise/browser";
import { parseActivity } from "@/lib/ai-chat/exercise/templates/model";
import { AnswerPreview, type FeedbackProps } from "./chat-exercises/answer-preview";
import { ActivitySession } from "./chat-exercises/activity";

type ExerciseProps = FeedbackProps & { source: string };

function ExerciseSurface({ source, busy, onSubmit }: Readonly<ExerciseProps>) {
  const t = useTranslate();
  const host = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<ExerciseState>({ status: "loading" });
  useEffect(() => mountExercise(host.current!, source, setState), [source]);
  const answer = state.answer;
  return (
    <>
      {state.status === "loading" && <output>{t("exercise.loading")}</output>}
      {state.status === "failed" && <p role="alert">{t("exercise.error")}</p>}
      <div ref={host} className="exercise-surface" />
      {state.status === "ready" && <small className="exercise-privacy">{t("exercise.privacy")}</small>}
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
  const task = useMemo(() => active && structured ? parseActivity(source) : null, [active, structured, source]);
  const single = task?.sections.length === 1 ? task.sections[0] : null;
  const template = single && "template" in single ? single.template : undefined;
  return (
    <Card as="section" flat className="chat-exercise" aria-label={t("exercise.title")} data-active={active}>
      <div className="exercise-heading">
        <strong><ExerciseIcon template={template} />{t(template ? "exercise." + template : "exercise.title")}</strong>
        <Button size="sm" variant="ghost" icon={active && <RetryIcon />} onClick={active ? () => setAttempt(n => n + 1) : open}>
          {t(active ? "exercise.reset" : "exercise.open")}
        </Button>
      </div>
      {active && !structured && <ExerciseSurface key={attempt} {...props} />}
      {active && structured && (task
        ? <ActivitySession key={attempt} activity={task} busy={props.busy} onSubmit={props.onSubmit} />
        : <p role="alert">{t("exercise.formatError")}</p>)}
    </Card>
  );
}
