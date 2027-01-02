"use client";

import { useTranslate } from "@/app/components/interface-language";
import { GERMAN_EXAMPLES } from "@/lib/catalog/german";
import { clientLanguage, type LearningLanguage } from "@/lib/learning-language";
import { useState } from "react";
import { listenHref } from "./focus-view";
import { SparkleIcon } from "./ai-chat-icons";
import { ButtonLink, PlayIcon } from "./ui";

const englishExamples = [
  {
    phrase: "by the way",
    question: "When would I say “by the way”?",
    answer: "Use it when you remember something you want to mention.",
    before: "“I’ll see you at six. ", match: "By the way", after: ", did you get my message?”",
  },
  {
    phrase: "I was gonna",
    question: "What does “I was gonna” mean?",
    answer: "It’s a casual way to say “I was going to.” You had a plan, but something may have changed.",
    before: "“", match: "I was gonna", after: " call you, but then you walked in.”",
  },
  {
    phrase: "all of a sudden",
    question: "How do I use “all of a sudden” in a story?",
    answer: "Use it when something happens quickly and takes you by surprise.",
    before: "“We were talking when ", match: "all of a sudden", after: " the lights went out.”",
  },
];

const germanReplies = [
  {
    phrase: GERMAN_EXAMPLES.greeting,
    question: "Wann sage ich „Guten Morgen“?",
    answer: "So begrüßt du jemanden am Morgen.",
  },
  {
    phrase: GERMAN_EXAMPLES.thanks,
    question: "Wann passt „Vielen Dank“?",
    answer: "So kannst du dich besonders herzlich bedanken.",
  },
  {
    phrase: GERMAN_EXAMPLES.unsure,
    question: "Wie benutze ich „Ich weiß nicht“ mit „ob“?",
    answer: "Mit „ob“ zeigst du, worüber du unsicher bist. Das Verb steht am Ende.",
  },
];

const examplesByLanguage = {
  en: englishExamples,
  de: germanReplies.map(({ phrase, question, answer }) => ({
    phrase: phrase.text, before: "„", match: phrase.text, after: phrase.after + "“", question, answer,
  })),
} satisfies Record<LearningLanguage, typeof englishExamples>;

export function ChatExamples() {
  const t = useTranslate();
  const study = clientLanguage();
  const examples = examplesByLanguage[study];
  const [example, setExample] = useState(examples[0]);

  return (
    <div className="chat-samples">
      <section aria-labelledby="sample-phrases">
        <h2 id="sample-phrases">{t("chat.examples")}</h2>
        <div className="sample-choices" lang={study}>
          {examples.map(item => (
            <button type="button" key={item.phrase} aria-pressed={item === example} onClick={() => setExample(item)}>
              {item.phrase}
            </button>
          ))}
        </div>
      </section>
      <section className="sample-thread" aria-live="polite" aria-label={t("chat.example")}>
        <div className="ai-chat-message user" lang={study}>{example.question}</div>
        <div className="sample-reply">
          <SparkleIcon size={22} />
          <div>
            <p lang={study}>{example.answer}</p>
            <p lang={study}>{example.before}<mark>{example.match}</mark>{example.after}</p>
            <ButtonLink native variant="ghost" href={listenHref(example.phrase, study)}>
              <PlayIcon />{t("chat.listen")}
            </ButtonLink>
          </div>
        </div>
      </section>
    </div>
  );
}
