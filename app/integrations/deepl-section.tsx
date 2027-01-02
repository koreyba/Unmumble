import { clientLanguage } from "@/lib/learning-language";
import type { ReactNode } from "react";
import { useTranslate } from "@/app/components/interface-language";
import { Badge, Card, Notice } from "@/app/components/ui";
import { DeepLKeyForm, type DeepLKeyFormProps } from "./deepl-key-form";
import type { DeepLFeedback } from "./use-deepl-key";

export function KeyFeedback({ keyError, keyNotice, keyResult }: DeepLFeedback) {
  const t = useTranslate();
  if (!keyError && !keyNotice) return null;
  return (
    <div ref={keyResult} className="settings-key-result">
      {keyError && <Notice tone="danger">{t(keyError)}</Notice>}
      {keyNotice && <Notice tone="success">{t(keyNotice)}</Notice>}
    </div>
  );
}

type DeepLProps = DeepLKeyFormProps & Readonly<{ keyFeedback: ReactNode }>;

export function DeepLSection({ keyFeedback, ...props }: DeepLProps) {
  const t = useTranslate();
  const { focus, form: { integration, keySummary } } = props;
  const sourceText = integration?.source === "integrations"
    ? "settings.accountKey"
    : integration?.source === "default"
      ? "settings.defaultKey"
      : "settings.noKey";

  const connected = !focus && integration?.source === "default" ? "settings.connectedBeta" : "settings.connected";
  const badge = (
    <Badge tone={integration?.configured ? "success" : "neutral"}>
      {t(integration?.configured ? connected : "settings.disconnected")}
    </Badge>
  );
  const keyForm = <DeepLKeyForm {...props} />;

  if (focus) {
    return (
      <section className="settings-translation" aria-labelledby="translation-heading">
        <div className="settings-provider">
          <h3 id="translation-heading">DeepL</h3>
          {badge}
        </div>
        <p>{integration?.source === "default" ? t("settings.betaKey") : t(sourceText)}</p>
        <details className="key-details" open={!integration?.configured}
          onToggle={event => {
            if (event.currentTarget.open && integration?.configured) {
              event.currentTarget.scrollIntoView({ block: "nearest" });
            }
          }}
        >
          <summary ref={keySummary}>
            {integration?.source === "integrations" ? t("settings.manageKey") : t("settings.connectKey")}
          </summary>
          {keyForm}
          <p>{t("settings.encrypted")}</p>
        </details>
        {keyFeedback}
      </section>
    );
  }

  return (
    <Card as="section" aria-labelledby="deepl-title" className="settings-card" padded>
      <div className="settings-card__heading">
        <div>
          <p className="settings-card__label">{t("settings.translation")}</p>
          <h2 id="deepl-title">DeepL</h2>
          <p className="settings-card__text">{t(clientLanguage() === "en" ? "settings.translationHint" : "settings.nativePurpose")}</p>
        </div>
        {badge}
      </div>

      <p className="settings-card__source">{t(sourceText)}</p>
      {keyForm}
      <p className="settings-card__note">{t("settings.keySecurity")}</p>
    </Card>
  );
}
