import { studyFetch } from "@/lib/learning-language";
import { useCallback, useEffect, useState } from "react";
import type { NativeLanguageOption } from "@/app/components/native-language-combobox";

type LanguageResponse = { nativeLanguage?: string; languages?: NativeLanguageOption[]; error?: string };

export function useNativeLanguage() {
  const [nativeLanguage, setNativeLanguage] = useState("ru");
  const [languages, setLanguages] = useState<NativeLanguageOption[]>([]);
  const [savingLanguage, setSavingLanguage] = useState(false);
  const [languageSaved, setLanguageSaved] = useState(false);
  const [languageError, setLanguageError] = useState("");

  useEffect(() => {
    if (!languageSaved) return;
    const timeout = window.setTimeout(() => setLanguageSaved(false), 4000);
    return () => window.clearTimeout(timeout);
  }, [languageSaved]);

  const loadLanguages = useCallback(async (clearOnFailure = false) => {
    try {
      const response = await studyFetch("/api/settings/native-language", { cache: "no-store" });
      const data = await response.json() as LanguageResponse;
      if (!response.ok) throw new Error(data.error || "Could not load available languages.");
      setNativeLanguage(data.nativeLanguage || "ru");
      setLanguages(data.languages || []);
      setLanguageError("");
    } catch (reason) {
      if (clearOnFailure) setLanguages([]);
      setLanguageError(reason instanceof Error ? reason.message : "Could not load available languages.");
    }
  }, []);

  async function saveLanguage(code: string) {
    if (code === nativeLanguage) return;
    setSavingLanguage(true);
    setLanguageError("");
    setLanguageSaved(false);
    try {
      const response = await studyFetch("/api/settings/native-language", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nativeLanguage: code }),
      });
      const data = await response.json() as LanguageResponse;
      if (!response.ok) throw new Error(data.error || "Could not save native language.");
      setNativeLanguage(data.nativeLanguage || code);
      setLanguageSaved(true);
    } catch (reason) {
      setLanguageError(reason instanceof Error ? reason.message : "Could not save native language.");
    } finally {
      setSavingLanguage(false);
    }
  }

  return {
    loadLanguages,
    refreshLanguages: () => loadLanguages(true),
    field: { nativeLanguage, languages, savingLanguage, languageSaved, languageError, saveLanguage },
  };
}

export type NativeLanguageField = ReturnType<typeof useNativeLanguage>["field"];
