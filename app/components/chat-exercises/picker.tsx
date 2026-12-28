import { useState } from "react";
import { AI_CHAT_MESSAGE_MAX_CHARACTERS } from "@/lib/ai-chat/contracts";
import { templateIds } from "@/lib/ai-chat/exercise/templates/contract";
import { useTranslate } from "../interface-language";
import { ExerciseIcon } from "../ai-chat-icons";
import { BottomSheet, Button, IconButton } from "../ui";

export function ExercisePicker({ draft, disabled, insert }: Readonly<{
  draft: string;
  disabled: boolean;
  insert: (draft: string) => void;
}>) {
  const t = useTranslate();
  const [open, setOpen] = useState(false);
  return (
    <>
      <IconButton
        aria-expanded={open} aria-haspopup="dialog" disabled={disabled}
        label={t("exercise.picker")} onClick={() => setOpen(true)} variant="ghost" pill
      ><ExerciseIcon /></IconButton>
      <BottomSheet open={open} title={t("exercise.picker")} onClose={() => setOpen(false)}>
        <div className="ai-chat-sheet-menu exercise-menu">
          {templateIds.map(id => {
            const prompt = t("exercise.ask." + id) + (draft ? "\n" + draft : "");
            return (
              <Button key={id} block disabled={disabled || prompt.length > AI_CHAT_MESSAGE_MAX_CHARACTERS} onClick={() => {
                setOpen(false);
                insert(prompt);
              }}>{t("exercise." + id)}</Button>
            );
          })}
        </div>
      </BottomSheet>
    </>
  );
}
