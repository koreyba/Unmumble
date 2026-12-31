import { useEffect, useRef, useState, type MouseEvent } from "react";
import { useTranslate } from "@/app/components/interface-language";
import { Button, CloseIcon, IconButton } from "@/app/components/ui";
import { specialBadges, type BadgeAward, type SpecialBadgeId } from "@/lib/progress/special-badges";
import { SpecialEmblem } from "./special-emblem";
import { acknowledge } from "./use-special-badges";

function visible(panel: HTMLElement) {
  if (document.visibilityState !== "visible") return false;
  const { top, left, height, width } = panel.getBoundingClientRect();
  return panel.contains(document.elementFromPoint(left + width / 2, top + height / 2));
}

export function SpecialAwards({ accountId, leaseId, awards, expires, paused, open, reload }: {
  accountId: string; leaseId: string; awards: BadgeAward[]; expires: number; paused: boolean;
  open: (event: MouseEvent<HTMLButtonElement>, id: SpecialBadgeId) => void;
  reload: () => void;
}) {
  const t = useTranslate();
  const panel = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const [displayed, setDisplayed] = useState(0);
  const award = awards[index];
  const many = awards.length > 1;

  useEffect(() => {
    if (paused || !award || (!many && displayed)) return;
    let timer: number;
    function advance() {
      const element = panel.current;
      if (!element || !visible(element)) {
        timer = window.setTimeout(advance, 300);
        return;
      }
      if (displayed > index) {
        // Keep the detail button stable while a keyboard user is on it.
        if (element.querySelector(":focus-visible")) timer = window.setTimeout(advance, 300);
        else setIndex(index + 1);
      } else if (Date.now() >= expires) {
        reload();
      } else {
        setDisplayed(index + 1);
        void acknowledge(accountId, leaseId, award.grantId).then(status => {
          if (status === 409) reload();
        });
      }
    }
    // The card must reach the screen. A preload, a covered sheet or an
    // unmounted route never consumes an unseen award.
    timer = window.setTimeout(advance, displayed > index ? 2000 : 100);
    return () => window.clearTimeout(timer);
  }, [accountId, award, displayed, expires, index, leaseId, many, paused, reload]);

  if (index < 0) return null;
  const title = award && t(award.count > 1 ? "special.again" : "special.unlocked", { badge: t("special." + award.badgeId) });
  const result = many ? t("special.batch", { count: awards.length }) : title;
  const unique = [...new Set(awards.map(item => item.badgeId))];
  return (
    <div className="special-awards" ref={panel}>
      <span className="special-announcement" role="status">{displayed > 0 && result}</span>
      {award ? (
        <>
          <div className="special-stage" key={award.grantId} data-show={displayed > index}>
            <SpecialEmblem id={award.badgeId} count={award.count} />
          </div>
          <div className="special-message">
            {many && <p>{index + 1} / {awards.length}</p>}
            <strong>{title}</strong>
            {specialBadges[award.badgeId].counted && <p>{t("special.count", { count: award.count })}</p>}
          </div>
          <Button pill onClick={event => open(event, award.badgeId)}>{t("special.view")}</Button>
        </>
      ) : (
        <>
          <strong>{result}</strong>
          <div className="special-summary">
            {unique.map(id => (
              <button type="button" key={id} aria-label={t("special." + id)} onClick={event => open(event, id)}>
                <SpecialEmblem id={id} count={awards.findLast(item => item.badgeId === id)!.count} />
              </button>
            ))}
          </div>
        </>
      )}
      <IconButton pill variant="ghost" label={t("common.close")} onClick={() => setIndex(-1)}><CloseIcon /></IconButton>
    </div>
  );
}
