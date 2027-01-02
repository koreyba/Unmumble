"use client";

import { useState, useSyncExternalStore } from "react";
import { clientLanguage, isLearningLanguage, languageCodes, languages, selectLanguage } from "@/lib/learning-language";
import { useTranslate } from "./interface-language";
import { LanguagePicker } from "./language-picker";
import { courseSwitchTarget } from "./course-navigation";
import type { PracticeTabId } from "./workspace/model";

const options = languageCodes.map(code => ({ code, label: languages[code].name, lang: code }));

// Public SSR is always English. Read the device preference after hydration.
const subscribe = () => () => {};
export function useBrowserLearningCode() {
  return useSyncExternalStore(subscribe, clientLanguage, () => undefined);
}

export function useLearningCode() {
  return useBrowserLearningCode() ?? "en";
}

export function useCourse() {
  return languages[useLearningCode()];
}

export function LearningLanguage({ compact = false, practiceTab, disabled }: Readonly<{
  compact?: boolean;
  practiceTab?: PracticeTabId;
  disabled?: boolean;
}>) {
  const t = useTranslate();
  const [switching, setSwitching] = useState(false);
  const [failed, setFailed] = useState(false);
  const label = t("settings.learningLanguage");
  const code = useBrowserLearningCode();
  if (!code) return null;
  const target = courseSwitchTarget(window.location, practiceTab);
  if (!target) return null;
  const choices = target === "/library" ? options.filter(item => languages[item.code].catalog) : options;
  if (choices.length < 2) return null;
  const field = (
    <LanguagePicker
      options={choices}
      compact={compact}
      label={label}
      describedBy={compact ? undefined : "study-hint"}
      value={code}
      disabled={switching || disabled}
      onSelect={async next => {
        if (disabled || switching || !isLearningLanguage(next) || code === next) return;
        setFailed(false);
        setSwitching(true);
        try { await selectLanguage(next, target); }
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
