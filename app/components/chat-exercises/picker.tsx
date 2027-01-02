import { clientLanguage, languages } from "@/lib/learning-language";
import { useContext, useState } from "react";
import { AI_CHAT_MESSAGE_MAX_CHARACTERS } from "@/lib/ai-chat/contracts";
import { templateIds } from "@/lib/ai-chat/exercise/templates/contract";
import { useTranslate } from "../interface-language";
import { ChatCopy } from "../ai-chat/native-copy";
import { ExerciseIcon, SparkleIcon, PencilIcon } from "../ai-chat-icons";
import { useSpeechModel } from "../chat-audio/model";
import { BottomSheet, Button, IconButton, SpeakerIcon } from "../ui";

export function ExercisePicker({ hasExercise, draft, disabled, insert }: Readonly<{
  hasExercise: boolean;
  draft: string;
  disabled: boolean;
  insert: (draft: string) => void;
}>) {
  const t = useTranslate();
  const copy = useContext(ChatCopy);
  const [open, setOpen] = useState(false);
  const speech = useSpeechModel();
  const choices = [
    ...(hasExercise ? ["revise" as const] : []), "suggest" as const,
    ...(languages[clientLanguage()].chatAudio && speech?.supported ? ["audio" as const] : []), ...templateIds,
  ];
  return (
    <>
      <IconButton
        aria-expanded={open} aria-haspopup="dialog" disabled={disabled}
        label={t("exercise.picker")} onClick={() => setOpen(true)} variant="ghost" pill
      ><ExerciseIcon /></IconButton>
      <BottomSheet open={open} title={t("exercise.picker")}
        subtitle={t("exercise.pickerHelp")} onClose={() => setOpen(false)}>
        <div className="ai-chat-sheet-menu exercise-menu">
          {choices.map(id => {
            const prompt = copy.message("exercise.ask." + id).text + (draft || id === "revise" ? "\n" + draft : "");
            const icon = id === "audio" ? <SpeakerIcon /> : id === "suggest" ? <SparkleIcon size={18} /> : id === "revise" ? <PencilIcon /> : <ExerciseIcon template={id} />;
            return (
              <Button key={id} block icon={icon} variant={id === "revise" || id === "suggest" ? "soft" : "ghost"}
                disabled={disabled || copy.loading || prompt.length > AI_CHAT_MESSAGE_MAX_CHARACTERS} onClick={() => {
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
