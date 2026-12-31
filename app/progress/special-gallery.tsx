import type { MouseEventHandler, ReactNode, Ref } from "react";
import { useTranslate } from "@/app/components/interface-language";
import { BottomSheet, Button, CheckIcon, ChevronRightIcon, CloseIcon, IconButton } from "@/app/components/ui";
import { specialBadges, type SpecialBadgeId } from "@/lib/progress/special-badges";
import { SpecialBadgeArt } from "./special-art";
import { SpecialEmblem } from "./special-emblem";
import "./special-gallery.css";

export function badgeState(t: ReturnType<typeof useTranslate>, id: SpecialBadgeId, count: number) {
  if (!count) return t("special.locked");
  return specialBadges[id].counted ? t("special.count", { count }) : t("special.earned");
}

export function BadgeTile({ id, count, onClick, picker, disabled, showHint }: Readonly<{
  id: SpecialBadgeId; count: number; onClick: MouseEventHandler<HTMLButtonElement>;
  picker?: boolean; disabled?: boolean; showHint?: boolean;
}>) {
  const t = useTranslate();
  const name = t("special." + id);
  const owned = picker && count > 0 && !specialBadges[id].counted;
  return (
    <button className="special-tile" type="button" disabled={owned || disabled} data-badge={id}
      title={showHint ? t("special.hint." + id) : undefined}
      aria-label={picker && !count ? name : name + " · " + badgeState(t, id, count)} onClick={onClick}>
      {picker && (!count || owned) ? (
        <span className="special-emblem" aria-hidden="true">
          <SpecialBadgeArt id={id} />
          {owned && <b><CheckIcon size={14} /></b>}
        </span>
      ) : <SpecialEmblem id={id} count={count} />}
      {name}
    </button>
  );
}

export function BadgeSheet({ title, back, close, children, panelRef }: Readonly<{
  title: string; back?: () => void; close: () => void; children: ReactNode; panelRef?: Ref<HTMLDivElement>;
}>) {
  const t = useTranslate();
  return (
    <BottomSheet open onClose={close} label={title}>
      <div className="special-sheet" ref={panelRef}>
        <header>
          {back ? <Button variant="ghost" pill onClick={back}><ChevronRightIcon size={16} />{t("special.back")}</Button>
            : <h2>{title}</h2>}
          <IconButton variant="ghost" pill label={t("common.close")} onClick={close}><CloseIcon /></IconButton>
        </header>
        {children}
      </div>
    </BottomSheet>
  );
}
