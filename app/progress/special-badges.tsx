import { useRef, useState, type MouseEvent, type ReactNode } from "react";
import { useInterfaceLanguage, useTranslate } from "@/app/components/interface-language";
import { BottomSheet, Button, ChevronRightIcon, CloseIcon, IconButton } from "@/app/components/ui";
import { specialBadges, specialBadgeIds, type SpecialBadgeId, type SpecialGrant } from "@/lib/progress/special-badges";
import { SpecialAwards } from "./special-awards";
import { SpecialEmblem } from "./special-emblem";
import { useSpecialBadges } from "./use-special-badges";
import "./special-badges.css";

type Tile = { id: SpecialBadgeId; grants: SpecialGrant[] };
type Open = (event: MouseEvent<HTMLButtonElement>, id?: SpecialBadgeId) => void;

function collection(grants: SpecialGrant[]) {
  const earned = [...new Set(grants.map(grant => grant.badgeId))];
  const locked = specialBadgeIds.filter(id => !specialBadges[id].secret && !earned.includes(id));
  const tiles = [...earned, ...locked].map(id => ({ id, grants: grants.filter(grant => grant.badgeId === id) }));
  return { tiles, total: earned.length };
}

function badgeState(t: ReturnType<typeof useTranslate>, id: SpecialBadgeId, count: number) {
  if (!count) return t("special.locked");
  return specialBadges[id].counted ? t("special.count", { count }) : t("special.earned");
}

function BadgeTile({ tile: { id, grants }, open }: Readonly<{ tile: Tile; open: Open }>) {
  const t = useTranslate();
  const count = grants.length;
  const name = t("special." + id);
  const state = badgeState(t, id, count);
  return (
    <button className="special-tile" type="button" aria-label={name + " · " + state}
      data-badge={id} onClick={event => open(event, id)}>
      <SpecialEmblem id={id} count={count} />
      {name}
    </button>
  );
}

function BadgeDetail({ tile: { id, grants } }: Readonly<{ tile: Tile }>) {
  const t = useTranslate();
  const lang = useInterfaceLanguage()?.lang;
  const date = new Intl.DateTimeFormat(lang, { dateStyle: "medium" });
  return (
    <div className="special-detail">
      <SpecialEmblem id={id} count={grants.length} />
      <h2>{t("special." + id)}</h2>
      <p>{t("special.hint." + id)}</p>
      {!specialBadges[id].automatic && <p>{t("special.byOwner")}</p>}
      <strong>{badgeState(t, id, grants.length)}</strong>
      {grants.length > 0 && (
        <ul aria-label={t("special.dates")}>
          {grants.map(grant => (
            <li key={grant.grantId}><time dateTime={grant.awardedAt}>{date.format(new Date(grant.awardedAt))}</time></li>
          ))}
        </ul>
      )}
    </div>
  );
}

function CollectionSheet({ tiles, initial, close }: Readonly<{
  tiles: Tile[]; initial?: SpecialBadgeId; close: () => void;
}>) {
  const t = useTranslate();
  const [selected, setSelected] = useState(initial);
  const tile = tiles.find(item => item.id === selected);
  const body = useRef<HTMLDivElement>(null);
  const scroll = useRef(0);
  const show: Open = (event, id) => {
    const scroller = event.currentTarget.closest(".ui-sheet__body");
    scroll.current = scroller?.scrollTop ?? 0;
    setSelected(id);
    requestAnimationFrame(() => {
      if (scroller) scroller.scrollTop = 0;
      body.current?.querySelector("button")?.focus({ preventScroll: true });
    });
  };
  function back() {
    setSelected(undefined);
    requestAnimationFrame(() => {
      const scroller = body.current?.closest(".ui-sheet__body");
      if (scroller) scroller.scrollTop = scroll.current;
      body.current?.querySelector<HTMLButtonElement>(`[data-badge="${selected}"]`)?.focus({ preventScroll: true });
    });
  }
  return (
    <BottomSheet open onClose={close} label={tile ? t("special." + tile.id) : t("special.title")}>
      <div className="special-sheet" ref={body}>
        <header>
          {tile ? <Button variant="ghost" pill onClick={back}><ChevronRightIcon size={16} />{t("special.back")}</Button>
            : <h2>{t("special.title")}</h2>}
          <IconButton variant="ghost" pill label={t("common.close")} onClick={close}><CloseIcon /></IconButton>
        </header>
        {tile ? <BadgeDetail tile={tile} /> : (
          <div className="special-gallery">
            {tiles.map(item => <BadgeTile key={item.id} tile={item} open={show} />)}
          </div>
        )}
      </div>
    </BottomSheet>
  );
}

export function SpecialBadges({ children, accountId, visit }: Readonly<{
  children: ReactNode; accountId?: string; visit: number;
}>) {
  const t = useTranslate();
  const { data, failed, paused, reload } = useSpecialBadges(accountId, visit);
  const [sheet, setSheet] = useState<{ initial?: SpecialBadgeId }>();
  const open: Open = (event, initial) => {
    event.currentTarget.focus({ preventScroll: true });
    setSheet({ initial });
  };
  const { tiles, total } = collection(data?.grants ?? []);
  return (
    <>
      {accountId && data?.leaseId && data.pending.length > 0 && (
        <SpecialAwards key={data.leaseId} accountId={accountId} leaseId={data.leaseId} awards={data.pending}
          expires={data.expires} paused={paused} open={open} reload={reload} />
      )}
      {children}
      {failed && (
        <div className="special-strip">
          <p>{t("special.unavailable")}</p>
          <Button pill onClick={reload}>{t("repeat.retry")}</Button>
        </div>
      )}
      {data && (
        <section className="special-strip">
          <div>
            <h2>{t("special.title")} <span>{total}</span></h2>
            {!total && <p>{t("special.firstGoal")}</p>}
          </div>
          {total > 0 && (
            <div className="special-recent">
              {tiles.slice(0, Math.min(3, total)).map(tile => <BadgeTile key={tile.id} tile={tile} open={open} />)}
            </div>
          )}
          <Button pill variant="soft" onClick={event => open(event)}>
            {t(total ? "special.viewAll" : "special.explore")} <ChevronRightIcon size={16} />
          </Button>
        </section>
      )}
      {sheet && data && <CollectionSheet tiles={tiles} initial={sheet.initial} close={() => setSheet(undefined)} />}
    </>
  );
}
