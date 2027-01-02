import { clientLanguage } from "@/lib/learning-language";
import { useState, type PointerEvent } from "react";
import { correct, orderedParts, responseText, type ExerciseItem } from "@/lib/ai-chat/exercise/templates/model";
import { useTranslate } from "../interface-language";
import { ChipButton } from "../ui";
import type { Question, TemplateProps } from "./session";
import { shuffled, useChipDrag } from "./use-chip-drag";
import { useSentenceMotion } from "./use-sentence-motion";

type Sentence = Extract<ExerciseItem, { parts: string[] }>;
const RETURN_TO_BANK = -1;

function initialBank(item: Sentence) {
  // IDs keep separate occurrences of the same word independently movable.
  const ids = item.parts.map((_, i) => i);
  for (let i = 0; i < 8; i++) {
    const order = shuffled(ids);
    if (!correct(item, responseText(item, order))) return order;
  }
  return ids.reverse();
}

function destination(root: HTMLDivElement, event: PointerEvent) {
  const {clientX: x, clientY: y} = event;
  const hit = document.elementFromPoint(x, y);
  if (!hit || !root.contains(hit)) return null;
  if (hit.closest(".sentence-bank")) return RETURN_TO_BANK;
  const tray = hit.closest(".sentence-tray");
  if (!tray) return null;
  // Find the insertion point in reading order, including wrapped lines.
  const buttons = [...tray.querySelectorAll("button")];
  const before = buttons.findIndex(button => {
    const rect = button.getBoundingClientRect();
    return y < rect.top - 4 || (y <= rect.bottom + 4 && x < rect.left + rect.width / 2);
  });
  return before < 0 ? buttons.length : before;
}

function SentenceBoard({row, item}: Readonly<{row: Question; item: Sentence}>) {
  const t = useTranslate();
  const [bank] = useState(() => initialBank(item));
  const order = row.order ?? [];
  const chosen = orderedParts(item, order, row.mark === "yes");
  const { root, lift, cancelDrag, bind } = useChipDrag(destination, place);
  const capturePositions = useSentenceMotion(root, row.order);

  function place(id: number, position: number) {
    const previous = order.indexOf(id);
    if (previous < 0 && position === RETURN_TO_BANK) return;
    const next = order.filter(part => part !== id);
    if (position !== RETURN_TO_BANK) {
      // Removing an earlier chip shifts the insertion point one slot left.
      const offset = previous >= 0 && previous < position ? 1 : 0;
      if (previous === position - offset) return;
      next.splice(position - offset, 0, id);
    }
    capturePositions(id);
    row.answer(next);
  }

  const over = lift?.over;
  let feedback = t(order.length ? "exercise.reorder" : "exercise.assemble");
  if (row.mark === "no") feedback = item.hint || t("exercise.retry");
  if (row.mark === "yes") feedback = "✓ " + t("exercise.correct") + " · " + row.value;

  function edge(index: number) {
    if (over === index) return "before";
    if (over === order.length && index === order.length - 1) return "after";
  }

  return (
    <div className="sentence-builder" ref={root}>
      <div className="sentence-prompt" dir="auto">{item.prompt}</div>
      <fieldset className="sentence-tray" lang={clientLanguage()} aria-label={item.prompt}
        data-mark={row.mark} data-over={over != null && over >= 0 || undefined}>
        {order.map((id, i) => (
          <ChipButton key={id} data-piece={id}
            data-edge={edge(i)}
            onKeyDown={event => { if (event.key === "Escape") cancelDrag(); }}
            {...bind(id, () => place(id, RETURN_TO_BANK))}>{chosen[i]}</ChipButton>
        ))}
        {row.value && <span className="sentence-end">{item.end}</span>}
      </fieldset>
      <output className="sentence-feedback" data-mark={row.mark}>{feedback}</output>
      <div className="sentence-bank" lang={clientLanguage()} data-over={over === RETURN_TO_BANK || undefined}>
        {bank.map(id => (
          <ChipButton key={id} data-piece={id} disabled={order.includes(id)}
            onKeyDown={event => { if (event.key === "Escape") cancelDrag(); }}
            {...bind(id, () => place(id, order.length))}>{item.parts[id]}</ChipButton>
        ))}
      </div>
      {lift && <span className="exercise-lift" lang={clientLanguage()} aria-hidden="true"
        style={{left:lift.x, top:lift.y}}>{item.parts[lift.chip]}</span>}
    </div>
  );
}

export function BuildSentence({rows}: TemplateProps) {
  const row = rows[0];
  return "parts" in row.item ? <SentenceBoard row={row} item={row.item} /> : null;
}
