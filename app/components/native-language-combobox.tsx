"use client";

import { useInterfaceLanguage, useTranslate } from "@/app/components/interface-language";
import { useMemo } from "react";
import { LanguagePicker } from "./language-picker";

export type NativeLanguageOption = { code: string; name: string; speechOnly?: boolean };

type Props = Readonly<{
  languages: NativeLanguageOption[];
  value: string;
  onSelect: (code: string) => void;
  disabled?: boolean;
  describedBy?: string;
}>;

export function NativeLanguageCombobox({ languages, value, onSelect, disabled = false, describedBy }: Props) {
  const t = useTranslate();
  const locale = useInterfaceLanguage()?.lang ?? "en";
  const options = useMemo(() => {
    // Keep the provider name searchable, even when the displayed name is translated.
    const names = locale !== "en" && typeof Intl.DisplayNames === "function"
      ? new Intl.DisplayNames([locale], { type: "language", fallback: "none" }) : null;
    const collator = new Intl.Collator(locale, { numeric: true });
    return languages.map(language => {
      let label = language.name;
      try {
        const name = names?.of(language.code);
        if (name) label = name.charAt(0).toLocaleUpperCase(locale) + name.slice(1);
      } catch { /* A provider code may not be a valid language tag. */ }
      return { code: language.code, label, alias: language.name, note: language.speechOnly ? t("settings.speechOnly") : undefined };
    }).sort((a, b) => collator.compare(a.label, b.label));
  }, [languages, locale, t]);
  return (
    <LanguagePicker
      options={options} value={value} onSelect={onSelect} disabled={disabled}
      label={t("settings.nativeLabel")} describedBy={describedBy}
      search={{
        locale, listLabel: t("settings.targetLanguages"), empty: t("settings.noLanguages"),
        placeholder: disabled ? t("settings.connectToChoose") : t("settings.searchLanguages"),
      }}
    />
  );
}
