import { clientLanguage } from "@/lib/learning-language";
import { useTranslate } from "@/app/components/interface-language";
import { NativeLanguageCombobox } from "@/app/components/native-language-combobox";
import { Card, CheckIcon } from "@/app/components/ui";
import type { NativeLanguageField } from "./use-native-language";

type NativeLanguageProps = Readonly<{
  focus: boolean;
  field: NativeLanguageField;
  busy: boolean;
  configured: boolean;
}>;

export function NativeLanguageSection({ focus, field, busy, configured }: NativeLanguageProps) {
  const t = useTranslate();
  const { nativeLanguage, languages, savingLanguage, languageSaved, languageError, saveLanguage } = field;
  const speechOnly = nativeLanguage?.split("-")[0].toLowerCase() === clientLanguage()
    || languages.some(item => item.code === nativeLanguage && item.speechOnly);
  const languageField = (
    <div className="native-language-field">
      <NativeLanguageCombobox
        describedBy={focus ? "native-purpose native-hint" : "native-hint"}
        disabled={savingLanguage || busy || languages.length === 0}
        languages={languages}
        onSelect={(code) => void saveLanguage(code)}
        value={nativeLanguage}
      />
      {savingLanguage && <output className="native-language-status">{t("settings.saving")}</output>}
      {languageSaved && !languageError && (
        <output className="settings-saved"><CheckIcon size={16} />{t("settings.savedLanguage")}</output>
      )}
      {languageError && <p className="native-language-error" role="alert">{t(languageError)}</p>}
      {!languageError && languages.length === 0 && (
        <p className="native-language-hint">
          {configured ? t("settings.languagesUnavailable") : t("settings.chooseHint")}
        </p>
      )}
      <p id="native-hint" className="native-language-hint">
        {t(speechOnly ? "settings.unsupportedTranslation" : "settings.translationsHint")}
      </p>
    </div>
  );

  if (focus) {
    return (
      <section className="settings-line" aria-labelledby="language-heading">
        <div>
          <h3 id="language-heading">{t("settings.nativeLanguage")}</h3>
          <p id="native-purpose">{t(speechOnly ? "settings.speechOnly" : "settings.nativePurpose")}</p>
        </div>
        {languageField}
      </section>
    );
  }

  return (
    <Card as="section" aria-labelledby="native-language-title" className="settings-card native-language-card" padded>
      <p className="settings-card__label">{t("settings.language")}</p>
      <h2 id="native-language-title">{t("settings.nativeLabel")}</h2>
      <p className="settings-card__text">{t("settings.nativePurpose")}</p>
      {languageField}
    </Card>
  );
}
