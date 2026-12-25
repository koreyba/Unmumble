import { useTranslate } from "@/app/components/interface-language";
import { cx, InfoPopover, PlayIcon } from "@/app/components/ui";
import type { PracticeRating, ReviewBoardItem, ReviewNewItem } from "@/lib/vocabulary/spaced-repetition";
import { buildTrainerHref } from "./model";
import { PhraseSpeakButton } from "./phrase-speak-button";
import { FIRST_REVIEW_RATING, formatDue, ratingOptions } from "./repeat-format";
import type { SpeakablePhrase } from "./use-phrase-speech";

export function RepeatRow({
  item,
  evaluatedAt,
  showStrugglingFlag,
  showDueDate,
  busy,
  restored,
  revealed,
  contextOpen,
  helpOpen,
  onAddToLearned,
  onHelpOpenChange,
  onToggleReveal,
  onToggleContext,
  onRate,
  onOpenHistory,
  onPrepareOpen,
  onSpeak,
  speaking = false,
  timeZone,
}: Readonly<{
  item: ReviewBoardItem | ReviewNewItem;
  evaluatedAt: string;
  showStrugglingFlag: boolean;
  showDueDate: boolean;
  busy: boolean;
  restored: boolean;
  revealed: boolean;
  contextOpen: boolean;
  helpOpen: boolean;
  onAddToLearned?: () => void;
  onHelpOpenChange: (open: boolean) => void;
  onToggleReveal: () => void;
  onToggleContext: () => void;
  onRate: (rating: PracticeRating) => void;
  onOpenHistory?: () => void;
  onPrepareOpen?: () => void;
  onSpeak?: (phrase: SpeakablePhrase) => void;
  speaking?: boolean;
  timeZone?: string;
}>) {
  const t = useTranslate();
  const { practice } = item;
  const answerId = `repeat-answer-${item.phraseId}`;
  const contextId = `repeat-context-${item.phraseId}`;
  return (
    <article
      className={cx("repeat-row", !practice && "repeat-row--new", restored && "is-just-landed")}
      data-phrase-id={item.phraseId}
    >
      <a
        aria-label={`${t("phrase.open")}: ${item.text}`}
        className="ui-button ui-button--soft ui-button--icon ui-button--sm ui-button--pill phrase-row__play repeat-row__play"
        href={buildTrainerHref(item.phraseId, item.text, true)}
        onClick={() => onPrepareOpen?.()}
      >
        <PlayIcon size={14} />
      </a>

      <div className="repeat-row__body">
        <div className="repeat-row__heading">
          <div className="repeat-row__term">
            <span className="repeat-row__text" lang="en">{item.text}</span>
            {onSpeak && (
              <PhraseSpeakButton
                onClick={() => onSpeak({ id: item.phraseId, text: item.text })}
                speaking={speaking}
                text={item.text}
              />
            )}
          </div>
          {showStrugglingFlag && (
            <span className="repeat-row__flag" title={t("repeat.strugglingHint")}>
              <span aria-hidden="true" className="repeat-dot" data-rating="again" />
              {t("repeat.problematic")}
            </span>
          )}
          {showDueDate && practice && (
            <span className="repeat-row__due">{formatDue(t, practice.nextReviewAt, evaluatedAt, timeZone, 1)}</span>
          )}
        </div>

        {practice?.lastErrorContext && (
          <p className="repeat-row__note">{practice.lastErrorContext}</p>
        )}

        {contextOpen && (
          <p
            className={cx("repeat-row__context repeat-row__context--standalone", !item.context && "is-empty")}
            id={contextId}
            lang={item.context ? "en" : undefined}
          >
            {item.context || t("repeat.noContext")}
          </p>
        )}

        {revealed && (
          <div className="repeat-row__answer" id={answerId}>
            <p className="repeat-row__translation">
              {item.translation || t("repeat.noTranslation")}
            </p>
            {item.context && !contextOpen && <p className="repeat-row__context" lang="en">{item.context}</p>}
            {practice && <div className="repeat-row__ratings-wrap">
              <div className="repeat-row__ratings" role="group" aria-label={`${t("practice.review")}: ${item.text}`}>
                {ratingOptions.map((option) => {
                  const days = item.nextDays?.[option.value];
                  return (
                    <button
                      className="repeat-rating-btn"
                      data-rating={option.value}
                      disabled={busy}
                      key={option.value}
                      onClick={() => onRate(option.value)}
                      title={t(option.hint)}
                      type="button"
                    >
                      <span>{t(option.label)}</span>
                      {typeof days === "number" && (
                        <span className="repeat-rating-btn__days">{t("repeat.daysShort", { count: days })}</span>
                      )}
                    </button>
                  );
                })}
              </div>
              <InfoPopover
                align="end"
                label={`${t("practice.review")} — ${item.text}`}
                onOpenChange={onHelpOpenChange}
                open={helpOpen}
                title={t("practice.review")}
              >
                <span className="repeat-rating-legend">
                  {ratingOptions.map((option) => (
                    <span className="repeat-rating-legend__row" key={option.value}>
                      <strong>{t(option.label)}</strong>
                      {" — "}
                      {t(option.hint)}
                    </span>
                  ))}
                </span>
              </InfoPopover>
            </div>}
          </div>
        )}

        <div className="repeat-row__actions">
          <button
            aria-controls={revealed ? answerId : undefined}
            aria-expanded={revealed}
            className="repeat-link-btn"
            data-primary="true"
            onClick={onToggleReveal}
            type="button"
          >
            {t(revealed ? "trainer.hideTranslation" : "repeat.showTranslation")}
          </button>
          <span aria-hidden="true" className="repeat-row__sep">·</span>
          <button
            aria-controls={contextOpen ? contextId : undefined}
            aria-expanded={contextOpen}
            className="repeat-link-btn"
            onClick={onToggleContext}
            type="button"
          >
            {t(contextOpen ? "repeat.hideContext" : "repeat.showContext")}
          </button>
          {onOpenHistory && (
            <>
              <span aria-hidden="true" className="repeat-row__sep">·</span>
              <button className="repeat-link-btn" onClick={onOpenHistory} type="button">
                {t("repeat.history")}
              </button>
            </>
          )}
        </div>
      </div>

      {!practice && (
        <div className="repeat-row__schedule">
          <button
            aria-label={`${t("repeat.addToReview")}: ${item.text}`}
            className="repeat-rating-btn"
            disabled={busy}
            onClick={() => onRate(FIRST_REVIEW_RATING)}
            type="button"
          >
            {t("repeat.addToReview")}
          </button>
          {onAddToLearned && (
            <button
              aria-label={`${t("repeat.addToLearned")}: ${item.text}`}
              className="repeat-rating-btn"
              disabled={busy}
              onClick={onAddToLearned}
              type="button"
            >
              {t("repeat.addToLearned")}
            </button>
          )}
        </div>
      )}
    </article>
  );
}
