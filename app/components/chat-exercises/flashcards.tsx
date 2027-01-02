import { clientLanguage } from "@/lib/learning-language";
import { useState } from "react";
import { useTranslate } from "../interface-language";
import { Card } from "../ui";
import type { TemplateProps } from "./session";
import "../../styles/chat-flashcards.css";

// Keep the full phrase readable inside the card without shrinking the user's base font.
const LONG_PHRASE = 48;

export function Flashcards({ rows }: TemplateProps) {
  const t = useTranslate();
  const [flipped, setFlipped] = useState(false);
  const { item } = rows[0];
  if (!("answer" in item)) return null;

  const hint = (
    <span className="flashcard-flip">
      <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none"
        stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 11a9 9 0 0 1 15-5l3 3m0-6v6h-6M21 13A9 9 0 0 1 6 18l-3-3m0 6v-6h6" />
      </svg>
      {t("exercise.flip")}
    </span>
  );
  return (
    <button className="exercise-flashcard" type="button" aria-pressed={flipped}
      onClick={() => setFlipped(value => !value)}>
      <Card as="span" className="flashcard-face" aria-hidden={flipped}>
        <span lang={clientLanguage()}>
          <strong data-long={item.prompt.length > LONG_PHRASE || undefined}>{item.prompt}</strong>
          {"transcription" in item && item.transcription && <span className="flashcard-detail">{item.transcription}</span>}
        </span>
        {hint}
      </Card>
      <Card as="span" className="flashcard-face flashcard-back" aria-hidden={!flipped}>
        <span>
          <strong dir="auto" data-long={item.answer.length > LONG_PHRASE || undefined}>{item.answer}</strong>
          {"example" in item && item.example && <span className="flashcard-detail" lang={clientLanguage()}>{item.example}</span>}
        </span>
        {hint}
      </Card>
    </button>
  );
}
