import { useState } from "react";
import type { Activity, FieldSection } from "@/lib/ai-chat/exercise/templates/model";
import { checkFields, fieldAnswers, pendingFields, type FieldValues } from "@/lib/ai-chat/exercise/templates/fields";
import { ExerciseFields } from "./fields";
import { TemplateSession } from "./session";
import { ExerciseFooter, type FeedbackProps } from "./answer-preview";
import { exerciseStyle } from "./theme";

function FormSession({ section, ...feedback }: Readonly<FeedbackProps & {section: FieldSection}>) {
  const [values, setValues] = useState<FieldValues>({});
  const [review, setReview] = useState(false);
  const responses = fieldAnswers(section.fields, values);
  const pending = section.immediateFeedback ? [] : pendingFields(section.fields, values);
  return (
    <div className="exercise-template" style={exerciseStyle(section.theme)}>
      <ExerciseFields fields={section.fields} values={values} immediateFeedback={section.immediateFeedback} change={(index, value) => {
        setReview(false);
        setValues(prev => ({...prev, [index]:value}));
      }} />
      <ExerciseFooter {...feedback} pending={pending.map(f => f.value)} onCheck={() => setValues(checkFields(values, pending))}
        preview={responses.map((text, i) => (i+1) + ". " + text).join("\n")}
        review={review} setReview={setReview} privacy={section.fields.some(f => f.type === "input")} />
    </div>
  );
}

export function ActivitySession({ activity, ...feedback }: Readonly<FeedbackProps & {activity: Activity}>) {
  return (
    <div className="exercise-activity" style={exerciseStyle(activity.theme)}>
      {activity.title && <h3 dir="auto">{activity.title}</h3>}
      {activity.sections.map((section, index) => (
        <div key={index} className="exercise-section">
          {section.title && <h4 dir="auto">{section.title}</h4>}
          {"template" in section
            ? <TemplateSession task={section} {...feedback} />
            : <FormSession section={section} {...feedback} />}
        </div>
      ))}
    </div>
  );
}
