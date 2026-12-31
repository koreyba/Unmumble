import { useTranslate } from "@/app/components/interface-language";
import { Button, Field, TextInput } from "@/app/components/ui";
import { SharedDemoNotice } from "./account-section";
import type { DeepLForm } from "./use-deepl-key";

export type DeepLKeyFormProps = Readonly<{
  focus: boolean;
  accountId: string;
  savingLanguage: boolean;
  form: DeepLForm;
}>;

export function DeepLKeyForm({ focus, accountId, savingLanguage, form }: DeepLKeyFormProps) {
  const t = useTranslate();
  const { integration, key, busy, setKey, saveKey, removeKey } = form;
  const personal = integration?.source === "integrations";
  const shared = integration?.source === "default";
  const placeholder = !focus && personal ? "settings.replacementKey"
    : !focus && shared ? "settings.overrideHint"
    : "settings.pasteKey";

  return (
    <form className="settings-card__form" onSubmit={event => {
      event.preventDefault();
      if (!busy && !savingLanguage) void saveKey();
    }}>
      <SharedDemoNotice accountId={accountId} />
      <Field
        htmlFor="deepl-key"
        label={shared ? t("settings.optionalKey") : t("settings.key")}
      >
        <TextInput
          autoComplete="new-password"
          id="deepl-key"
          disabled={busy}
          onChange={(event) => setKey(event.target.value)}
          placeholder={t(placeholder)}
          type="password"
          value={key}
        />
      </Field>
      <div className="settings-card__actions">
        <Button disabled={savingLanguage || !key.trim()} loading={busy} type="submit" variant="primary">
          {personal ? t("settings.replace") : t("settings.save")}
        </Button>
        {personal && (
          <Button disabled={busy || savingLanguage} onClick={() => void removeKey()} quietDanger>
            {t("settings.delete")}
          </Button>
        )}
      </div>
    </form>
  );
}
