import { useTranslate } from "@/app/components/interface-language";
import { ChipButton, InfoPopover, Notice, SettingsIcon, Switch } from "@/app/components/ui";
import { LEARNED_INTERVAL_DAYS } from "@/lib/vocabulary/contracts";
import type { ReviewFilter } from "./review-list";

export function ReviewToolbar({
  preview, openHelpId, setOpenHelpId, filter, setFilter, strugglingCount,
  autoMove, controlsDisabled, changeAutoMove, autoMoveError, clearError,
}: {
  preview: boolean;
  openHelpId: string | null;
  setOpenHelpId: (id: string | null) => void;
  filter: ReviewFilter;
  setFilter: (filter: ReviewFilter) => void;
  strugglingCount: number;
  autoMove: boolean;
  controlsDisabled: boolean;
  changeAutoMove: (value: boolean) => Promise<void>;
  autoMoveError: boolean;
  clearError: () => void;
}) {
  const t = useTranslate();
  return (
    <div className="repeat-toolbar" aria-hidden={preview || undefined} inert={preview}>
      <div className="repeat-hint-wrap">
        <p className="repeat-hint">{t("repeat.hint")}</p>
        <InfoPopover
          label={t("repeat.howItWorksTitle")}
          onOpenChange={(open) => setOpenHelpId(open ? "overview" : null)}
          open={openHelpId === "overview"}
          title={t("repeat.howItWorksTitle")}
        >
          {t("repeat.howItWorksBody")}
        </InfoPopover>
      </div>
      <div className="repeat-controls">
        <div className="repeat-filters" role="group" aria-label={t("practice.review")}>
          <ChipButton active={filter === "all"} onClick={() => setFilter("all")}>
            {t("trainer.all")}
          </ChipButton>
          <ChipButton
            active={filter === "struggling"}
            count={strugglingCount}
            onClick={() => setFilter("struggling")}
            title={t("repeat.strugglingHint")}
          >
            {t("repeat.problematic")}
          </ChipButton>
          <InfoPopover
            align="end"
            label={t("repeat.problematic")}
            onOpenChange={(open) => setOpenHelpId(open ? "struggling" : null)}
            open={openHelpId === "struggling"}
            title={t("repeat.problematic")}
          >
            {t("repeat.strugglingHint")}
          </InfoPopover>
        </div>
        <InfoPopover
          align="end"
          control={(
            <>
              <Switch
                checked={autoMove}
                disabled={controlsDisabled}
                onCheckedChange={(checked) => void changeAutoMove(checked)}
              >
                {t("repeat.autoMove")}
              </Switch>
              {autoMoveError && <Notice tone="danger">{t("repeat.autoMoveError")}</Notice>}
            </>
          )}
          icon={<SettingsIcon />}
          label={t("repeat.settings")}
          onOpenChange={(open) => {
            setOpenHelpId(open ? "settings" : null);
            clearError();
          }}
          open={openHelpId === "settings"}
          title={t("repeat.settings")}
        >
          {t("repeat.autoMoveHint", { days: LEARNED_INTERVAL_DAYS })}
        </InfoPopover>
      </div>
    </div>
  );
}
