import { clientLanguage } from "@/lib/learning-language";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useTranslate } from "@/app/components/interface-language";
import { BottomSheet, Button, Field, TextArea } from "@/app/components/ui";
import { VOCABULARY_LIMITS } from "@/lib/vocabulary/contracts";
import { translationKey } from "@/lib/vocabulary/card-match";
import type { Phrase } from "./model";

export type PhraseEdit = Pick<Phrase, "text" | "translation">;

function clean(value: string) {
  return value.normalize("NFC").trim().replace(/\s+/gu, " ");
}

export function PhraseEditor({ phrase, adding = false, renderTranslationGuide, onSave, onClose }: Readonly<{
  phrase: Phrase;
  adding?: boolean;
  renderTranslationGuide?: (fill: (value: string) => void) => ReactNode;
  onSave: (edit: PhraseEdit) => Promise<void>;
  onClose: () => void;
}>) {
  const t = useTranslate();
  const form = useRef<HTMLFormElement>(null);
  const [text, setText] = useState(phrase.text);
  const [translation, setTranslation] = useState(adding ? "" : phrase.translation);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const edit = { text: clean(text), translation: clean(translation) };
  const renamed = edit.text !== clean(phrase.text);
  const changed = renamed || edit.translation !== clean(phrase.translation);
  const validTranslation = edit.translation ? Boolean(translationKey(edit.translation)) : !adding;
  const canSave = !saving && edit.text && (adding || changed) && validTranslation;

  useEffect(() => {
    form.current?.querySelector<HTMLTextAreaElement>("textarea:not([readonly])")?.focus({ preventScroll: true });
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!canSave) return;
    setSaving(true);
    setError("");
    try {
      await onSave(edit);
      onClose();
    } catch (reason) {
      setSaving(false);
      setError(reason instanceof Error ? reason.message : "phrase.editError");
    }
  }

  return (
    <BottomSheet
      data-tour="editor-sheet"
      open
      onClose={() => { if (!saving) onClose(); }}
      title={t(adding ? "phrase.addTranslation" : "phrase.edit")}
      subtitle={adding ? <span lang={clientLanguage()}>{phrase.text}</span> : undefined}
    >
      <form
        className="phrase-editor"
        ref={form}
        onChange={() => setError("")}
        onSubmit={submit}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.nativeEvent.isComposing || !(event.target instanceof HTMLTextAreaElement)) return;
          event.preventDefault();
          event.currentTarget.requestSubmit();
        }}
      >
        {!adding && (
          <Field htmlFor="edit-text" label={t("practice.phrase")}
            hint={renamed && phrase.sourceType !== "custom" ? t("phrase.personalCopy") : undefined}>
            <TextArea
              id="edit-text" lang={clientLanguage()} rows={1} required readOnly={saving || Boolean(renderTranslationGuide)}
              maxLength={VOCABULARY_LIMITS.entryTextCharacters}
              onChange={(event) => setText(event.target.value)} value={text}
            />
          </Field>
        )}
        <Field htmlFor="edit-translation" label={t("settings.translation")}>
          <TextArea
            id="edit-translation" rows={1} readOnly={saving} required={adding}
            data-tour="phrase-translation"
            maxLength={VOCABULARY_LIMITS.meaningCharacters}
            onChange={(event) => setTranslation(event.target.value)} value={translation}
          />
        </Field>
        {error && <p className="ui-field__error" role="alert">{t(error)}</p>}
        <div className="ui-sheet__actions">
          <Button disabled={saving} onClick={onClose}>{t("chat.cancel")}</Button>
          <Button data-tour="phrase-save" type="submit" variant="primary" loading={saving} disabled={!canSave}>{t("phrase.save")}</Button>
        </div>
      </form>
      {renderTranslationGuide?.(setTranslation)}
    </BottomSheet>
  );
}
