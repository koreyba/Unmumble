import { specialBadges, type SpecialBadgeId } from "@/lib/progress/special-badges";
import { SpecialBadgeArt } from "./special-art";

export function SpecialEmblem({ id, count }: Readonly<{ id: SpecialBadgeId; count: number }>) {
  return (
    <span className="special-emblem" aria-hidden="true" data-locked={!count || undefined}>
      <SpecialBadgeArt id={id} />
      {count === 0 ? (
        <b><svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7">
          <rect x="3" y="7" width="10" height="8" rx="2" />
          <path d="M5 7V4a3 3 0 0 1 6 0v3" />
        </svg></b>
      ) : specialBadges[id].counted && <b>×{count}</b>}
    </span>
  );
}
