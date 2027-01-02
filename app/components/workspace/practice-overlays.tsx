import { clientLanguage } from "@/lib/learning-language";
import type { CSSProperties } from "react";
import { PlayIcon } from "@/app/components/ui";
import { phraseDetail } from "./model";
import type { usePracticeMotion } from "./use-practice-motion";
import type { useWorkspaceGestures } from "./use-workspace-gestures";

export function PracticeOverlays({ motion, gestures }: {
  motion: ReturnType<typeof usePracticeMotion>;
  gestures: ReturnType<typeof useWorkspaceGestures>;
}) {
  const { flyPill, deleteGhosts } = motion;
  const { drag, previewRef } = gestures;
  const dragDetail = drag ? phraseDetail(drag.phrase) : "";
  return (
    <>
      <div
        aria-hidden="true"
        className="practice-drag-card"
        data-active={drag ? true : undefined}
        data-compact={drag && drag.zone !== "list" ? drag.zone : undefined}
        data-ready={drag?.target?.kind === "tab" || drag?.target?.kind === "bucket" ? true : undefined}
        ref={previewRef}
      >
        <span className="practice-drag-card__play">
          <PlayIcon size={14} />
        </span>
        <div className="practice-drag-card__body">
          <span className="practice-drag-preview" lang={clientLanguage()}>
            {drag?.phrase.text}
          </span>
          {dragDetail && (
            <span className="practice-drag-card__sub">
              {dragDetail}
            </span>
          )}
        </div>
      </div>
      {flyPill && (
        <span
          aria-hidden="true"
          className="practice-fly-pill"
          key={flyPill.key}
          lang={clientLanguage()}
          style={{
            "--fly-from-x": `${flyPill.fromX}px`,
            "--fly-from-y": `${flyPill.fromY}px`,
            "--fly-to-x": `${flyPill.toX}px`,
            "--fly-to-y": `${flyPill.toY}px`,
          } as CSSProperties}
        >
          {flyPill.text}
        </span>
      )}
      {deleteGhosts.map((ghost) => (
        <div
          aria-hidden="true"
          className="practice-delete-ghost"
          data-kind={ghost.kind && ghost.kind !== "delete" ? ghost.kind : undefined}
          data-swiped={ghost.fromX !== 0 ? true : undefined}
          key={ghost.key}
          style={{
            top: `${ghost.top}px`,
            left: `${ghost.left}px`,
            width: `${ghost.width}px`,
            minHeight: `${ghost.height}px`,
            "--delete-from-x": `${ghost.fromX}px`,
          } as CSSProperties}
        >
          <span className="practice-delete-ghost__play">
            <PlayIcon size={14} />
          </span>
          <div className="practice-delete-ghost__body">
            <span className="practice-delete-ghost__text" lang={clientLanguage()}>{ghost.text}</span>
            {ghost.sub && <span className="practice-delete-ghost__sub">{ghost.sub}</span>}
          </div>
        </div>
      ))}
    </>
  );
}
