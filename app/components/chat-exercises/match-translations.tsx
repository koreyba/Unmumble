import { clientLanguage } from "@/lib/learning-language";
import { useState, type KeyboardEvent, type PointerEvent } from "react";
import { answerKey } from "@/lib/ai-chat/exercise/templates/model";
import { useTranslate } from "../interface-language";
import { Button, CheckIcon, ChipButton, CloseIcon, PlusIcon } from "../ui";
import type { TemplateProps } from "./session";
import { shuffled, useChipDrag } from "./use-chip-drag";

export function MatchTranslations({ rows }: TemplateProps) {
  const t = useTranslate();
  const [bank] = useState(() => shuffled(rows.map(row => ({id: row.index, word: answerKey(row.item)}))));
  const [selected, setSelected] = useState<number | null>(null);
  const [target, setTarget] = useState<number | null>(null);
  // Count occurrences so repeated translations still have one chip per answer.
  const placed = rows.map(row => row.value);
  const used = bank.map(({ word }) => {
    const i = placed.indexOf(word);
    if (i === -1) return false;
    placed.splice(i, 1);
    return true;
  });

  function resetChoice() {
    setSelected(null);
    setTarget(null);
  }

  function place(chip: number, position: number) {
    const row = rows[position];
    if (!row || row.mark === "yes" || used[chip]) return;
    resetChoice();
    row.answer(bank[chip].word);
  }

  function hit(root: HTMLDivElement, event: PointerEvent) {
    const el = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-drop-row]");
    if (!el || !root.contains(el)) return null;
    const index = Number(el.dataset.dropRow);
    return rows[index]?.mark === "yes" ? null : index;
  }

  const { root, lift, cancelDrag, bind } = useChipDrag(hit, place, resetChoice);

  function handleKey(event: KeyboardEvent) {
    if (event.key === "Escape") { cancelDrag(); resetChoice(); }
  }

  return (
    <div className="exercise-matching" ref={root}>
      <ol className="exercise-rows" start={rows[0].index + 1}>
        {rows.map(({index, item, mark, value, extras, answer}, i) => (
          <li key={index} data-drop-row={i}>
            <span className="exercise-index" aria-hidden="true" data-mark={mark}>{index + 1}</span>
            <div className="exercise-pair">
              <span lang={clientLanguage()}>{item.prompt}</span>
              <Button className="exercise-target" size="sm" disabled={mark === "yes"}
                onKeyDown={handleKey}
                aria-label={[item.prompt, value || t("exercise.match-translations"),
                  mark && t(mark === "yes" ? "exercise.correct" : "exercise.retry"),
                  value && mark !== "yes" && selected === null && t("trainer.clear")].filter(Boolean).join(" — ")}
                aria-pressed={target === i} data-over={lift?.over === i || undefined}
                data-filled={!!value || undefined} data-mark={mark} onClick={() => {
                  if (selected !== null) place(selected, i);
                  else if (value) { resetChoice(); answer(""); }
                  else setTarget(target === i ? null : i);
                }}>
                {value ? <>{value}{mark === "yes" ? <CheckIcon size={15} /> : <CloseIcon size={15} />}</>
                  : <PlusIcon size={16} strokeWidth={2} />}
              </Button>
            </div>
            {extras}
          </li>
        ))}
      </ol>
      <div className="exercise-bank">
        {bank.map(({ id, word }, i) => (
          <ChipButton key={id} disabled={used[i]} active={selected === i}
            onKeyDown={handleKey}
            {...bind(i, () => {
              if (target !== null) place(i, target);
              else setSelected(selected === i ? null : i);
            })}>{word}</ChipButton>
        ))}
      </div>
      {lift && <span className="exercise-lift" aria-hidden="true"
        style={{left:lift.x, top:lift.y}}>{bank[lift.chip].word}</span>}
    </div>
  );
}
