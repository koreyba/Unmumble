"use client";

import { useState, useSyncExternalStore } from "react";
import { clientLanguage, isLearningLanguage, languageCodes, languages, selectLanguage } from "@/lib/learning-language";
import { useTranslate } from "./interface-language";
import { SelectInput } from "./ui/field";

// Public SSR is always English. Read the device preference after hydration.
const subscribe = () => () => {};
function useLearningCode() {
  return useSyncExternalStore(subscribe, clientLanguage, () => "en" as const);
}

export function useCourse() {
  return languages[useLearningCode()];
}

export function LearningLanguage({ compact = false }: Readonly<{ compact?: boolean }>) {
  const t = useTranslate();
  const [switching, setSwitching] = useState(false);
  const [failed, setFailed] = useState(false);
  const label = t("settings.learningLanguage");
  const code = useLearningCode();
  const field = (
    <SelectInput
      aria-label={label}
      title={label + " · " + languages[code].name}
      value={code}
      disabled={switching}
      onChange={async event => {
        const next = event.target.value;
        if (!isLearningLanguage(next) || code === next) return;
        setSwitching(true);
        try { await selectLanguage(next); }
        catch {
          setSwitching(false);
          setFailed(true);
        }
      }}
    >
      {languageCodes.map(key => <option key={key} value={key} lang={key}>{languages[key].name}</option>)}
    </SelectInput>
  );
  const error = failed && <span role="alert">{t("settings.studyError")}</span>;
  if (compact) return (
    <label className="course-switch">
      <span aria-hidden="true">{code.toUpperCase()}</span>
      <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12">
        <path d="m2 4 4 4 4-4" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.5" />
      </svg>
      {field}
      {error}
    </label>
  );
  return (
    <section className="settings-line" aria-labelledby="study-heading">
      <div>
        <h3 id="study-heading">{label}</h3>
        <p>{t("settings.learningHint")}</p>
      </div>
      <div>{field}{error}</div>
    </section>
  );
}
