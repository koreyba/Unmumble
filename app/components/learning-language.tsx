"use client";

import { useState, useSyncExternalStore } from "react";
import { clientLanguage, isLearningLanguage, languageCodes, languages, selectLanguage } from "@/lib/learning-language";
import { useTranslate } from "./interface-language";
import { LanguagePicker } from "./language-picker";

const options = languageCodes.map(code => ({ code, label: languages[code].name, lang: code }));

// Public SSR is always English. Read the device preference after hydration.
const subscribe = () => () => {};
export function useLearningCode() {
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
    <LanguagePicker
      options={options}
      compact={compact}
      label={label}
      describedBy={compact ? undefined : "study-hint"}
      value={code}
      disabled={switching}
      onSelect={async next => {
        if (!isLearningLanguage(next) || code === next) return;
        setFailed(false);
        setSwitching(true);
        try { await selectLanguage(next); }
        catch {
          setSwitching(false);
          setFailed(true);
        }
      }}
    />
  );
  const error = failed && <span role="alert">{t("settings.studyError")}</span>;
  if (compact) return <div className="course-control">{field}{error}</div>;
  return (
    <section className="settings-line" aria-labelledby="study-heading">
      <div>
        <h3 id="study-heading">{label}</h3>
        <p id="study-hint">{t("settings.learningHint")}</p>
      </div>
      <div>{field}{error}</div>
    </section>
  );
}
