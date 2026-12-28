import { useState, type PointerEvent } from "react";
import { answerKey, correct } from "@/lib/ai-chat/exercise/templates/model";
import { useTranslate } from "../interface-language";
import type { TemplateProps } from "./session";
import { shuffled, useChipDrag } from "./use-chip-drag";

export function MatchTranslations({ rows }: TemplateProps) {
  const t = useTranslate();
  const [bank] = useState(() => shuffled(rows.map(row => answerKey(row.item))));
  const [selected, setSelected] = useState<number | null>(null);
  const [target, setTarget] = useState<number | null>(null);
  const [miss, setMiss] = useState<number | null>(null);
  // Count occurrences so repeated translations still have one chip per answer.
  const remaining = rows.filter(row => row.mark !== "yes").map(row => answerKey(row.item));
  const used = bank.map(word => {
    const i = remaining.indexOf(word);
    if (i === -1) return true;
    remaining.splice(i, 1);
    return false;
  });

  function resetChoice() {
    setSelected(null);
    setTarget(null);
    setMiss(null);
  }

  function place(chip: number, position: number) {
    const row = rows[position];
    if (!row || row.mark === "yes" || used[chip]) return;
    resetChoice();
    if (correct(row.item, bank[chip])) row.answer(answerKey(row.item));
    else setMiss(position);
  }

  function hit(root: HTMLDivElement, event: PointerEvent) {
    const el = document.elementFromPoint(event.clientX, event.clientY)?.closest("[data-drop-row]");
    if (!el || !root.contains(el)) return null;
    const index = Number(el.getAttribute("data-drop-row"));
    return rows[index]?.mark === "yes" ? null : index;
  }

  const { root, lift, cancelDrag, bind } = useChipDrag(hit, place, resetChoice);

  return (
    <div className="exercise-matching" ref={root} onKeyDown={event => {
      if (event.key === "Escape") { cancelDrag(); resetChoice(); }
    }}>
      <ol className="exercise-rows" start={rows[0].index + 1}>
        {rows.map(({index, item, mark, value}, i) => (
          <li key={index} data-drop-row={i}>
            <div className="exercise-pair">
              <span lang="en">{item.prompt}</span>
              <button type="button" className="exercise-target" disabled={mark === "yes"}
                aria-label={`${item.prompt} — ${value || t("exercise.match-translations")}`}
                aria-pressed={target === i} data-over={lift?.over === i || undefined}
                data-mark={miss === i ? "no" : mark} onClick={() => {
                  if (selected !== null) place(selected, i);
                  else { setMiss(null); setTarget(target === i ? null : i); }
                }}>
                {value ? "✓ " + value : miss === i ? t("exercise.retry") : target === i ? "↓" : "—"}
              </button>
            </div>
          </li>
        ))}
      </ol>
      <div className="exercise-bank">
        {bank.map((word, i) => (
          <button type="button" key={i} disabled={used[i]} aria-pressed={selected === i}
            {...bind(i, () => {
              if (target !== null) place(i, target);
              else { setMiss(null); setSelected(selected === i ? null : i); }
            })}>{word}</button>
        ))}
      </div>
      {lift && <span className="exercise-lift" aria-hidden="true"
        style={{left:lift.x, top:lift.y}}>{bank[lift.chip]}</span>}
    </div>
  );
}
